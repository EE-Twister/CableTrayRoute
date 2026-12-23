import {
  runLightingStudy,
  parseIES,
  egressStatus,
  floorPhotometry,
  lightDependsOnDirection,
  usesOneSideOnly,
} from '../../analysis/lighting.mjs';
import { getStudies, getStudyAssessments, captureStudyRunContext } from '../../dataStore.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { escapeHtml } from '../htmlUtils.mjs';
import { studyLifecycleMetadataRows } from '../../analysis/studyExportMetadata.mjs';
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import '../../analysis/answers/equipment.mjs';
import { countOf, nothingChecked } from '../../analysis/answerModel.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { statusBadgeHtml } from '../components/resultViz.mjs';
import { clearFieldMessages, showFieldMessages } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { drawAtWidth, toMarkup } from '../components/svgKit.mjs';
import { drawLightingRoom, placedLuminaires } from '../safety/lightingSketch.mjs';
import { lightAlongPath, lightMapNode } from '../safety/lightLevels.mjs';
import { measured, sayMeasure } from '../safety/measureField.mjs';
import { inUnits, measure, onUnitsChange, unitLabel } from '../units/unitLayer.mjs';

const EGRESS_WORDS = { pass: ['pass', 'Pass'], fail: ['fail', 'Fail'], incomplete: ['warn', 'Incomplete'] };

