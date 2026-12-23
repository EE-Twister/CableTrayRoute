/** Conduit Fill (conduitfill.html): the cables of one conduit, how full it is against NEC Chapter 9, and the smallest size that passes. */
import { getCables, getConduits, getDuctbanks, getItem, removeItem } from '../../dataStore.mjs';
import { createKeptDraft } from '../keptDraft.mjs';
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { cableOutsideDiameterIn, CONDUIT_INTERNAL_AREA_IN2, physicalCableCount } from '../../analysis/conduitFill.mjs';
import { checkConduit, describeConduitFill, MAX_CABLES, tradeSizesOf } from '../../analysis/conduitFillCheck.mjs';
import { summarizeCableWorkflow } from '../../analysis/scheduleWorkflow.mjs';
import { typicalCable } from '../../analysis/typicalCableSize.mjs';
import { defaultValue, missingValue, projectValue } from '../../analysis/valueRecord.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { clearFieldMessages, showFieldMessage } from '../components/fieldMessage.js';
import { openModal } from '../components/modal.js';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { drawAtWidth, toMarkup } from '../components/svgKit.mjs';
import { removeValueSource, showValueSource } from '../components/valueSourceTag.js';
import { conduitSection } from '../conduit-fill/drawing.mjs';
import { largePictureSvg } from '../conduit-fill/largePicture.mjs';
import { buildProjectConduitFillContext, listProjectConduits } from '../conduitFillProjectAdapter.mjs';
import { mountPictureWindow } from '../fill/pictureWindow.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { onUnitsChange } from '../units/unitLayer.mjs';
import '../units/sizeNames.mjs';

checkPrereqs([{ key: 'conduitSchedule', page: 'racewayschedule.html', label: 'Raceway Schedule' }]);

const ROW_FIELDS = ['tag', 'cable_type', 'quantity', 'conductors', 'conductor_size', 'od'];
/** The address of an empty conduit, so that a reload keeps it. */
const BLANK = 'blank';

