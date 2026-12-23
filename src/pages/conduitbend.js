import { BEND_CONDUIT_TYPES, bendConduitType, runConduitBendSchedule, OFFSET_TABLE } from '../../analysis/conduitBendSchedule.mjs';
import {
  buildConduitBendVisualModel,
  normalizeBendLayout,
  normalizeConduitRunLayout,
  normalizePullBoxPosition
} from '../../analysis/conduitBendVisualModel.mjs';
import { sizePullBox, parseTradeSizeList } from '../../analysis/pullBoxSizing.mjs';
import { captureStudyRunContext, getConduits, getDuctbanks, getStudies, hasNamedProjectContext, on, STORAGE_KEYS } from '../../dataStore.mjs';
import { conduitRecordId } from '../../analysis/ductbankConduitAssignment.mjs';
import { assignConduitCables } from '../../analysis/conduitCableAssignments.mjs';
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import { projectValue, typedValue } from '../../analysis/valueRecord.mjs';
import '../../analysis/answers/raceway.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { clearFieldMessages, showFieldMessage } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { removeValueSource, showValueSource } from '../components/valueSourceTag.js';
import { bendSketch, HEIGHT_NAMES } from '../conduit-bend/drawing.mjs';
import { bendCsv, bendTablesHtml, pullBoxTablesHtml, runBarsHtml } from '../conduit-bend/results.mjs';
import { escapeHtml } from '../htmlUtils.mjs';
import { followUnits } from '../structural/sketchFields.mjs';
import { saveTextFile } from '../structural/textOut.mjs';
import { renderIsometricSvg } from '../utils/isometricSvg.js';
import '../units/sizeNames.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
  initStudyApprovalPanel('conduitBendSchedule');

  const addRunBtn     = document.getElementById('add-run-btn');
  const addPullboxBtn = document.getElementById('add-pullbox-btn');
  const runBtn        = document.getElementById('run-btn');
  const exportBtn     = document.getElementById('export-btn');
  const exampleNote   = document.getElementById('example-note');
  const isoCanvas     = document.getElementById('conduit-iso-canvas');
  const isoSummary    = document.getElementById('conduit-iso-summary');
  const isoStatus     = document.getElementById('conduit-iso-status');
  const isoInspector  = document.getElementById('conduit-iso-inspector');

  let latestVisualModel = null;
  let selectedIsoId = '';
  let runCount = 0;
  let pbCount = 0;
  const TRADE_SIZES = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 3.5, 4];
  const OFFSET_ANGLES = Object.keys(OFFSET_TABLE).map(Number);

  /** The row being edited: the drawing shows this bend. */
  let chosenRow = null;
  let shown = null;
  const runsHost = document.getElementById('runs-container');
  const rowShown = () => (chosenRow && runsHost.contains(chosenRow) ? chosenRow : runsHost.querySelector('.dynamic-row'));
  const sketch = followUnits(createInputSketch({
    host: document.getElementById('bend-sketch'), title: bendSketch.title, root: runsHost, draw: bendSketch.draw,
    fields: bendSketch.fields(selector => { const row = rowShown(); return row?.querySelector(selector) || row?.closest('.dynamic-card')?.querySelector(selector) || null; }),
  }));
  ['focusin', 'click'].forEach(type => runsHost.addEventListener(type, event => {
    const row = event.target.closest('.dynamic-row') || (chosenRow?.closest('.dynamic-card') === event.target.closest('.dynamic-card') ? chosenRow : event.target.closest('.dynamic-card')?.querySelector('.dynamic-row'));
    if (row && row !== chosenRow) { chosenRow = row; sketch.refresh(); }
  }));

  /** The cards of the example as it was added. While they stand there, the page is worked out and not saved. */
  const exampleCards = () => [...document.querySelectorAll('.dynamic-card[data-example]')];
  // Typing in the example, or another bend in it or one less, makes it the person's own run.
  ['input', 'click'].forEach(type => ['runs-container', 'pullbox-container'].forEach(id => document.getElementById(id).addEventListener(type, event => {
    if (type === 'click' && !event.target.closest('.add-bend-btn, .remove-bend-btn')) return;
    if (event.target.closest('.dynamic-card[data-example]')) exampleCards().forEach(card => card.removeAttribute('data-example'));
  }, true)));

  addRunBtn.addEventListener('click', () => addRunCard());
  document.getElementById('example-btn').addEventListener('click', showExample);
  addPullboxBtn.addEventListener('click', () => addPullBoxCard());
  runBtn.addEventListener('click', () => calculate());
  exportBtn.addEventListener('click', exportCsv);
  document.getElementById('runs-container').addEventListener('input', renderLivePreviewFromInputs);
  document.getElementById('runs-container').addEventListener('change', renderLivePreviewFromInputs);
  document.getElementById('runs-container').addEventListener('click', handleLayoutInputSelection);
  document.getElementById('pullbox-container').addEventListener('input', renderLivePreviewFromInputs);
  document.getElementById('pullbox-container').addEventListener('change', renderLivePreviewFromInputs);
  document.getElementById('pullbox-container').addEventListener('click', handleLayoutInputSelection);
  isoCanvas?.addEventListener('click', handleIsoSelection);
  isoCanvas?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    handleIsoSelection(event);
  });

  // Restore saved state
  const saved = getStudies().conduitBendSchedule;
  if (saved && saved._inputs) {
    restoreInputs(saved._inputs);
    calculate();
    exportBtn.disabled = false;
  } else if (saved && saved.runs) {
    const legacyInputs = legacyInputsFromResult(saved);
    restoreInputs(legacyInputs);
    calculate();
    exportBtn.disabled = false;
  } else {
    addRunCard('Conduit Run 1');
    renderLivePreviewFromInputs();
  }
  recalculateOnInput({ regions: ['results'], companions: ['pullbox-results'], run: ['run-btn'], exports: ['export-btn'], recalculate: fail => calculate(fail) });
  on(STORAGE_KEYS.conduits, drawConduitPickers);
  on(STORAGE_KEYS.ductbanks, drawConduitPickers);

  /** A run and a box to try the page with. They replace a run only when nothing is typed in it. */
  function showExample() {
    const first = runsHost.querySelector('.dynamic-card');
    if (first && ![...first.querySelectorAll('.bend-dim')].some(field => field.value !== '')) first.remove();
    addRunCard('Example run', 1, [{ type: 'offset', dimension: 6, angle: 45 }, { type: '90', dimension: 24 }], { end: { xFt: 17, yFt: 12.5, zFt: 0 } });
    addPullBoxCard('Example pull box', 'straight', [1]);
    [runsHost, document.getElementById('pullbox-container')].forEach(host => { [...host.querySelectorAll('.dynamic-card')].at(-1).dataset.example = 'true'; });
    chosenRow = [...runsHost.querySelectorAll('.dynamic-card')].at(-1).querySelector('.dynamic-row');
    calculate();
  }

  // -------------------------------------------------------------------
  // Conduits of the project
  // -------------------------------------------------------------------

  function projectConduits() {
    return hasNamedProjectContext() ? assignConduitCables({ conduits: getConduits(), ductbanks: getDuctbanks() }).conduits.filter(conduit => conduitRecordId(conduit)) : [];
  }
  function sizeOf(conduit) { return parseTradeSizeList(`${conduit?.trade_size ?? ''}`).sizes[0]; }

  const typeOf = conduit => conduit?.type || conduit?.conduit_type || conduit?.material || '';

  /** The list "Take a conduit of the project" of each run, and the tag of its trade size. */
  function drawConduitPickers() {
    const conduits = projectConduits();
    runsHost.querySelectorAll('.dynamic-card').forEach(card => {
      const holder = card.querySelector('.run-conduit-pick');
      const select = holder.querySelector('select');
      const kept = card.dataset.conduitId || '';
      holder.hidden = !conduits.length;
      select.innerHTML = `<option value="">Type it myself</option>${conduits.map(conduit => { const id = conduitRecordId(conduit); return `<option value="${escapeHtml(id)}">${escapeHtml(id)}${sizeOf(conduit) ? `, ${sizeOf(conduit)} in` : ', no trade size'}</option>`; }).join('')}`;
      select.value = conduits.some(conduit => conduitRecordId(conduit) === kept) ? kept : '';
      tagTradeSize(card, conduits);
    });
  }

  function tagTradeSize(card, conduits = projectConduits()) {
    const field = card.querySelector('.run-trade-size');
    const conduit = conduits.find(item => conduitRecordId(item) === card.dataset.conduitId);
    const size = sizeOf(conduit);
    if (!size) { removeValueSource(field); return; }
    const use = { label: 'Use project value', run: () => { field.value = String(size); field.dispatchEvent(new Event('change', { bubbles: true })); } };
    if (parseFloat(field.value) === size) showValueSource(field, projectValue(size, 'in', 'Raceway Schedule'));
    else showValueSource(field, typedValue(parseFloat(field.value), 'in', `The project has ${size} in for ${card.dataset.conduitId} in Raceway Schedule.`), TRADE_SIZES.includes(size) ? use : null);
  }

  function takeConduit(card, id) {
    card.dataset.conduitId = id;
    const conduit = projectConduits().find(item => conduitRecordId(item) === id);
    if (conduit) {
      const set = (selector, value) => { if (value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value))) card.querySelector(selector).value = String(Number(value)); };
      card.querySelector('.run-label').value = id;
      if (TRADE_SIZES.includes(sizeOf(conduit))) set('.run-trade-size', sizeOf(conduit));
      card.querySelector('.run-conduit-type').value = bendConduitType(typeOf(conduit));
      ['start', 'end'].forEach(end => ['x', 'y', 'z'].forEach(axis => set(`.run-${end}-${axis}`, conduit[`${end}_${axis}`])));
      runsHost.dispatchEvent(new Event('change', { bubbles: true }));
      card.querySelector('.run-label').dispatchEvent(new Event('change', { bubbles: true }));
    }
    tagTradeSize(card);
  }

  // -------------------------------------------------------------------
  // Run card builder
  // -------------------------------------------------------------------

  function addRunCard(label = '', tradeSize = 1, bends = [], layout = null, conduitId = '', conduitType = '') {
    runCount++;
    const id  = `run-${runCount}`;
    const container = document.getElementById('runs-container');
    // A run saved before the page asked takes the type of its project conduit, else EMT.
    const chosenType = conduitType || bendConduitType(conduitId && typeOf(projectConduits().find(item => conduitRecordId(item) === conduitId)));
    const normalizedLayout = normalizeConduitRunLayout({ layout: layout || {} }, { bends }, runCount - 1);

    const card = document.createElement('div');
    card.className = 'dynamic-card field-group';
    card.dataset.runId = id;
    if (conduitId) card.dataset.conduitId = conduitId;
    card.setAttribute('role', 'listitem');

    card.innerHTML = `
      <label class="run-conduit-pick" hidden>Take a conduit of the project
        <select data-study-lifecycle-ignore="true" aria-label="Take a conduit of the project"></select>
      </label>
      <div class="bend-fields">
        <label>Run label
          <input type="text" class="run-label" value="${escapeHtml(label || `Conduit Run ${runCount}`)}" aria-label="Conduit run label">
        </label>
        <label>Trade size (inches)
          <select class="run-trade-size" data-size-name="trade" aria-label="Trade size">
            ${tradeSizeOptions(tradeSize)}
          </select>
        </label>
        <label>Conduit
          <select class="run-conduit-type" aria-label="Conduit">
            ${Object.entries(BEND_CONDUIT_TYPES).map(([value, name]) => `<option value="${value}" ${value === chosenType ? 'selected' : ''}>${name}</option>`).join('')}
          </select>
        </label>
        <button type="button" class="btn btn-sm remove-run-btn" aria-label="Remove this run">Remove Run</button>
      </div>
      <div class="bends-list" aria-label="Bends for this run" role="list"></div>
      <button type="button" class="btn btn-sm add-bend-btn">+ Add Bend</button>
      <details class="conduit-layout-details">
        <summary>Coordinates, only for the 3D layout</summary>
        <div class="conduit-layout-grid">
          <label>Start X (ft)
            <input type="number" class="run-start-x" data-base-unit="ft" step="any" value="${inputNumber(normalizedLayout.start.xFt)}" aria-label="Run start X in feet">
          </label>
          <label>Start Y (ft)
            <input type="number" class="run-start-y" data-base-unit="ft" step="any" value="${inputNumber(normalizedLayout.start.yFt)}" aria-label="Run start Y in feet">
          </label>
          <label>Start Z (ft)
            <input type="number" class="run-start-z" data-base-unit="ft" step="any" value="${inputNumber(normalizedLayout.start.zFt)}" aria-label="Run start Z in feet">
          </label>
          <label>End X (ft)
            <input type="number" class="run-end-x" data-base-unit="ft" step="any" value="${inputNumber(normalizedLayout.end.xFt)}" aria-label="Run end X in feet">
          </label>
          <label>End Y (ft)
            <input type="number" class="run-end-y" data-base-unit="ft" step="any" value="${inputNumber(normalizedLayout.end.yFt)}" aria-label="Run end Y in feet">
          </label>
          <label>End Z (ft)
            <input type="number" class="run-end-z" data-base-unit="ft" step="any" value="${inputNumber(normalizedLayout.end.zFt)}" aria-label="Run end Z in feet">
          </label>
          <label>Heading (deg)
            <input type="number" class="run-heading" step="any" value="${inputNumber(normalizedLayout.headingDeg)}" aria-label="Run heading degrees">
          </label>
          <label>End tolerance (ft)
            <input type="number" class="run-tolerance" data-base-unit="ft" min="0" step="any" value="${inputNumber(normalizedLayout.endToleranceFt)}" aria-label="Run end tolerance in feet">
          </label>
        </div>
      </details>
    `;

    card.querySelector('.run-conduit-pick select').addEventListener('change', event => { event.stopPropagation(); takeConduit(card, event.target.value); });
    card.querySelector('.run-trade-size').addEventListener('change', () => tagTradeSize(card));
    card.querySelector('.remove-run-btn').addEventListener('click', () => {
      card.remove();
      renderLivePreviewFromInputs();
    });
    card.querySelector('.add-bend-btn').addEventListener('click', () =>
      addBendRow(card.querySelector('.bends-list'), {})
    );

    container.appendChild(card);

    const bendsList = card.querySelector('.bends-list');
    for (const [bendIndex, b] of bends.entries()) addBendRow(bendsList, b, bendIndex);
    if (bends.length === 0) addBendRow(bendsList, {}, 0);
    drawConduitPickers();
  }

  function addBendRow(list, bend = {}, bendIndex = null) {
    const type = bend.type || 'offset';
    const dimension = bend.dimension === null || bend.dimension === undefined || bend.dimension === '' ? '' : inputNumber(bend.dimension);
    const angle = bend.angle ?? 45;
    const normalizedLayout = normalizeBendLayout(bend, bend, bendIndex ?? list.querySelectorAll('.dynamic-row').length);
    const row = document.createElement('div');
    row.className = 'dynamic-row bend-fields';
    row.setAttribute('role', 'listitem');

    row.innerHTML = `
      <label>Type
        <select class="bend-type" aria-label="Bend type">
          <option value="90"     ${type === '90'     ? 'selected' : ''}>90° Stub-up</option>
          <option value="offset" ${type === 'offset' ? 'selected' : ''}>Offset</option>
          <option value="kick"   ${type === 'kick'   ? 'selected' : ''}>Kick</option>
          <option value="saddle" ${type === 'saddle' ? 'selected' : ''}>3-Bend Saddle</option>
        </select>
      </label>
      <label><span class="bend-dim-name">Height</span> (in)
        <input type="number" class="bend-dim" data-base-unit="in" min="0" step="any" value="${dimension}">
      </label>
      <label class="angle-label">Angle (°)
        <select class="bend-angle" aria-label="Bend angle">
          ${angleOptions(angle)}
        </select>
      </label>
      <button type="button" class="btn btn-sm remove-bend-btn" aria-label="Remove this bend">&times;</button>
      <details class="bend-place">
        <summary>Place in the run, only for the 3D layout</summary>
        <div class="bend-fields">
      <label>Station (ft)
        <input type="number" class="bend-station" data-base-unit="ft" min="0" step="any" value="${inputNumber(normalizedLayout.stationFt)}" aria-label="Bend station from run start in feet">
      </label>
      <label>Plane
        <select class="bend-plane" aria-label="Bend plane">
          <option value="horizontal" ${normalizedLayout.plane === 'horizontal' ? 'selected' : ''}>Horizontal</option>
          <option value="vertical" ${normalizedLayout.plane === 'vertical' ? 'selected' : ''}>Vertical</option>
        </select>
      </label>
      <label>Direction
        <select class="bend-direction" aria-label="Bend direction">
          ${directionOptions(normalizedLayout.plane, normalizedLayout.direction)}
        </select>
      </label>
        </div>
      </details>
    `;

    const typeSelect = row.querySelector('.bend-type');
    const angleLabel = row.querySelector('.angle-label');
    const planeSelect = row.querySelector('.bend-plane');
    const directionSelect = row.querySelector('.bend-direction');
    function toggleAngle() {
      const t = typeSelect.value;
      angleLabel.hidden = (t === '90' || t === 'saddle');
      row.querySelector('.bend-dim-name').textContent = HEIGHT_NAMES[t];
    }
    typeSelect.addEventListener('change', toggleAngle);
    toggleAngle();

    planeSelect.addEventListener('change', () => {
      directionSelect.innerHTML = directionOptions(planeSelect.value, directionSelect.value);
    });
    row.querySelector('.remove-bend-btn').addEventListener('click', () => {
      row.remove();
      renderLivePreviewFromInputs();
    });
    list.appendChild(row);
    chosenRow = row;
    renderLivePreviewFromInputs();
  }

  // -------------------------------------------------------------------
  // Pull-box card builder
  // -------------------------------------------------------------------

  function addPullBoxCard(label = '', pullType = 'straight', wallA = [], wallB = [], position = null, wallAName = 'Wall A', wallBName = 'Wall B', fittingWidth = null) {
    pbCount++;
    const container = document.getElementById('pullbox-container');
    // Every conduit on one wall is a U pull. It used to share one choice with the angle pull.
    if (pullType === 'angle' && Math.min(wallA.length, wallB.length) === 0 && wallA.length + wallB.length > 1) { pullType = 'u'; if (!wallA.length) [wallA, wallB] = [wallB, []]; }
    const normalizedPosition = normalizePullBoxPosition({ position: position || {} }, pbCount - 1);

    const card = document.createElement('div');
    card.className = 'dynamic-card field-group';
    card.setAttribute('role', 'listitem');

    card.innerHTML = `
      <div class="field-row-inline">
        <label>Label
          <input type="text" class="pb-label" value="${escapeHtml(label || `Pull Box ${pbCount}`)}" aria-label="Pull box label">
        </label>
        <label>Pull type
          <select class="pb-type" aria-label="Pull type">
            <option value="straight" ${pullType === 'straight' ? 'selected' : ''}>Straight Pull</option>
            <option value="angle"    ${pullType === 'angle'    ? 'selected' : ''}>Angle Pull</option>
            <option value="u"        ${pullType === 'u'        ? 'selected' : ''}>U Pull</option>
          </select>
        </label>
        <button type="button" class="btn btn-sm remove-pb-btn" aria-label="Remove pull box">Remove</button>
      </div>
      <div class="conduit-layout-grid">
        <label>Box X (ft)
          <input type="number" class="pb-x" data-base-unit="ft" step="any" value="${inputNumber(normalizedPosition.xFt)}" aria-label="Pull box X coordinate in feet">
        </label>
        <label>Box Y (ft)
          <input type="number" class="pb-y" data-base-unit="ft" step="any" value="${inputNumber(normalizedPosition.yFt)}" aria-label="Pull box Y coordinate in feet">
        </label>
        <label>Box Z (ft)
          <input type="number" class="pb-z" data-base-unit="ft" step="any" value="${inputNumber(normalizedPosition.zFt)}" aria-label="Pull box Z coordinate in feet">
        </label>
        <label>Wall A label
          <input type="text" class="pb-walla-name" value="${escapeHtml(wallAName || 'Wall A')}" aria-label="Pull box wall A label">
        </label>
        <label>Wall B label
          <input type="text" class="pb-wallb-name" value="${escapeHtml(wallBName || 'Wall B')}" aria-label="Pull box wall B label">
        </label>
      </div>
      <div class="pb-straight-section">
        <label>Largest conduit trade size (in)
          <select class="pb-straight-ts" data-size-name="trade" aria-label="Largest trade size">
            ${tradeSizeOptions(parseNumber(wallA[0]) || 1)}
          </select>
        </label>
      </div>
      <div class="pb-angle-section" hidden>
        <p class="hint pb-angle-only">Enter trade sizes of all conduits entering each wall (comma-separated).</p>
        <p class="hint pb-u-only">Both conduits are on one wall. Enter the trade sizes of all conduits on it (comma-separated).</p>
        <label>Wall A conduit sizes (in): <input type="text" class="pb-walla" placeholder="e.g. 2, 1-1/2, 1" value="${escapeHtml(sanitizeTradeSizeList(wallA).join(', '))}"></label>
        <label class="pb-angle-only">Wall B conduit sizes (in): <input type="text" class="pb-wallb" placeholder="e.g. 2, 1-1/2" value="${escapeHtml(sanitizeTradeSizeList(wallB).join(', '))}"></label>
        <label class="pb-u-only">Width of each locknut or bushing (in): <input type="number" class="pb-fitting" data-base-unit="in" min="0" step="any" placeholder="Optional" value="${fittingWidth > 0 ? inputNumber(fittingWidth) : ''}"></label>
        <p class="hint pb-u-only" data-units-text="in">About 3 in for a 2 in conduit. Without it the box is shown as incomplete.</p>
      </div>
    `;

    const typeSelect    = card.querySelector('.pb-type');
    const straightSec   = card.querySelector('.pb-straight-section');
    const angleSec      = card.querySelector('.pb-angle-section');

    function toggleSections() {
      const isAngle = typeSelect.value !== 'straight';
      straightSec.hidden = isAngle;
      angleSec.hidden    = !isAngle;
      card.querySelectorAll('.pb-angle-only').forEach(part => { part.hidden = typeSelect.value !== 'angle'; });
      card.querySelectorAll('.pb-u-only').forEach(part => { part.hidden = typeSelect.value !== 'u'; });
    }
    typeSelect.addEventListener('change', toggleSections);
    toggleSections();

    card.querySelector('.remove-pb-btn').addEventListener('click', () => {
      card.remove();
      renderLivePreviewFromInputs();
    });
    container.appendChild(card);
    renderLivePreviewFromInputs();
  }

  // -------------------------------------------------------------------
  // Calculate
  // -------------------------------------------------------------------

  /** @param {((title: string, message?: string) => void) | null} [fail] given while somebody types: the result area then says what is wrong */
  function calculate(fail = null) {
    clearFieldMessages();
    const blank = [...runsHost.querySelectorAll('.bend-dim')].find(field => !(parseFloat(field.value) > 0));
    if (blank) {
      const text = `Enter the ${blank.closest('label').querySelector('.bend-dim-name').textContent.toLowerCase()}, more than 0.`;
      if (fail) fail('Check the inputs', text);
      else showFieldMessage(blank, text, { focus: true });
      return;
    }
    const runsInput    = readRunInputs();
    const pullboxInput = readPullBoxInputs();
    if (!runsInput.length && !pullboxInput.length) {
      if (fail) fail('Add a conduit run or a pull point.');
      else showFieldMessage(addRunBtn, 'Add a conduit run or a pull point first.');
      return;
    }
    const runInputs = { runs: runsInput, pullBoxes: pullboxInput };
    const runContext = captureStudyRunContext('conduitBendSchedule', { inputs: runInputs, options: {} });
    const result = { ...runConduitBendSchedule(runsInput), pullBoxResults: sizeBoxes(pullboxInput), _inputs: runInputs };
    renderResults(result);
    exportBtn.disabled = false;
    exampleNote.hidden = !exampleCards().length;
    if (!exampleNote.hidden) return;
    saveShownStudy('conduitBendSchedule', result, runContext);
  }

  function sizeBoxes(boxes) {
    return boxes.map(box => {
      try { return sizePullBox(box); }
      catch (error) { return { label: box.label, error: error.message }; }
    });
  }

  // -------------------------------------------------------------------
  // Input reading
  // -------------------------------------------------------------------

  function readRunInputs() {
    const cards = document.querySelectorAll('#runs-container .dynamic-card');
    return Array.from(cards).map(card => ({
      label:     card.querySelector('.run-label').value.trim(),
      ...(card.dataset.conduitId ? { conduitId: card.dataset.conduitId } : {}),
      tradeSize: parseFloat(card.querySelector('.run-trade-size').value),
      conduitType: card.querySelector('.run-conduit-type').value === 'rigid' ? 'rigid' : 'emt',
      layout: {
        start: {
          xFt: parseNumber(card.querySelector('.run-start-x').value),
          yFt: parseNumber(card.querySelector('.run-start-y').value),
          zFt: parseNumber(card.querySelector('.run-start-z').value),
        },
        end: {
          xFt: parseNumber(card.querySelector('.run-end-x').value),
          yFt: parseNumber(card.querySelector('.run-end-y').value),
          zFt: parseNumber(card.querySelector('.run-end-z').value),
        },
        headingDeg: parseNumber(card.querySelector('.run-heading').value),
        endToleranceFt: parseNumber(card.querySelector('.run-tolerance').value),
      },
      bends: Array.from(card.querySelectorAll('.bends-list .dynamic-row')).map(row => ({
        type:      row.querySelector('.bend-type').value,
        dimension: parseFloat(row.querySelector('.bend-dim').value),
        angle:     parseFloat(row.querySelector('.bend-angle').value),
        layout: {
          stationFt: parseNumber(row.querySelector('.bend-station').value),
          plane: row.querySelector('.bend-plane').value,
          direction: row.querySelector('.bend-direction').value,
        },
      })),
    }));
  }

  function readPullBoxInputs() {
    const cards = document.querySelectorAll('#pullbox-container .dynamic-card');
    return Array.from(cards).map(card => {
      const pullType = card.querySelector('.pb-type').value;
      if (pullType === 'straight') {
        return {
          label:            card.querySelector('.pb-label').value.trim(),
          pullType:         'straight',
          largestTradeSize: parseFloat(card.querySelector('.pb-straight-ts').value),
          position: readPullBoxPosition(card),
          wallAName: card.querySelector('.pb-walla-name').value.trim(),
          wallBName: card.querySelector('.pb-wallb-name').value.trim(),
        };
      }
      const wallALists = parseTradeSizeList(card.querySelector('.pb-walla').value);
      const wallBLists = pullType === 'u' ? { sizes: [], invalid: [] } : parseTradeSizeList(card.querySelector('.pb-wallb').value);
      return {
        label:    card.querySelector('.pb-label').value.trim(),
        pullType,
        ...(pullType === 'u' && parseNumber(card.querySelector('.pb-fitting').value) > 0 ? { fittingWidth: parseNumber(card.querySelector('.pb-fitting').value) } : {}),
        wallA:    wallALists.sizes,
        wallB:    wallBLists.sizes,
        invalidSizes: [...wallALists.invalid, ...wallBLists.invalid],
        position: readPullBoxPosition(card),
        wallAName: card.querySelector('.pb-walla-name').value.trim(),
        wallBName: card.querySelector('.pb-wallb-name').value.trim(),
      };
    });
  }

  function readPullBoxPosition(card) {
    return {
      xFt: parseNumber(card.querySelector('.pb-x').value),
      yFt: parseNumber(card.querySelector('.pb-y').value),
      zFt: parseNumber(card.querySelector('.pb-z').value),
    };
  }

  // -------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------

  function renderResults(result) {
    shown = result;
    const results = document.getElementById('results');
    const boxes = document.getElementById('pullbox-results');
    const runs = result.runs || [];
    results.hidden = false;
    results.innerHTML = `<div id="bend-answer"></div>${runBarsHtml(runs)}${bendTablesHtml(runs)}`;
    renderAnswer(results.querySelector('#bend-answer'), describeStudyAnswer('conduitBendSchedule', result), { onAction: action => { if (action === 'add-pull-point') addPullboxBtn.click(); } });
    boxes.innerHTML = pullBoxTablesHtml(result.pullBoxResults || []);
    boxes.hidden = !boxes.innerHTML;
    renderIsoPreview(result);
  }

  function renderLivePreviewFromInputs() {
    const runsInput = readRunInputs();
    const pullboxInput = readPullBoxInputs();
    const result = {
      ...runConduitBendSchedule(runsInput),
      pullBoxResults: sizeBoxes(pullboxInput),
      _inputs: { runs: runsInput, pullBoxes: pullboxInput },
    };
    renderIsoPreview(result);
    sketch.refresh();
    exampleNote.hidden = !exampleCards().length;
  }

  function renderIsoPreview(result) {
    if (!isoCanvas) return;
    latestVisualModel = buildConduitBendVisualModel(result);
    isoCanvas.innerHTML = renderIsometricSvg(latestVisualModel, {
      titleId: 'conduit-iso-svg-title',
      descId: 'conduit-iso-svg-desc',
      selectedId: selectedIsoId,
      title: 'Conduit bend 3D run layout',
      desc: 'Isometric layout of conduit runs, bend stations, and pull-box coordinates.'
    });
    const summary = latestVisualModel.summary;
    const counts = `${summary.runs} run${summary.runs === 1 ? '' : 's'}, ${summary.bends} bend${summary.bends === 1 ? '' : 's'}, ${summary.pullBoxes} pull point${summary.pullBoxes === 1 ? '' : 's'} shown from physical layout fields.`;
    if (isoSummary.textContent !== counts) isoSummary.textContent = counts;
    isoStatus.innerHTML = latestVisualModel.summary.hasWarnings
      ? `<span class="fill-badge fill-warn">${latestVisualModel.warnings.length} layout warning${latestVisualModel.warnings.length === 1 ? '' : 's'}, listed beside the picture</span>`
      : '<span class="fill-badge fill-ok">Layout aligned</span>';
    syncLayoutSelectionClasses();
    renderIsoInspector();
  }

  function handleIsoSelection(event) {
    const target = event.target.closest?.('[data-iso-id]');
    if (!target) return;
    event.preventDefault();
    selectedIsoId = target.dataset.isoId;
    if (latestVisualModel) {
      isoCanvas.innerHTML = renderIsometricSvg(latestVisualModel, {
        titleId: 'conduit-iso-svg-title',
        descId: 'conduit-iso-svg-desc',
        selectedId: selectedIsoId,
        title: 'Conduit bend 3D run layout',
        desc: 'Isometric layout of conduit runs, bend stations, and pull-box coordinates.'
      });
    }
    syncLayoutSelectionClasses();
    renderIsoInspector();
  }

  function handleLayoutInputSelection(event) {
    if (event.target.closest('button')) return;
    const bendRow = event.target.closest('#runs-container .dynamic-row');
    if (bendRow) {
      const runCard = bendRow.closest('#runs-container .dynamic-card');
      const runCards = [...document.querySelectorAll('#runs-container .dynamic-card')];
      const runIndex = runCards.indexOf(runCard);
      const bendIndex = [...runCard.querySelectorAll('.dynamic-row')].indexOf(bendRow);
      if (runIndex >= 0 && bendIndex >= 0) {
        selectedIsoId = `run-${runIndex}-bend-${bendIndex}`;
        renderLivePreviewFromInputs();
      }
      return;
    }

    const pullBoxCard = event.target.closest('#pullbox-container .dynamic-card');
    if (pullBoxCard) {
      const index = [...document.querySelectorAll('#pullbox-container .dynamic-card')].indexOf(pullBoxCard);
      if (index >= 0) {
        selectedIsoId = `pullbox-${index}`;
        renderLivePreviewFromInputs();
      }
    }
  }

  function syncLayoutSelectionClasses() {
    document.querySelectorAll('#runs-container .dynamic-row').forEach(row => {
      const runCard = row.closest('#runs-container .dynamic-card');
      const runIndex = [...document.querySelectorAll('#runs-container .dynamic-card')].indexOf(runCard);
      const bendIndex = [...runCard.querySelectorAll('.dynamic-row')].indexOf(row);
      row.classList.toggle('iso-linked-selected', selectedIsoId === `run-${runIndex}-bend-${bendIndex}`);
    });
    document.querySelectorAll('#pullbox-container .dynamic-card').forEach((card, index) => {
      card.classList.toggle('iso-linked-selected', selectedIsoId === `pullbox-${index}`);
    });
  }

  function renderIsoInspector() {
    if (!isoInspector || !latestVisualModel) return;
    const selected = [
      ...(latestVisualModel.markers || []),
      ...(latestVisualModel.segments || [])
    ].find(item => item.id === selectedIsoId);
    const warnings = latestVisualModel.warnings || [];
    if (!selected) {
      isoInspector.innerHTML = `
        <strong>Layout Inspector</strong>
        <p class="field-hint">Select a bend, endpoint, segment, or pull box in the visual to inspect it.</p>
        ${warnings.length ? `<ul class="iso-warning-list">${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>` : ''}`;
      return;
    }
    isoInspector.innerHTML = `
      <strong>${escapeHtml(selected.label || selected.id)}</strong>
      <dl class="iso-facts">
        <div><dt>Type</dt><dd>${escapeHtml(selected.kind || 'layout item')}</dd></div>
        <div><dt>Status</dt><dd>${escapeHtml(selected.status || 'ok')}</dd></div>
      </dl>
      ${warnings.length ? `<ul class="iso-warning-list">${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>` : ''}`;
  }

  // -------------------------------------------------------------------
  // CSV export
  // -------------------------------------------------------------------

  function exportCsv() {
    if (shown) saveTextFile('conduit-bend-schedule.csv', bendCsv(shown.runs));
  }

  // -------------------------------------------------------------------
  // Restore
  // -------------------------------------------------------------------

  function legacyInputsFromResult(result) {
    return {
      runs: (result.runs || []).map((run, index) => ({
        label: run.label || `Conduit Run ${index + 1}`,
        tradeSize: run.tradeSize || 1,
        conduitType: run.conduitType,
        layout: normalizeConduitRunLayout({}, run, index),
        bends: (run.bends || []).map((bend, bendIndex) => ({
          type: bend.type || 'offset',
          dimension: bend.dimension ?? '',
          angle: bend.angle || 45,
          layout: normalizeBendLayout({}, bend, bendIndex),
        })),
      })),
      pullBoxes: (result.pullBoxResults || []).map((box, index) => ({
        label: box.label || `Pull Box ${index + 1}`,
        pullType: box.pullType || 'straight',
        largestTradeSize: 1,
        wallA: [1],
        wallB: [],
        position: normalizePullBoxPosition({}, index),
        wallAName: 'Wall A',
        wallBName: 'Wall B',
      })),
    };
  }

  function restoreInputs(inputs) {
    if (!inputs) return;
    const { runs = [], pullBoxes = [] } = inputs;
    for (const r of runs) addRunCard(r.label, r.tradeSize, r.bends || [], r.layout || null, r.conduitId || '', r.conduitType || '');
    for (const pb of pullBoxes) {
      addPullBoxCard(pb.label, pb.pullType,
        pb.wallA || (pb.largestTradeSize ? [pb.largestTradeSize] : []),
        pb.wallB || [],
        pb.position || null,
        pb.wallAName || 'Wall A',
        pb.wallBName || 'Wall B',
        pb.fittingWidth ?? null);
    }
  }

  // -------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------

  function parseNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function sanitizeTradeSizeList(values) {
    if (!Array.isArray(values)) return [];
    return values
      .map(v => parseNumber(v, NaN))
      .filter(v => Number.isFinite(v) && v > 0)
      .map(v => formatNumber(v));
  }

  /** For a field: what was typed, so a value given in metres comes back as those metres. */
  function inputNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? String(Number(number.toPrecision(12))) : '';
  }

  function formatNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? String(Math.round(number * 100) / 100) : '';
  }

  function tradeSizeOptions(selected = 1) {
    return TRADE_SIZES.map(ts =>
      `<option value="${ts}" ${ts === parseFloat(selected) ? 'selected' : ''}>${ts}"</option>`
    ).join('');
  }

  function angleOptions(selected = 45) {
    return OFFSET_ANGLES.map(a =>
      `<option value="${a}" ${a === parseFloat(selected) ? 'selected' : ''}>${a}°</option>`
    ).join('');
  }

  function directionOptions(plane = 'horizontal', selected = '') {
    const options = plane === 'vertical'
      ? [['rise', 'Rise'], ['drop', 'Drop']]
      : [['left', 'Left'], ['right', 'Right']];
    const selectedValue = options.some(([value]) => value === selected) ? selected : options[0][0];
    return options.map(([value, label]) =>
      `<option value="${value}" ${value === selectedValue ? 'selected' : ''}>${label}</option>`
    ).join('');
  }
});