/** The study names its inputs in its own words. Each message goes under the field it is about. */
const FIELD_OF_ERROR = [[/room length/i, 'room-length'], [/room width/i, 'room-width'], [/mounting/i, 'mounting-height'], [/number of fixtures/i, 'num-fixtures'], [/lumens/i, 'lumens-per-fixture'], [/LLF/, 'llf']];

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
  initStudyApprovalPanel('lighting');

  const calculateBtn = document.getElementById('calculate-btn');
  const exportBtn    = document.getElementById('export-btn');
  const iesFileInput = document.getElementById('ies-file');
  const iesStatus    = document.getElementById('ies-status');
  const fixPosSect   = document.getElementById('fixture-positions-section');
  const addFixBtn    = document.getElementById('add-fixture-btn');
  const layoutStats   = document.getElementById('lighting-layout-stats');

  let iesData = null; // what the IES file says, with the candelas that the floor needs in `photometry`
  let iesProblem = '';

  let iesFileName = null;
  // The lumens a file put in the field. Nobody typed them, so the next file replaces them.
  let lumensFromFile = '';
  let lastResult = null;
  let mapSize = null;

  const sketch = createInputSketch({
    host: document.getElementById('lighting-sketch'), title: 'The room and its luminaires',
    fields: {
      length: measured('#room-length', 'Room length', 'ft', { min: 0.1 }), width: measured('#room-width', 'Room width', 'ft', { min: 0.1 }),
      ceiling: measured('#ceiling-height', 'Ceiling height', 'ft'), mounting: measured('#mounting-height', 'Mounting height', 'ft'), plane: measured('#workplane-height', 'Workplane height', 'ft'),
      count: { input: '#num-fixtures', label: 'Number of luminaires' },
      // Not a field: it makes the drawing follow the positions that are entered by hand.
      placed: { label: 'Positions', choice: true, optional: true, get value() { return JSON.stringify(readFixturePositions()); } },
    },
    draw: drawLightingRoom({ positions: readFixturePositions }),
  });

  calculateBtn.addEventListener('click', calculate);
  exportBtn.addEventListener('click', exportCsv);
  iesFileInput.addEventListener('change', loadIES);
  addFixBtn.addEventListener('click', () => { addFixtureRow(); renderLayoutStats(); });
  document.getElementById('fill-fixtures-btn').addEventListener('click', () => {
    const { roomLengthFt, roomWidthFt, numFixtures } = readInputs();
    if (!(roomLengthFt > 0 && roomWidthFt > 0 && numFixtures >= 1)) return;
    restoreFixturePositions(placedLuminaires(roomLengthFt, roomWidthFt, numFixtures).positions);
    document.getElementById('fixture-positions-list').dispatchEvent(new Event('input', { bubbles: true }));
  });
  document.getElementById('fixture-positions-list').addEventListener('input', renderLayoutStats);
  [
    'room-label',
    'room-length',
    'room-width',
    'ceiling-height',
    'mounting-height',
    'workplane-height',
    'num-fixtures',
    'lumens-per-fixture',
    'llf',
    'ceiling-refl',
    'wall-refl',
  ].forEach((id) => {
    const control = document.getElementById(id);
    if (!control) return;
    control.addEventListener('input', renderLayoutStats);
    control.addEventListener('change', renderLayoutStats);
  });

  // Restore previously saved state
  const saved = getStudies().lighting;
  if (saved && saved._inputs) {
    restoreInputs(saved._inputs);
    restoreFixturePositions(saved._inputs.fixturePositions || []);
    if (saved._iesData) {
      iesFileName = saved._iesFileName || 'fixture.ies';
      if (saved._inputs.photometry) iesData = { ...saved._iesData, photometry: saved._inputs.photometry };
      // Saved before the page read every direction in the file, and with the rated lumens of the lamps.
      else iesProblem = `Load ${iesFileName} again. The project was saved with one side of the luminaire only.`;
      if (iesData && Math.round(iesData.totalLumens) === Number(saved._inputs.lumensPerFixture)) lumensFromFile = document.getElementById('lumens-per-fixture').value;
      sayIes();
    }
    renderResults(saved);
    exportBtn.disabled = !saved.valid;
  }
  renderLayoutStats();
  document.getElementById('lumens-per-fixture').addEventListener('input', sayIes);
  onUnitsChange(() => {
    renderLayoutStats();
    if (lastResult) drawLight(lastResult);
  });

  // -------------------------------------------------------------------
  // IES file loading
  // -------------------------------------------------------------------

  /** What the file gives, and a way to take its lumens over when the field says something else. */
  function sayIes() {
    if (!iesData) { iesStatus.textContent = iesProblem || 'No file loaded'; return; }
    const lumens = Math.round(iesData.totalLumens);
    const field = document.getElementById('lumens-per-fixture');
    const lamps = !iesData.lampLumens ? ''
      : ` The bare lamps give ${Math.round(iesData.lampLumens)} lm${lumens > iesData.lampLumens * 1.05 ? ', which is less. Check the file' : ''}.`;
    iesStatus.textContent = `Loaded ${iesFileName}: ${lumens} lm out of the luminaire${iesData.inputWatts ? `, ${iesData.inputWatts} W` : ''}.${lamps} `
      + `${lightDependsOnDirection(iesData.photometry) ? 'Its light is not the same all round, so the direction of its 0° plane matters. ' : 'Its light is the same all round. '}`;
    if (Math.abs(Number(field.value) - lumens) <= lumens * 0.01) return;
    const take = document.createElement('button');
    take.type = 'button';
    take.className = 'btn';
    take.textContent = `Use ${lumens} lm`;
    take.addEventListener('click', () => {
      field.value = lumens;
      lumensFromFile = field.value;
      ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
    });
    iesStatus.append(`The average uses the ${field.value || 'blank'} lm typed above. `, take);
  }

  function loadIES() {
    const file = iesFileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const { candelaSets, ...facts } = parseIES(e.target.result);
        iesData = { ...facts, photometry: floorPhotometry({ ...facts, candelaSets }) };
        iesProblem = '';
        iesFileName = file.name;
        // The number the page starts with, and the one of an earlier file, were typed by nobody. The file's own takes its place.
        const lumens = document.getElementById('lumens-per-fixture');
        if (lumens.value === lumens.defaultValue || (lumensFromFile && lumens.value === lumensFromFile)) {
          lumens.value = Math.round(iesData.totalLumens);
          lumensFromFile = lumens.value;
        }
        // The file is only of use with positions, and the drawing already shows some.
        if (!readFixturePositions().length) document.getElementById('fill-fixtures-btn').click();
        fixPosSect.open = true;
        sayIes();
      } catch (err) {
        const stays = iesFileName && lumensFromFile && document.getElementById('lumens-per-fixture').value === lumensFromFile
          ? ` The ${lumensFromFile} lm above are still those of ${iesFileName}, which is no longer used.` : '';
        iesData = null;
        iesFileName = null;
        iesProblem = `This file can't be read: ${err.message}.${stays}`;
        sayIes();
      }
      renderLayoutStats();
    };
    reader.readAsText(file);
  }

  // -------------------------------------------------------------------
  // Fixture position rows
  // -------------------------------------------------------------------

  function addFixtureRow(x = '', y = '') {
    const list = document.getElementById('fixture-positions-list');
    const row  = document.createElement('div');
    row.className = 'fixture-pos-row field-row-inline';
    const idx = list.children.length + 1;
    row.innerHTML = `
      <label>Fixture ${idx} X (ft)
        <input type="number" class="fix-x" data-base-unit="ft" value="${escapeHtml(String(x))}" min="0" step="any" aria-label="Fixture ${idx} X position">
      </label>
      <label>Fixture ${idx} Y (ft)
        <input type="number" class="fix-y" data-base-unit="ft" value="${escapeHtml(String(y))}" min="0" step="any" aria-label="Fixture ${idx} Y position">
      </label>
      <button type="button" class="btn remove-fix-btn" aria-label="Remove fixture ${idx}">✕</button>`;
    row.querySelector('.remove-fix-btn').addEventListener('click', () => {
      row.remove();
      renumberFixtureRows();
      renderLayoutStats();
    });
    list.appendChild(row);
    renumberFixtureRows();
    renderLayoutStats();
  }

  function renumberFixtureRows() {
    const rows = document.querySelectorAll('.fixture-pos-row');
    rows.forEach((row, idx) => {
      const num = idx + 1;
      const labels = row.querySelectorAll('label');
      const xInput = row.querySelector('.fix-x');
      const yInput = row.querySelector('.fix-y');
      const removeBtn = row.querySelector('.remove-fix-btn');
      if (labels[0]) labels[0].firstChild.textContent = `Fixture ${num} X (ft)`;
      if (labels[1]) labels[1].firstChild.textContent = `Fixture ${num} Y (ft)`;
      if (xInput) xInput.setAttribute('aria-label', `Fixture ${num} X position`);
      if (yInput) yInput.setAttribute('aria-label', `Fixture ${num} Y position`);
      if (removeBtn) removeBtn.setAttribute('aria-label', `Remove fixture ${num}`);
    });
  }

  function readFixturePositions() {
    const rows = document.querySelectorAll('.fixture-pos-row');
    const positions = [];
    for (const row of rows) {
      const x = parseFloat(row.querySelector('.fix-x').value);
      const y = parseFloat(row.querySelector('.fix-y').value);
      if (isFinite(x) && isFinite(y)) positions.push({ x, y });
    }
    return positions;
  }

  function restoreFixturePositions(positions) {
    const list = document.getElementById('fixture-positions-list');
    list.innerHTML = '';
    for (const pos of positions) addFixtureRow(pos.x, pos.y);
  }

  // -------------------------------------------------------------------
  // Calculate
  // -------------------------------------------------------------------

  function calculate() {
    clearFieldMessages();
    // The study has its own usual values for these. A blank field must not take one unseen.
    const blank = [['workplane-height', 'Enter the height, 0 for the floor.'], ['llf', 'Enter a light loss factor above 0 and up to 1.']]
      .map(([id, text]) => [document.getElementById(id), text]).filter(([field]) => !Number.isFinite(parseFloat(field.value)));
    if (blank.length) {
      renderResults({ valid: false, errors: blank });
      exportBtn.disabled = true;
      showFieldMessages(blank);
      return;
    }
    const inputs = readInputs();
    // The candelas are large, so the record of the run keeps them once.
    const runContext = captureStudyRunContext('lighting', { inputs, options: { ...inputs, photometry: null } });
    const result = runLightingStudy(inputs);
    const toStore = { ...result, _inputs: inputs, _iesData: iesData && { ...iesData, photometry: undefined }, _iesFileName: iesFileName };
    renderResults(toStore);
    if (!result.valid) {
      showFieldMessages(result.errors.map(text => [document.getElementById(FIELD_OF_ERROR.find(([words]) => words.test(text))?.[1] || 'room-length'), inUnits(text.replace(' (ft)', ''), 'ft')]));
    }
    exportBtn.disabled = !result.valid;
    saveShownStudy('lighting', toStore, runContext);
  }

  // -------------------------------------------------------------------
  // Input reading
  // -------------------------------------------------------------------

  function readInputs() {
    const positions = readFixturePositions();
    const planeZero = parseFloat(document.getElementById('plane-zero').value);
    return {
      label:               document.getElementById('room-label').value.trim() || 'Egress Area',
      roomLengthFt:        parseFloat(document.getElementById('room-length').value),
      roomWidthFt:         parseFloat(document.getElementById('room-width').value),
      ceilingHeightFt:     parseFloat(document.getElementById('ceiling-height').value),
      mountingHeightFt:    parseFloat(document.getElementById('mounting-height').value),
      workplaneHeightFt:   parseFloat(document.getElementById('workplane-height').value),
      numFixtures:         parseInt(document.getElementById('num-fixtures').value, 10),
      lumensPerFixture:    parseFloat(document.getElementById('lumens-per-fixture').value),
      llf:                 parseFloat(document.getElementById('llf').value),
      ceilingReflPct:      parseInt(document.getElementById('ceiling-refl').value, 10),
      wallReflPct:         parseInt(document.getElementById('wall-refl').value, 10),
      fixturePositions:    positions.length ? positions : null,
      photometry:          iesData ? iesData.photometry : null,
      planeZeroDeg:        Number.isFinite(planeZero) ? planeZero : null,
      iesLumens:           iesData ? iesData.totalLumens : null,
    };
  }

  function restoreInputs(inputs) {
    if (!inputs) return;
    const set = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.value = val; };
    set('room-label',          inputs.label);
    set('room-length',         inputs.roomLengthFt);
    set('room-width',          inputs.roomWidthFt);
    set('ceiling-height',      inputs.ceilingHeightFt);
    set('mounting-height',     inputs.mountingHeightFt);
    set('workplane-height',    inputs.workplaneHeightFt);
    set('num-fixtures',        inputs.numFixtures);
    set('lumens-per-fixture',  inputs.lumensPerFixture);
    set('llf',                 inputs.llf);
    set('ceiling-refl',        inputs.ceilingReflPct);
    set('wall-refl',           inputs.wallReflPct);
    set('plane-zero',          inputs.planeZeroDeg);
  }

  // -------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------

  /** What follows from the inputs before the run: area, spacing, and luminaires outside the room. */
  function renderLayoutStats() {
    sketch.refresh();
    const { roomLengthFt: length, roomWidthFt: width, numFixtures } = readInputs();
    if (!(length > 0 && width > 0)) { layoutStats.replaceChildren(); return; }
    const entered = readFixturePositions();
    const outside = entered.filter(spot => spot.x < 0 || spot.x > length || spot.y < 0 || spot.y > width).length;
    layoutStats.innerHTML = [
      ['Area', sayMeasure(length * width, 'ft2')],
      ['Luminaires', entered.length ? `${countOf(entered.length, 'positions')} entered` : spacingWords(length, width, numFixtures)],
      outside ? ['Look again', `${countOf(outside, 'luminaires')} outside the room`, 'lighting-layout-stat--fail'] : null,
      entered.length && entered.length !== numFixtures ? ['Look again', `${numFixtures} counted, ${entered.length} placed`, 'lighting-layout-stat--fail'] : null,
    ].filter(Boolean).map(([label, value, cls = '']) => `<span class="lighting-layout-stat ${cls}"><strong>${escapeHtml(label)}</strong> ${escapeHtml(value)}</span>`).join('');
  }

  function spacingWords(length, width, count) {
    const { positions } = placedLuminaires(length, width, count);
    const steps = key => [...new Set(positions.map(spot => spot[key]))].sort((a, b) => a - b);
    const [along, across] = [steps('x'), steps('y')];
    const gap = list => (list.length > 1 ? sayMeasure(list[1] - list[0], 'ft') : '');
    return [gap(along) && `every ${gap(along)}`, gap(across) && `rows ${gap(across)} apart`].filter(Boolean).join(', ') || 'one in the middle';
  }

  /** What the next steps of the answer do on this page. */
  function goTo(action) {
    const field = document.getElementById({ ies: 'ies-file', direction: 'plane-zero' }[action] || 'num-fixtures');
    field.scrollIntoView({ block: 'center' });
    field.focus({ preventScroll: true });
  }

  /** Whether it matters for this result which way the luminaires are turned. */
  function turned(result) {
    return Boolean(result.pointGrid && result._inputs?.photometry && lightDependsOnDirection(result._inputs.photometry));
  }

  /** The map and the line of the light. They are drawn again when the unit changes. */
  function drawLight(result) {
    const grid = result.pointGrid || result.pointEstimate;
    const mapHost = document.getElementById('light-map');
    mapSize?.stop();
    if (!grid || !mapHost) return;
    const inputs = result._inputs;
    const room = {
      length: inputs.roomLengthFt, width: inputs.roomWidthFt,
      positions: placedLuminaires(inputs.roomLengthFt, inputs.roomWidthFt, inputs.numFixtures, inputs.fixturePositions || []).positions,
      planeZeroDeg: turned(result) ? inputs.planeZeroDeg || 0 : null,
    };
    const say = { light: value => sayMeasure(value, 'fc'), distance: value => sayMeasure(value, 'ft') };
    mapSize = drawAtWidth(mapHost, width => { mapHost.innerHTML = toMarkup(lightMapNode(grid, room, { width, say })); }, { min: 280, max: 760 });
    mountChart(document.getElementById('light-path'), lightAlongPath(grid, room, {
      feet: value => measure(value, 'ft').value, light: value => measure(value, 'fc').value, distanceUnit: unitLabel('ft'), lightUnit: unitLabel('fc'),
    }));
  }

  function renderResults(result) {
    const el = document.getElementById('results');
    lastResult = result.valid ? result : null;
    el.hidden = false;
    if (!result.valid) {
      el.innerHTML = '<div id="lighting-answer"></div>';
      renderAnswer(document.getElementById('lighting-answer'), nothingChecked(`Not worked out. ${countOf(result.errors?.length || 1, 'inputs')} above ${result.errors?.length > 1 ? 'need' : 'needs'} another look.`));
      return;
    }
    const lm = sanitizeLumenMethod(result.lumenMethod);
    const eg = sanitizeEgressCheck(result);
    const grid = result.pointGrid || result.pointEstimate;
    const pg = grid ? sanitizePointGrid(grid) : null;
    const estimate = !result.pointGrid;
    // Two decimals, rounded down, so that a value just under a limit never reads as the limit.
    const fc = value => (Number.isFinite(value) ? `${Math.floor(value * 100 + 1e-6) / 100} fc` : '—');
    const row = (name, value, status = '') => `<tr><th scope="row">${name}</th><td>${value}</td><td>${status}</td></tr>`;
    const badge = ok => statusBadgeHtml(ok ? 'pass' : 'fail', ok ? 'Pass' : 'Fail');
    // Points that are bright enough, but for one side of the luminaire or for a direction nobody entered, are no pass.
    const pointBadge = ok => (ok && holdsPoints(result) ? statusBadgeHtml('na', 'Not checked') : badge(ok));

    el.innerHTML = `
      <p class="field-hint">${escapeHtml(result._inputs?.label || 'Egress Area')}</p>
      <div id="lighting-answer"></div>
      ${pg ? `<section class="field-group" aria-labelledby="light-map-title">
        <h2 id="light-map-title">Where the light falls${estimate ? ', by estimate' : ''}</h2>
        <p class="field-hint">Dots are luminaires. The ring marks the darkest spot. ${estimate ? 'The estimate takes an evenly diffuse luminaire and no reflections.' : 'Worked out from the IES file, without reflections.'}${turned(result) ? ' The tick on each luminaire points along its 0° plane.' : ''}</p>
        <div id="light-map" data-units-skip></div>
        <div id="light-path" data-units-skip></div>
        <table class="results-table" aria-label="Grid summary"><tbody>
          ${row('Average of the points', fc(pg.avgFc))}
          ${row('Brightest point', fc(pg.maxFc))}
          ${row('Darkest point', fc(pg.minFc))}
          ${row('Darkest over average', pg.avgFc > 0 ? (pg.minFc / pg.avgFc).toFixed(2) : '—')}
          ${row('Points', `${pg.rows} × ${pg.cols}`)}
        </tbody></table>
      </section>` : ''}
      <section class="field-group" aria-labelledby="light-egress-title">
        <h2 id="light-egress-title">NFPA 101 §7.9.2.1, light on the way out</h2>
        <table class="results-table" aria-label="Egress compliance summary"><tbody>
          ${row('Overall result', '', statusBadgeHtml(...EGRESS_WORDS[eg.status]))}
          ${row(`Average, at least ${eg.avgThresholdFc} fc`, `<strong>${fc(eg.avgFc)}</strong>`, pointBadge(eg.avgFc >= 1))}
          ${eg.minFc !== null ? row(`Darkest point, at least ${eg.minThresholdFc} fc`, `<strong>${fc(eg.minFc)}</strong>`, pointBadge(eg.minFc >= 0.1)) : row('Darkest point, at least 0.1 fc', 'Needs the IES file of the luminaire', statusBadgeHtml('na', 'Not checked'))}
        </tbody></table>
        ${eg.violations.length ? `<div class="warning-panel warning-panel--error"><strong>Not met:</strong><ul>${eg.violations.map(v => `<li>${escapeHtml(v)}</li>`).join('')}</ul></div>` : ''}
      </section>
      <section class="field-group" aria-labelledby="light-average-title">
        <h2 id="light-average-title">How the average is worked out</h2>
        <p class="field-hint">Lumen method of the IES handbook: luminaires × lumens × CU × LLF, divided by the area.${pg ? ' It counts the light that walls and ceiling throw back. The average of the points above does not, so the two differ.' : ''}</p>
        <table class="results-table" aria-label="Lumen method summary"><tbody>
          ${row('Average light', `<strong>${fc(lm.avgFc)}</strong>`, badge(lm.avgFc >= 1))}
          ${row('Room area', `${lm.roomAreaSqFt} ft²`)}
          ${row('Room cavity ratio (RCR)', lm.rcr)}
          ${row('Luminaire above the workplane', `${lm.cavityHeightFt} ft`)}
          ${row('Coefficient of utilization (CU)', lm.cu)}
          ${row('Light loss factor (LLF)', lm.llf)}
          ${row('Ceiling and wall reflectance', `${lm.ceilingReflPct}% and ${lm.wallReflPct}%`)}
        </tbody></table>
      </section>
      ${result.warnings?.length ? `<section class="field-group" aria-label="Lighting warnings"><div class="warning-panel"><strong>Please note</strong><ul>${result.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul></div></section>` : ''}`;
    renderAnswer(document.getElementById('lighting-answer'), describeStudyAnswer('lighting', result), { onAction: goTo });
    drawLight(result);
  }

  function sanitizeLumenMethod(value) {
    const lm = value && typeof value === 'object' ? value : {};
    return Object.fromEntries(['avgFc', 'roomAreaSqFt', 'rcr', 'cavityHeightFt', 'cu', 'llf', 'ceilingReflPct', 'wallReflPct'].map(key => [key, finiteDisplay(lm[key])]));
  }

  /** True for a point grid that can't be a pass yet. */
  function holdsPoints(result) {
    return Boolean(result.pointGrid) && egressStatus(result) === 'incomplete';
  }

  function sanitizeEgressCheck(result) {
    const value = result?.egressCheck;
    const eg = value && typeof value === 'object' ? value : {};
    return {
      status: egressStatus(result),
      avgFc: finiteNumber(eg.avgFc, 0),
      avgThresholdFc: finiteDisplay(eg.avgThresholdFc),
      minFc: eg.minFc === null ? null : finiteNumber(eg.minFc, null),
      minThresholdFc: finiteDisplay(eg.minThresholdFc),
      violations: Array.isArray(eg.violations) ? eg.violations.map(v => String(v)) : [],
    };
  }

  function sanitizePointGrid(value) {
    const count = number => Math.max(1, Math.floor(finiteNumber(number, 1)));
    return { avgFc: finiteNumber(value.avgFc, 0), maxFc: finiteNumber(value.maxFc, 0), minFc: finiteNumber(value.minFc, 0), rows: count(value.rows), cols: count(value.cols) };
  }

  function finiteNumber(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
  }

  function finiteDisplay(value) {
    const num = finiteNumber(value, null);
    return num === null ? '—' : num;
  }

  // -------------------------------------------------------------------
  // CSV export
  // -------------------------------------------------------------------

  function exportCsv() {
    const saved = lastResult;
    if (!saved?.valid) return;

    const lm = saved.lumenMethod;
    const eg = sanitizeEgressCheck(saved);
    const said = ok => (!ok ? 'FAIL' : holdsPoints(saved) ? 'Not checked' : 'Pass');
    const pg = saved.pointGrid;
    const inp = saved._inputs || {};

    const rows = [
      ['Section', 'Parameter', 'Value', 'Unit', 'Status'],
      // Lumen method
      ['Lumen Method', 'Room / area',            escapeHtml(inp.label || ''), '',     ''],
      ['Lumen Method', 'Room length',             inp.roomLengthFt,            'ft',   ''],
      ['Lumen Method', 'Room width',              inp.roomWidthFt,             'ft',   ''],
      ['Lumen Method', 'Room area',               lm.roomAreaSqFt,             'ft²',  ''],
      ['Layout Preview', 'Ceiling height',         inp.ceilingHeightFt,         'ft',   ''],
      ['Lumen Method', 'Mounting height',         inp.mountingHeightFt,        'ft',   ''],
      ['Lumen Method', 'Workplane height',        inp.workplaneHeightFt,       'ft',   ''],
      ['Lumen Method', 'Cavity height',           lm.cavityHeightFt,           'ft',   ''],
      ['Lumen Method', 'Room Cavity Ratio (RCR)', lm.rcr,                      '',     ''],
      ['Lumen Method', 'Ceiling reflectance',     lm.ceilingReflPct,           '%',    ''],
      ['Lumen Method', 'Wall reflectance',        lm.wallReflPct,              '%',    ''],
      ['Lumen Method', 'Number of luminaires',    inp.numFixtures,             '',     ''],
      ['Lumen Method', 'Lumens per luminaire',    inp.lumensPerFixture,        'lm',   ''],
      ['Lumen Method', 'CU',                      lm.cu,                       '',     ''],
      ['Lumen Method', 'LLF',                     lm.llf,                      '',     ''],
      ['Lumen Method', 'Average illuminance',     lm.avgFc,                    'fc',   lm.avgFc >= 1.0 ? 'Pass' : 'FAIL'],
      // Egress compliance
      ['Egress (NFPA 101 §7.9.2.1)', 'Overall result', '', '', eg.status === 'fail' ? 'FAIL' : EGRESS_WORDS[eg.status][1]],
      ['Egress (NFPA 101 §7.9.2.1)', 'Average illuminance', eg.avgFc, 'fc', said(eg.avgFc >= 1.0)],
    ];

    if (eg.minFc !== null) {
      rows.push(['Egress (NFPA 101 §7.9.2.1)', 'Minimum illuminance', eg.minFc, 'fc', said(eg.minFc >= 0.1)]);
    }

    if (pg) {
      rows.push(['Point Grid', 'IES file', usesOneSideOnly(saved) ? `${saved._iesFileName || ''}, one side of the luminaire only` : saved._iesFileName || '', '', '']);
      if (turned(saved)) rows.push(['Point Grid', 'Direction of the 0° plane from the length', inp.planeZeroDeg ?? 'Not entered, taken as 0', 'degrees', '']);
      rows.push(['Point Grid', 'Average illuminance', pg.avgFc, 'fc', '']);
      rows.push(['Point Grid', 'Maximum illuminance', pg.maxFc, 'fc', '']);
      rows.push(['Point Grid', 'Minimum illuminance', pg.minFc, 'fc', '']);
      rows.push(['Point Grid', 'Grid rows × cols', `${pg.rows} × ${pg.cols}`, '', '']);
    }

    if (saved.pointEstimate) {
      rows.push(['Estimate (diffuse luminaire)', 'Brightest point', saved.pointEstimate.maxFc, 'fc', 'Estimate']);
      rows.push(['Estimate (diffuse luminaire)', 'Darkest point', saved.pointEstimate.minFc, 'fc', 'Estimate']);
    }

    studyLifecycleMetadataRows(saved, { assessment: getStudyAssessments().lighting }).forEach(([key, value]) => rows.push(['Lifecycle', key, value, '', '']));

    const csv = rows.map(r =>
      r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','),
    ).join('\n');

    const blob  = new Blob([csv], { type: 'text/csv' });
    const url   = URL.createObjectURL(blob);
    const a_el  = Object.assign(document.createElement('a'), {
      href: url, download: 'egress-lighting.csv',
    });
    a_el.click();
    URL.revokeObjectURL(url);
  }
});