function readStoredList(reader) {
  try {
    const value = reader();
    return Array.isArray(value) ? value : [];
  } catch (error) {
    console.warn('Unable to read the project for Conduit Fill', error);
    return [];
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
  const byId = id => document.getElementById(id);
  const draft = createKeptDraft('conduitFillDraft', () => ({ type: typeSelect.value, tradeSize: sizeSelect.value, rows: readRows() }));
  const dirty = createDirtyTracker(undefined, { keep: draft.keep });
  const typeSelect = byId('conduitType');
  const sizeSelect = byId('tradeSize');
  const tableBody = document.querySelector('#cableTable tbody');
  const results = byId('results');
  const pictureWindow = mountPictureWindow({ title: 'Print Conduit', onUsed: () => dirty.markClean() });
  let drawn = null;

  // ---- The conduit ----
  const options = names => names.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
  const listSizes = () => { sizeSelect.innerHTML = options(tradeSizesOf(typeSelect.value)); };
  typeSelect.innerHTML = options(Object.keys(CONDUIT_INTERNAL_AREA_IN2));
  listSizes();
  // Another type keeps the trade size where it has it.
  typeSelect.addEventListener('change', () => {
    const size = sizeSelect.value;
    listSizes();
    if (tradeSizesOf(typeSelect.value).includes(size)) sizeSelect.value = size;
  });

  // ---- The rows ----
  const field = (row, name) => row.querySelector(`[name="${name}"]`);
  const readRow = row => Object.fromEntries(ROW_FIELDS.map(name => [name, field(row, name).value.trim()]));
  const readRows = () => [...tableBody.children].map(readRow);
  const fillRow = (row, values) => ROW_FIELDS.forEach(name => { field(row, name).value = values[name] ?? ''; });

  /** A typical diameter fills an empty box, or replaces a typical one. A typed one stays. */
  function suggestDiameter(row) {
    const input = field(row, 'od');
    if (input.value && !row.dataset.typicalOd) return;
    const typical = typicalCable(field(row, 'conductors').value, field(row, 'conductor_size').value);
    input.value = typical ? String(typical.odIn) : '';
    if (typical) {
      row.dataset.typicalOd = 'true';
      showValueSource(input, defaultValue(typical.odIn, 'in', typical.detail));
    } else {
      delete row.dataset.typicalOd;
      removeValueSource(input);
    }
  }

  function createCableRow(values = {}) {
    const row = document.createElement('tr');
    row.innerHTML = `
      <td><input type="text" name="tag" aria-label="Tag"></td>
      <td><select name="cable_type" aria-label="Cable type">${options(['Power', 'Control', 'Signal'])}</select></td>
      <td><input type="number" name="quantity" min="1" step="1" aria-label="Cables of this kind in the conduit"></td>
      <td><input type="number" name="conductors" min="1" step="1" aria-label="Conductors in each cable"></td>
      <td><input type="text" name="conductor_size" list="sizeList" aria-label="Conductor size"></td>
      <td><input type="number" name="od" min="0" step="0.01" aria-label="Outside diameter"></td>
      <td><button type="button" class="duplicateBtn" aria-label="Duplicate this cable">⧉</button></td>
      <td><button type="button" class="removeBtn" aria-label="Remove this cable">✖</button></td>`;
    fillRow(row, { quantity: '1', cable_type: 'Power', ...values });
    row.querySelector('.duplicateBtn').addEventListener('click', () => {
      const copy = createCableRow(readRow(row));
      row.insertAdjacentElement('afterend', copy);
      if (row.dataset.typicalOd) { field(copy, 'od').value = ''; suggestDiameter(copy); }
      changed();
    });
    row.querySelector('.removeBtn').addEventListener('click', () => { row.remove(); changed(); });
    ['conductors', 'conductor_size'].forEach(name => ['input', 'change'].forEach(type => field(row, name).addEventListener(type, () => suggestDiameter(row))));
    field(row, 'od').addEventListener('input', () => { delete row.dataset.typicalOd; removeValueSource(field(row, 'od')); });
    return row;
  }

  // ---- The picture, which follows the inputs from the start ----
  const check = () => checkConduit({ type: typeSelect.value, tradeSize: sizeSelect.value, rows: readRows().filter(row => row.od || row.tag || row.conductors) });
  const picture = drawAtWidth(byId('svgContainer'), width => {
    const now = check();
    byId('svgContainer').innerHTML = now && now.cables.length <= MAX_CABLES ? toMarkup(conduitSection(now, { width })) : '';
  }, { min: 280, max: 620, usual: 560 });
  function changed() {
    dirty.markDirty();
    picture.redraw();
  }
  document.querySelector('.tool-columns__inputs').addEventListener('input', changed);
  document.querySelector('.tool-columns__inputs').addEventListener('change', changed);
  onUnitsChange(() => picture.redraw());

  byId('addCableBtn').addEventListener('click', () => { tableBody.append(createCableRow()); changed(); });
  tableBody.append(createCableRow());

  // ---- The result ----
  function drawResult(now) {
    const open = [...now.noDiameter, ...now.noQuantity];
    results.innerHTML = `<div id="fill-answer"></div>
      <p><strong>Conduit:</strong> ${escapeHtml(now.type)} <span data-size-name="trade">${escapeHtml(now.tradeSize)}"</span> (ID ${now.insideDiameterIn.toFixed(2)}")</p>
      ${now.cables.length ? `<p><strong>Fill:</strong> ${open.length ? 'at least ' : ''}${now.fillPct.toFixed(1)} % (allowed ${now.limitPct}%)</p>` : ''}
      <p><strong>Counted:</strong> ${now.cables.length} cable${now.cables.length === 1 ? '' : 's'}${open.length ? `, without ${escapeHtml(open.join(', '))}` : ''}</p>
      ${now.passingSize ? `<p><strong>Smallest passing size:</strong> ${escapeHtml(now.type)} <span data-size-name="trade">${escapeHtml(now.passingSize)}"</span> (${now.passingFillPct.toFixed(1)} % of ${now.limitPct}% allowed)</p>` : ''}`;
    renderAnswer(results.querySelector('#fill-answer'), buildAnswer(describeConduitFill(now)), {
      onAction: action => {
        if (action !== 'use-passing') return;
        sizeSelect.value = now.passingSize;
        sizeSelect.dispatchEvent(new Event('change', { bubbles: true }));
      },
    });
    drawn = now;
  }

  /** @param {((title: string, message?: string) => void) | null} [fail] given while somebody types: the result area then says what is wrong */
  function calculate(fail = null) {
    clearFieldMessages();
    const wrong = (control, text) => { if (fail) fail('Check the inputs', text); else showFieldMessage(control, text, { focus: true }); };
    const now = check();
    if (!now) { wrong(typeSelect, 'Choose a conduit type and trade size. The one in the Raceway Schedule is not in the list.'); return; }
    if (!now.cableCount) {
      const first = tableBody.children[0];
      wrong(first ? field(first, 'od') : byId('addCableBtn'), first ? 'Enter the outside diameter, or the conductors and size for a typical one.' : 'Add a cable first.');
      return;
    }
    if (now.cables.length > MAX_CABLES) { wrong(byId('addCableBtn'), `At most ${MAX_CABLES} cables in one conduit.`); return; }
    drawResult(now);
    byId('expandBtn').disabled = !now.cables.length;
  }
  byId('drawBtn').addEventListener('click', () => calculate());
  recalculateOnInput({ regions: ['results'], run: ['drawBtn'], exports: ['expandBtn'], recalculate: calculate });
  onUnitsChange(() => { if (drawn && results.innerHTML) drawResult(drawn); });
  byId('expandBtn').disabled = true;
  byId('expandBtn').addEventListener('click', () => { if (drawn) pictureWindow.show(largePictureSvg(drawn)); });

  // ---- The conduits of the project ----
  const project = { cables: readStoredList(getCables), conduits: readStoredList(getConduits), ductbanks: readStoredList(getDuctbanks) };
  const conduitCount = listProjectConduits(project).length;

  function drawHandoff(context) {
    const name = context ? [context.conduitId, [context.type, context.tradeSize].filter(Boolean).join(' ')].filter(Boolean).join(' · ') : '';
    const cables = context?.cables?.length || 0;
    const title = context ? `Reviewing ${name || 'selected conduit'}` : conduitCount ? 'Reviewing a blank conduit' : 'No conduits in a project yet';
    const detail = context
      ? `${cables ? `${cables} cable${cables === 1 ? '' : 's'} from the Cable Schedule` : 'No cables are assigned to this conduit yet'}. ${summarizeCableWorkflow(project.cables).routingReady} cable schedule row(s) are routing-ready. Changes here are not written back to the schedules.`
      : conduitCount ? `${conduitCount} conduit${conduitCount === 1 ? ' is' : 's are'} in the project. Pick one to load its size and cables.` : 'Type a conduit and its cables below. In a project, conduits come from the Raceway Schedule and cables from the Cable Schedule.';
    const list = (context?.availableConduits?.length ? context.availableConduits : buildProjectConduitFillContext(project)?.availableConduits || []).map(conduit =>
      `<option value="${escapeHtml(conduit.id)}"${conduit.id === context?.conduitId ? ' selected' : ''}>${escapeHtml([conduit.id, conduit.ductbankId, `${conduit.cableCount} cable(s)`].filter(Boolean).join(' · '))}</option>`).join('');
    byId('conduit-fill-handoff').innerHTML = `
      <div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(detail)}</p></div>
      <span>
        ${list ? `<label for="conduit-fill-project-select">Project conduit</label><select id="conduit-fill-project-select" data-study-lifecycle-ignore="true"><option value="">New blank conduit</option>${list}</select>` : ''}
        <a class="btn" href="racewayschedule.html">Raceway Schedule</a>
        <a class="btn" href="cableschedule.html">Cable Schedule</a>
        <a class="btn" href="optimalRoute.html">Routing</a>
      </span>`;
    const select = byId('conduit-fill-project-select');
    if (select && !context?.conduitId) select.value = '';
    select?.addEventListener('change', () => openConduit(select, context));
  }

  async function openConduit(select, before) {
    const id = select.value;
    const replace = !dirty.isDirty() || await openModal({
      title: 'Replace conduit inputs?', description: `Your conduit and cable entries will be replaced by ${id || 'a new blank conduit'}.`,
      primaryText: 'Replace', secondaryText: 'Cancel',
    });
    if (!replace) { select.value = before?.conduitId || ''; return; }
    const url = new URL(location.href);
    url.searchParams.delete(BLANK);
    url.searchParams.delete('conduit');
    url.searchParams.set(id ? 'conduit' : BLANK, id || '1');
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    if (id) { load(buildProjectConduitFillContext({ ...project, selectedConduitId: id })); return; }
    tableBody.replaceChildren(createCableRow());
    results.innerHTML = '';
    clearFieldMessages();
    drawHandoff(null);
    picture.redraw();
    dirty.markClean();
  }

  function load(context) {
    const cables = Array.isArray(context.cables) ? context.cables : [];
    if (context.type) { typeSelect.value = context.type; listSizes(); }
    if (context.tradeSize) sizeSelect.value = context.tradeSize;
    tableBody.replaceChildren(...(cables.length ? cables : [null]).map(cable => {
      if (!cable) return createCableRow();
      const od = cableOutsideDiameterIn(cable);
      const row = createCableRow({
        tag: cable.name || cable.tag || '', cable_type: cable.cable_type || 'Power',
        // Parallel sets are separate cables. All of them are taken to be in this conduit.
        quantity: String(physicalCableCount(cable)), conductors: cable.conductors || '', conductor_size: cable.conductor_size || '', od: od ? od.toFixed(3) : '',
      });
      const input = field(row, 'od');
      if (od) showValueSource(input, projectValue(Number(od.toFixed(3)), 'in', 'Cable Schedule'));
      else {
        const typical = typicalCable(cable.conductors, cable.conductor_size);
        // A diameter that nobody entered must not turn into a pass by itself: it is offered, not filled in.
        showValueSource(input, missingValue('in', `No outside diameter in the Cable Schedule.${typical ? ` ${typical.detail.split('.')[0]}: ${typical.odIn} in.` : ''}`), typical ? { label: 'Use it', run: () => { suggestDiameter(row); input.dispatchEvent(new Event('change', { bubbles: true })); } } : null);
      }
      return row;
    }));
    clearFieldMessages();
    results.innerHTML = '';
    drawHandoff(context);
    picture.redraw();
    if (cables.length) calculate();
    dirty.markClean();
  }

  const search = new URLSearchParams(location.search);
  const requested = search.get('conduit') || '';
  const stored = getItem('conduitFillData');
  const kept = !stored && !location.search ? draft.restore() : null;
  if (kept?.rows?.length) {
    if (kept.type) { typeSelect.value = kept.type; listSizes(); }
    if (kept.tradeSize) sizeSelect.value = kept.tradeSize;
    tableBody.replaceChildren(...kept.rows.map(createCableRow));
    drawHandoff(null);
    picture.redraw();
    if (check()?.cableCount) calculate();
    dirty.markClean();
  } else if (requested || !stored) {
    const context = search.has(BLANK) && !requested ? null : buildProjectConduitFillContext({ ...project, selectedConduitId: requested });
    if (context) load(context); else drawHandoff(null);
  } else {
    load({
      type: stored.type, tradeSize: stored.tradeSize, conduitId: stored.conduitId, cables: stored.cables,
      availableConduits: buildProjectConduitFillContext({ ...project, selectedConduitId: stored.conduitId })?.availableConduits || [],
    });
  }
  if (stored) removeItem('conduitFillData');
});
