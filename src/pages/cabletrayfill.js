/** Tray Fill (cabletrayfill.html): the cables of one tray, how much of its NEC 392.22 allowance they use, and how they lie in it. */
import { getCables, getItem, getTrays, removeItem } from '../../dataStore.mjs';
import { createKeptDraft } from '../keptDraft.mjs';
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { summarizeCableWorkflow } from '../../analysis/scheduleWorkflow.mjs';
import { cablesAssignedToTray, normalizeTrayConstruction, trayInsideWidthIn, trayUsableDepthIn } from '../../analysis/trayFill.mjs';
import cableSizes from '../../data/cableSizes.json' with { type: 'json' };
import { start as startTour } from '../../tour.js';
import { renderAnswer } from '../components/answerStrip.mjs';
import { clearFieldMessages, showFieldMessage } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { openModal, showAlertModal } from '../components/modal.js';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { mountPictureWindow } from '../fill/pictureWindow.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { followUnits } from '../structural/sketchFields.mjs';
import { checkTray, describeTrayFill } from '../tray-fill/answer.mjs';
import { blankCable, cablesForCheck, mountCableTable } from '../tray-fill/cableTable.mjs';
import { trayDetailsHtml } from '../tray-fill/details.mjs';
import { BLANK_TRAY_PARAM, findTrayById, selectInitialTray, trayIdentity } from '../tray-fill/initialTraySelection.mjs';
import { largeTraySvg } from '../tray-fill/largePicture.mjs';
import { layOutTray } from '../tray-fill/packing.mjs';
import { mountProfiles } from '../tray-fill/profiles.mjs';
import { trayFillRowFromCable } from '../tray-fill/scheduleCableRow.mjs';
import { trayFillSketch } from '../tray-fill/section.mjs';
import { exportTrayWorkbook, readTrayWorkbook } from '../tray-fill/workbook.mjs';
import { formatMeasure, onUnitsChange } from '../units/unitLayer.mjs';

// Values of the #trayType select, which evaluateTrayFill() reads as tray_type.
const TRAY_TYPE_LABELS = {
  ladder: 'Ladder / ventilated family',
  solid: 'Solid Bottom',
  'ventilated-channel': 'Ventilated Channel',
  'solid-channel': 'Solid Channel',
};
const CONDUCTOR_SIZES = [
  '#22 AWG', '#20 AWG', '#18 AWG', '#16 AWG', '#14 AWG', '#12 AWG', '#10 AWG', '#8 AWG', '#6 AWG', '#4 AWG', '#3 AWG', '#2 AWG', '#1 AWG',
  '1/0 AWG', '2/0 AWG', '3/0 AWG', '4/0 AWG', '250 kcmil', '300 kcmil', '350 kcmil', '400 kcmil', '500 kcmil', '600 kcmil', '750 kcmil', '1000 kcmil',
];
const MOST_COMPARTMENTS = 5;

const TRAYFILL_TOUR_STEPS = [
  { selector: '#trayParameters', message: 'Choose the width, depth and type of the tray. They decide which NEC 392.22 rule and which allowance count.' },
  { selector: '#svgContainer', message: 'The section follows what you enter. Each cable has the number of its row in the table.' },
  { selector: '#addCableBtn', message: 'Add the cables of this tray. Conductors and size are enough to start from a typical diameter.' },
  { selector: '#drawBtn', message: 'Draw Tray gives the answer. After that it follows every change.' },
  { selector: '#tray-answer', message: 'Here is how much of the NEC 392.22 allowance the cables use. 100% is the code limit.' },
  { selector: '#exportExcelBtn', message: 'Export the cables and the fill analysis to Excel.' },
];

// Map a schedule tray type ("Solid Bottom (40 % fill)", "Ventilated Channel")
// to a #trayType option; unrecognized types keep the ladder default.
function trayTypeSelectValue(trayType) {
  const construction = normalizeTrayConstruction(trayType);
  return construction && TRAY_TYPE_LABELS[construction] ? construction : 'ladder';
}

function normalizeTrayCableType(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return '';
  if (normalized.includes('control')) return 'Control';
  if (normalized.includes('signal') || normalized.includes('instrument') || normalized.includes('communication')) return 'Signal';
  return 'Power';
}

function readStoredList(reader) {
  try {
    const value = reader();
    return Array.isArray(value) ? value : [];
  } catch (error) {
    console.warn('Unable to read the project for Tray Fill', error);
    return [];
  }
}

const projectCablesForTray = (trayId, projectCables = readStoredList(getCables)) => cablesAssignedToTray({ tray_id: trayId }, projectCables);

checkPrereqs([{ key: 'traySchedule', page: 'racewayschedule.html', label: 'Raceway Schedule' }]);

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initNavToggle();
  const byId = id => document.getElementById(id);
  const draft = createKeptDraft('trayFillDraft', () => ({ ...readTray(), cables: table.cables() }));
  const dirty = createDirtyTracker(undefined, { keep: draft.keep });
  const answerHost = byId('tray-answer');
  const results = byId('results');
  const expandBtn = byId('expandBtn');
  const pictureWindow = mountPictureWindow({ title: 'Print Tray', onUsed: () => dirty.markClean() });
  let drawn = null;
  let sketch = null;
  byId('sizeList').innerHTML = CONDUCTOR_SIZES.map(size => `<option value="${size}"></option>`).join('');

  // ---- What is on the page ----
  const trayWidth = () => parseFloat(byId('trayWidth').value) || 12;
  const trayDepth = () => parseFloat(byId('trayDepth').value) || 0;
  let compartments = [{ id: 1, width: trayWidth(), depth: trayDepth(), label: '' }];
  const readTray = () => ({
    trayName: byId('trayName').value.trim(), trayType: byId('trayType').value, trayWidth: trayWidth(), trayDepth: trayDepth(),
    compartments: compartments.map(item => ({ ...item })), cables: cablesForCheck(table.cables()),
  });
  const layOut = tray => layOutTray({ compartments: tray.compartments, cables: tray.cables, spacing: byId('largeSpacing').checked });

  function changed() {
    dirty.markDirty();
    sketch?.refresh();
  }

  // ---- The cables ----
  const table = mountCableTable({ table: byId('cableTable'), sizes: cableSizes, onChange: changed });
  /** A set of cables from elsewhere. The table sends no input event for it, so the result is drawn again here. */
  function showCables(list) {
    table.set(list);
    if (drawn) calculate({ quiet: true });
  }
  byId('addCableBtn').addEventListener('click', () => table.add());
  byId('clearCableFiltersBtn').addEventListener('click', () => table.clearFilters());

  // ---- The compartments ----
  function drawCompartments() {
    byId('compartmentRows').replaceChildren(...compartments.map((compartment, index) => {
      const row = document.createElement('div');
      row.className = 'compartment-row';
      const only = compartments.length === 1;
      row.innerHTML = `<span class="comp-badge">Compartment ${compartment.id}</span>
        <label>Width (in): <input type="number" data-base-unit="in" min="0.5" step="0.5" data-side="width"${only ? ' disabled' : ''}></label>
        <label>Depth (in): <input type="number" data-base-unit="in" min="0.5" step="0.5" data-side="depth"${only ? ' disabled' : ''}></label>
        <label>Label: <input type="text" data-side="label" placeholder="e.g. Power"></label>
        <button type="button" class="comp-remove-btn" aria-label="Remove compartment ${compartment.id}"${only ? ' disabled' : ''}>Remove</button>`;
      row.querySelectorAll('[data-side]').forEach(input => {
        const side = input.dataset.side;
        input.value = compartment[side];
        input.addEventListener('input', () => {
          compartment[side] = side === 'label' ? input.value : parseFloat(input.value) || 0;
          checkCompartmentWidths();
          changed();
        });
      });
      row.querySelector('button').addEventListener('click', () => {
        compartments.splice(index, 1);
        compartments.forEach((item, order) => { item.id = order + 1; });
        if (compartments.length === 1) Object.assign(compartments[0], { width: trayWidth(), depth: trayDepth() });
        drawCompartments();
        changed();
      });
      return row;
    }));
    byId('addCompartmentBtn').disabled = compartments.length >= MOST_COMPARTMENTS;
    checkCompartmentWidths();
  }
  function checkCompartmentWidths() {
    const sum = compartments.reduce((total, item) => total + item.width, 0);
    const warning = byId('compartmentWidthWarning');
    warning.hidden = Math.abs(sum - trayWidth()) <= 0.01;
    warning.textContent = warning.hidden ? '' : `The compartments are ${formatMeasure(sum, 'in', { digits: 2 })} wide together, and the tray is ${formatMeasure(trayWidth(), 'in', { digits: 2 })}.`;
  }
  byId('addCompartmentBtn').addEventListener('click', () => {
    if (compartments.length >= MOST_COMPARTMENTS) return;
    // Undivided so far: share the width, so that the compartments still make up the tray.
    if (compartments.length === 1) compartments[0].width = trayWidth() / 2;
    const last = compartments[compartments.length - 1];
    compartments.push({ id: compartments.length + 1, width: last.width, depth: last.depth, label: '' });
    drawCompartments();
    changed();
  });
  // A tray without dividers is one compartment of its own size.
  ['input', 'change'].forEach(type => ['trayWidth', 'trayDepth'].forEach(id => byId(id).addEventListener(type, () => {
    if (compartments.length === 1) {
      Object.assign(compartments[0], { width: trayWidth(), depth: trayDepth() });
      drawCompartments();
    } else checkCompartmentWidths();
    changed();
  })));
  ['trayType', 'trayName', 'largeSpacing'].forEach(id => byId(id).addEventListener('input', changed));
  ['trayType', 'largeSpacing'].forEach(id => byId(id).addEventListener('change', changed));
  drawCompartments();

  // ---- The drawing, which follows the inputs from the start ----
  sketch = followUnits(createInputSketch({ host: byId('svgContainer'), ...trayFillSketch(() => { const tray = readTray(); return { layouts: layOut(tray).layouts, cables: tray.cables }; }), maxWidth: 720 }));

  // ---- The result ----
  function draw(tray) {
    const check = checkTray(tray);
    const { layouts, problems } = layOut(tray);
    drawn = { tray, check, layouts, over: check.analysis.status === 'fail' };
    const answer = describeTrayFill(check);
    const fill = [check.noDiameter.length && !check.noSize.length ? { label: 'Fill in typical diameters', action: 'typical-od' } : null, check.noWeight.length && check.cableCount ? { label: 'Fill in typical weights', action: 'typical-weight' } : null];
    renderAnswer(answerHost, buildAnswer({ ...answer, next: [...fill.filter(Boolean), ...(answer.next || [])].slice(0, 3) }), { onAction: act });
    results.innerHTML = trayDetailsHtml(check, { trayTypeName: TRAY_TYPE_LABELS[tray.trayType] || TRAY_TYPE_LABELS.solid, cables: tray.cables, layouts, problems });
    expandBtn.disabled = !layouts.some(layout => layout.placed.length);
  }

  function act(action) {
    if (action === 'widen') {
      byId('trayWidth').value = String(drawn.check.widerIn);
      byId('trayWidth').dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    table.fillTypical([action === 'typical-od' ? 'od' : 'weight']);
    calculate();
  }

  /**
   * @param {{ quiet?: boolean, fail?: ((title: string, message?: string) => void) | null }} [how] quiet: no message beside a field.
   *   `fail` is given while somebody types: the result area then says what is wrong
   */
  function calculate({ quiet = false, fail = null } = {}) {
    clearFieldMessages();
    const wrong = (control, text) => { if (fail) fail('Check the inputs', text); else if (!quiet) showFieldMessage(control, text, { focus: true }); };
    const tray = readTray();
    if (!(tray.trayDepth > 0)) { wrong(byId('trayDepth'), 'Enter the load depth of the tray.'); return; }
    const narrow = compartments.find(item => !(item.width > 0) || !(item.depth > 0));
    if (narrow) { wrong(byId('compartmentRows').children[compartments.indexOf(narrow)].querySelector('[data-side="width"]'), `Enter the width and depth of compartment ${narrow.id}.`); return; }
    if (!tray.cables.length) { wrong(byId('addCableBtn'), 'Add at least one cable before drawing the tray.'); return; }
    const [first] = table.cables();
    if (tray.cables.length === 1 && !first.count && !first.size && !first.od) {
      wrong(table.field(0, 'od'), 'Enter the outside diameter, or the conductors and size for a typical one.');
      return;
    }
    draw(tray);
  }
  byId('drawBtn').addEventListener('click', () => calculate());
  recalculateOnInput({ regions: ['tray-answer', 'results'], run: ['drawBtn'], exports: ['expandBtn'], ignore: ['profileList', 'tray-fill-project-selector'], recalculate: fail => calculate({ fail }) });
  onUnitsChange(() => { if (drawn && results.innerHTML) draw(drawn.tray); });
  expandBtn.disabled = true;
  expandBtn.addEventListener('click', () => { if (drawn) pictureWindow.show(largeTraySvg(drawn.layouts, { trayName: drawn.tray.trayName, over: drawn.over })); });

  // ---- Excel and profiles ----
  const library = () => { if (typeof XLSX === 'undefined') { showAlertModal('Excel is not available', 'The Excel library did not load. Reload the page and try again.'); return null; } return XLSX; };
  byId('exportExcelBtn').addEventListener('click', () => {
    if (!library()) return;
    exportTrayWorkbook(XLSX, { ...readTray(), cables: table.cables() });
    dirty.markClean();
  });
  byId('importExcelBtn').addEventListener('click', () => byId('importExcelInput').click());
  byId('importExcelInput').addEventListener('change', async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file || !library()) return;
    const read = readTrayWorkbook(XLSX, await file.arrayBuffer());
    if (read.problem) { showAlertModal('Nothing imported', read.problem); return; }
    if (read.compartments) { compartments = read.compartments; drawCompartments(); }
    showCables(read.cables);
    calculate({ quiet: true });
  });
  byId('importHelpBtn').addEventListener('click', () => showAlertModal('Import Instructions',
    "1. Click 'Export Excel' to download a template.\n"
    + '2. Fill in Tag, Cable Type, Conductors, Conductor Size, Cable Rating (V), Operating Voltage (V), OD, Weight, Compartment (1–5), and Circuit Group.\n'
    + "3. Optionally edit the 'Compartments' sheet to define compartment widths, depths, and labels.\n"
    + "4. Save the file then choose it with 'Import Excel'."));
  const profiles = {
    read() {
      const tray = readTray();
      dirty.markClean();
      return { tray: { width: tray.trayWidth, depth: tray.trayDepth, type: tray.trayType, tray_id: tray.trayName }, cables: tray.cables, compartments: tray.compartments };
    },
    load({ tray = {}, cables = [], compartments: saved }) {
      const [width, depth] = [tray.width ?? tray.w, tray.depth ?? tray.height];
      setSelect(byId('trayWidth'), width || 12);
      byId('trayDepth').value = depth ?? '';
      if (tray.type) byId('trayType').value = tray.type;
      byId('trayName').value = tray.tray_id || tray.name || '';
      compartments = saved?.length ? saved.map(item => ({ ...item })) : [{ id: 1, width: trayWidth(), depth: trayDepth(), label: '' }];
      drawCompartments();
      showCables(cables.map(cable => ({ ...blankCable(), ...cable, od: cable.od ?? cable.OD ?? '', circuitGroup: cable.circuitGroup || '', rating: cable.rating || '', voltage: cable.voltage || '' })));
      calculate({ quiet: true });
      dirty.markClean();
    },
  };
  mountProfiles(profiles);

  /** A width that is not in the list is added to it. */
  function setSelect(select, value) {
    const text = String(value ?? '');
    if (text && ![...select.options].some(option => option.value === text)) select.append(Object.assign(document.createElement('option'), { value: text, textContent: text }));
    select.value = text;
  }

  // ---- The trays of the project ----
  let shownTray = {};

  function drawHandoff() {
    const trays = readStoredList(getTrays);
    const allCables = readStoredList(getCables);
    const trayId = trayIdentity(shownTray.tray);
    const missing = trayId ? '' : String(shownTray.missingTrayId || '').trim();
    const loaded = shownTray.cables?.length || 0;
    const title = trayId ? `Reviewing ${trayId}` : missing ? `Tray ${missing} is not in the Raceway Schedule` : trays.length ? 'Reviewing a blank tray' : 'No trays in a project yet';
    const note = !loaded ? 'No project cables are assigned to this tray yet.' : drawn && describeTrayFill(drawn.check).status !== 'na' ? 'Its Article 392 result is drawn below.' : 'Its Article 392 result needs the values marked Missing below.';
    const detail = trayId
      ? `${loaded} cable(s) are loaded for this tray. ${note} ${summarizeCableWorkflow(allCables).routingReady} cable schedule row(s) are routing-ready. Changes here are not written back to the schedules.`
      : trays.length ? `${trays.length} tray record(s) are available. Selecting one loads its dimensions, compartments, and cable assignments; New blank tray keeps manual entry.`
        : 'Type a tray and its cables below. In a project, trays come from the Raceway Schedule and cables from the Cable Schedule.';
    const options = trays.map(trayIdentity).filter(Boolean).map(id => `<option value="${escapeHtml(id)}"${id.toLowerCase() === trayId.toLowerCase() ? ' selected' : ''}>${escapeHtml(id)}</option>`).join('');
    byId('tray-fill-handoff').innerHTML = `
      <div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(detail)}</p></div>
      <span>
        ${trays.length ? `<label class="tray-fill-project-picker">Project tray<select id="tray-fill-project-selector"><option value="">New blank tray</option>${options}</select></label>` : ''}
        <a class="btn" href="racewayschedule.html">Raceway Schedule</a>
        <a class="btn" href="cableschedule.html">Cable Schedule</a>
        <a class="btn" href="optimalRoute.html">Routing</a>
      </span>`;
    byId('tray-fill-project-selector')?.addEventListener('change', event => openTray(event.target, trayId));
  }

  // Keep the URL on the tray being reviewed so a reload reopens it.
  function trayUrl(trayId, { blank = false } = {}) {
    const url = new URL(window.location.href);
    url.searchParams.delete('tray');
    url.searchParams.delete(BLANK_TRAY_PARAM);
    if (trayId) url.searchParams.set('tray', trayId);
    if (blank) url.searchParams.set(BLANK_TRAY_PARAM, '1');
    return url.toString();
  }

  /** Another tray replaces the inputs, so it asks first when something was typed. */
  async function openTray(selector, before) {
    const tray = findTrayById(readStoredList(getTrays), selector.value);
    const replace = !dirty.isDirty() || await openModal({
      title: 'Replace tray inputs?', description: `Your unsaved tray and cable entries will be replaced by ${tray ? trayIdentity(tray) : 'a new blank tray'}.`, primaryText: 'Replace', secondaryText: 'Cancel',
    });
    if (!replace) { selector.value = before; return; }
    if (!tray) {
      // A blank tray is the page's initial state; reload into it.
      dirty.markClean();
      window.location.assign(trayUrl('', { blank: true }));
      return;
    }
    showTray({ tray, cables: projectCablesForTray(trayIdentity(tray)) });
    window.history.replaceState(window.history.state, '', trayUrl(trayIdentity(tray)));
  }

  function showTray(context) {
    const id = trayIdentity(context?.tray);
    if (!id) return;
    const tray = { ...context.tray, width: trayInsideWidthIn(context.tray) ?? 12, height: trayUsableDepthIn(context.tray) ?? 3 };
    const list = Array.isArray(context.cables) ? context.cables : projectCablesForTray(id);
    shownTray = { tray, cables: list };
    setSelect(byId('trayWidth'), tray.width);
    byId('trayDepth').value = tray.height;
    byId('trayName').value = id;
    byId('trayType').value = trayTypeSelectValue(tray.tray_type);
    const slots = Math.min(MOST_COMPARTMENTS, Math.max(1, parseInt(tray.num_slots, 10) || 1));
    let slotNames = {};
    try { slotNames = (typeof tray.slot_groups === 'string' ? JSON.parse(tray.slot_groups) : tray.slot_groups) || {}; } catch { /* a name is only a label */ }
    compartments = Array.from({ length: slots }, (_, index) => ({ id: index + 1, width: tray.width / slots, depth: tray.height, label: slots > 1 ? slotNames[String(index)] || `Slot ${index + 1}` : '' }));
    drawCompartments();
    drawn = null;
    [answerHost, results].forEach(host => { host.innerHTML = ''; });
    table.set(list.map(cable => { const row = trayFillRowFromCable(cable); return { ...row, cableType: normalizeTrayCableType(row.cableType), fromProject: true }; }));
    // A tray whose cables lack a value says so in its answer. Nothing pops up.
    if (list.length) calculate({ quiet: true });
    drawHandoff();
    dirty.markClean();
  }

  // Open on a tray instead of a blank 12 in tray: a stored handoff first, then ?blank=1 or ?tray=, then the first project tray
  // (src/tray-fill/initialTraySelection.mjs). Runs once, at page load.
  const projectTrays = readStoredList(getTrays);
  const projectCables = readStoredList(getCables);
  table.set([blankCable()]);
  const initial = selectInitialTray({ stored: getItem('trayFillData'), search: window.location.search, trays: projectTrays, cablesForTray: id => projectCablesForTray(id, projectCables) });
  const { search } = window.location;
  const kept = draft.restore();
  if (initial.source === 'handoff') {
    try { showTray(initial.context); } catch (error) { console.error('Failed to load trayFillData', error); }
    removeItem('trayFillData');
    // The handoff is one-shot; point the URL at the tray so a reload reopens it.
    const tray = findTrayById(projectTrays, trayIdentity(initial.context.tray));
    if (tray) window.history.replaceState(window.history.state, '', trayUrl(trayIdentity(tray)));
  } else if (!search && kept?.cables?.length) {
    profiles.load({ tray: { width: kept.trayWidth, depth: kept.trayDepth, type: kept.trayType, tray_id: kept.trayName }, cables: kept.cables, compartments: kept.compartments });
  } else if (initial.tray) {
    showTray({ tray: initial.tray, cables: projectCablesForTray(trayIdentity(initial.tray), projectCables) });
  } else {
    shownTray = initial.source === 'missing' ? { missingTrayId: initial.requestedTrayId } : {};
    drawHandoff();
  }
  dirty.markClean();

  byId('tour-btn')?.addEventListener('click', () => startTour(TRAYFILL_TOUR_STEPS, 'trayFill'));
});
