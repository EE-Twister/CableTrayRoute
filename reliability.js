import { endLoads, runReliability } from './analysis/reliability.js';
import {
  getItem,
  getLoads,
  getOneLine,
  getStudies,
  getStudyAssessments,
  hasNamedProjectContext,
  setItem,
  captureStudyRunContext,
} from './dataStore.mjs';
import {
  createStudyRunMetadata,
  fingerprintStudySource,
  isStudyResultStale,
  staleResultWords,
} from './analysis/studyResultReadiness.mjs';
import { downloadCSV } from './reports/reporting.mjs';
import { studyLifecycleMetadataRows } from './analysis/studyExportMetadata.mjs';
import { countOf, outdatedAnswer } from './analysis/answerModel.mjs';
import { describeStudyAnswer } from './analysis/studyAnswers.mjs';
import './analysis/answers/power.mjs';
import { outageCauses } from './analysis/answers/reliabilityAnswer.mjs';
import { projectValue, typedValue } from './analysis/valueRecord.mjs';
import { renderAnswer } from './src/components/answerStrip.mjs';
import { clearFieldMessages, showFieldMessage } from './src/components/fieldMessage.js';
import { drawAtWidth, toMarkup } from './src/components/svgKit.mjs';
import { removeValueSource, showValueSource } from './src/components/valueSourceTag.js';
import { escapeHtml as esc } from './src/htmlSafety.mjs';
import { causeBars, chainNetwork, drawChain, hoursText, loadBars } from './src/network-studies/reliabilityView.mjs';
import { describeWhereSaved, saveShownStudy } from './src/saveShownStudy.mjs';

const INPUT_KEY = 'reliabilityInputs';
const VISUAL_TYPES = new Set(['dimension', 'annotation']);
const CONNECTOR_KEYWORDS = ['link', 'cable', 'feeder', 'conductor', 'tap', 'splice'];
const TYPED_NOTE = 'This answer is for the supply you typed. It isn’t saved in a project. To keep it, draw the equipment on the One-Line.';
/** The parts of a value typed here, by the class of its box, and where the One-Line keeps the same one. */
const PARTS = {
  'ov-mtbf': { key: 'mtbf', read: component => valueOn(component, 'mtbf') },
  'ov-mttr': { key: 'mttr', read: component => valueOn(component, 'mttr') },
  'ov-source': { key: 'source', read: component => valueOn(component, 'reliabilitySource') ?? valueOn(component, 'reliability_source') },
  'ov-source-date': { key: 'sourceDate', read: component => valueOn(component, 'reliabilitySourceDate') ?? valueOn(component, 'reliability_source_date') },
};

const partOf = input => Object.keys(PARTS).find(name => input.classList?.contains(name));
const valueOn = (component, key) => component?.[key] ?? component?.props?.[key];
const nameOn = component => String(component?.tag || component?.name || component?.label || component?.id || '');
const typeText = type => { const text = String(type || 'equipment').replace(/_/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };
const numberFrom = (text, usable) => { const value = Number(text); return String(text ?? '').trim() !== '' && Number.isFinite(value) && usable(value) ? value : undefined; };
const mtbfFrom = text => numberFrom(text, value => value > 0);
const mttrFrom = text => numberFrom(text, value => value >= 0);

function normalizeInputs(value) {
  return {
    overrides: value?.overrides && typeof value.overrides === 'object' ? value.overrides : {},
    defaultSource: String(value?.defaultSource || ''),
    defaultSourceDate: String(value?.defaultSourceDate || ''),
    notes: String(value?.notes || ''),
  };
}

function getDiagramComponents() {
  const oneLine = getOneLine();
  const sheets = Array.isArray(oneLine?.sheets) ? oneLine.sheets : (Array.isArray(oneLine) ? oneLine : []);
  return sheets.flatMap(sheet => sheet?.components || []);
}

function formatNumber(value, digits = 2) {
  if (value === null || value === undefined || value === '') return '—';
  return Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : '—';
}
const formatPercent = (value, digits = 4) => (value === null || value === undefined || value === '' ? '—' : `${formatNumber(Number(value) * 100, digits)}%`);

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const field = id => document.getElementById(id);
  const form = field('reliability-form');
  const exportBtn = field('reliability-export-btn');
  const resultsDiv = field('results');
  const overrideArea = field('component-override-area');
  const readinessDiv = field('reliability-readiness');
  const sourceInput = field('reliability-source');
  const sourceDateInput = field('reliability-source-date');
  const notesInput = field('reliability-notes');
  const isTyped = () => field('reliability-from-typed').checked;

  const saved = getStudies().reliability;
  const storedInputs = getItem(INPUT_KEY, null);
  let inputState = normalizeInputs(storedInputs || saved?.inputs || {});
  let components = getDiagramComponents();
  let lastResult = null;
  let lastResultStale = false;

  if (!storedInputs && saved?.inputs) setItem(INPUT_KEY, inputState);
  sourceInput.value = inputState.defaultSource;
  sourceDateInput.value = inputState.defaultSourceDate;
  notesInput.value = inputState.notes;

  /** The tag of a component, for a result that was saved with ids alone. */
  const nameOf = id => nameOn(components.find(component => component.id === id)) || id;

  function persistInputs() {
    inputState = {
      ...inputState,
      defaultSource: sourceInput.value.trim(),
      defaultSourceDate: sourceDateInput.value,
      notes: notesInput.value.trim(),
    };
    if (!isTyped()) setItem(INPUT_KEY, inputState);
  }

  const currentSourceFingerprint = () => fingerprintStudySource({ oneLine: getOneLine(), loads: getLoads(), inputs: inputState });

  function setReadiness(kind, title, message, detail = '') {
    readinessDiv.innerHTML = title ? `
      <div class="result-card result-${kind}">
        <strong>${esc(title)}</strong>
        <p>${esc(message)}</p>
        ${detail ? `<p class="field-hint">${esc(detail)}</p>` : ''}
      </div>` : '';
  }

  // ---------------------------------------------------------------------------
  // The equipment of the One-Line
  // ---------------------------------------------------------------------------

  /** What this page asks failure data for. A load at the end of a line needs none, unless it already has some. */
  function eligibleComponents() {
    const loads = endLoads(components);
    return components.filter(component => {
      if (!component || VISUAL_TYPES.has(component.type)) return false;
      const type = `${component.type || ''}`.toLowerCase();
      if (CONNECTOR_KEYWORDS.some(keyword => type.includes(keyword))) return false;
      return !loads.has(component.id) || (mtbfFrom(current(component, 'mtbf')) !== undefined && mttrFrom(current(component, 'mttr')) !== undefined);
    });
  }
  const current = (component, key) => inputState.overrides[component.id]?.[key] ?? Object.values(PARTS).find(part => part.key === key).read(component) ?? '';

  /** Typed here, or from the drawing. An empty box says nothing, because its message comes with the run. */
  function tagField(input) {
    const component = components.find(item => item.id === input.dataset.id);
    const { key, read } = PARTS[partOf(input)];
    const typed = inputState.overrides[component.id]?.[key];
    const drawn = read(component);
    if (input.value === '') removeValueSource(input);
    else if (typed !== undefined && typed !== '') showValueSource(input, typedValue(input.value, 'h'));
    else showValueSource(input, projectValue(drawn, 'h', 'One-Line', nameOn(component)));
  }

  function buildOverrideTable() {
    const eligible = eligibleComponents();
    const left = components.length - eligible.length;
    if (!eligible.length) {
      overrideArea.innerHTML = `<div class="result-card result-warn"><strong>There is no equipment on the One-Line yet.</strong><p><a href="oneline.html">Open the One-Line</a> to draw it, or choose “A supply typed here” above.</p></div>`;
      field('fill-by-type').hidden = true;
      return;
    }
    const box = (component, name, type, label, more = '') => {
      const { key } = PARTS[name];
      return `<td><input type="${type}" class="${name}" data-id="${esc(component.id)}" ${more} value="${esc(current(component, key))}" aria-label="${label} of ${esc(nameOn(component))}"></td>`;
    };
    overrideArea.innerHTML = `
      <div class="table-scroll">
        <table class="study-table" aria-label="Component reliability inputs">
          <thead><tr><th scope="col">Item</th><th scope="col">Type</th><th scope="col">Time between failures (h)</th><th scope="col">Time to repair (h)</th><th scope="col">Source</th><th scope="col">Date of the source</th></tr></thead>
          <tbody>${eligible.map(component => `<tr>
            <th scope="row">${esc(nameOn(component))}</th><td>${esc(typeText(component.type))}</td>
            ${box(component, 'ov-mtbf', 'number', 'Time between failures', 'min="1" step="any"')}${box(component, 'ov-mttr', 'number', 'Time to repair', 'min="0" step="any"')}
            ${box(component, 'ov-source', 'text', 'Source')}${box(component, 'ov-source-date', 'date', 'Date of the source')}</tr>`).join('')}</tbody>
        </table>
      </div>${left ? '<p class="field-hint">Cables, notes and loads at the end of a line are not listed. They need no failure data here.</p>' : ''}`;
    overrideArea.querySelectorAll('.ov-mtbf, .ov-mttr').forEach(tagField);
    drawFillByType(eligible);
  }

  overrideArea.addEventListener('change', event => {
    const input = event.target;
    const name = partOf(input);
    if (!name) return;
    const { key } = PARTS[name];
    const value = key === 'mtbf' ? mtbfFrom(input.value) : key === 'mttr' ? mttrFrom(input.value) : input.value.trim();
    inputState.overrides[input.dataset.id] = { ...(inputState.overrides[input.dataset.id] || {}), [key]: value };
    persistInputs();
    if (key === 'mtbf' || key === 'mttr') tagField(input);
  });

  /** One pair of numbers for each type, so that twenty breakers are typed once. */
  function drawFillByType(eligible) {
    const types = new Map();
    eligible.forEach(component => {
      const type = String(component.type || 'equipment');
      const empty = mtbfFrom(current(component, 'mtbf')) === undefined || mttrFrom(current(component, 'mttr')) === undefined;
      types.set(type, (types.get(type) || 0) + (empty ? 1 : 0));
    });
    const open = [...types].filter(([, empty]) => empty > 0);
    field('fill-by-type').hidden = open.length === 0;
    field('fill-by-type-rows').innerHTML = `<div class="table-scroll"><table class="study-table"><thead><tr><th scope="col">Type</th><th scope="col">Without data</th><th scope="col">Time between failures (h)</th><th scope="col">Time to repair (h)</th></tr></thead>
      <tbody>${open.map(([type, empty]) => `<tr data-fill-type="${esc(type)}"><th scope="row">${esc(typeText(type))}</th><td>${countOf(empty, 'items')}</td>
        <td><input type="number" class="fill-mtbf" min="1" step="any" aria-label="Time between failures of each ${esc(typeText(type))}"></td>
        <td><input type="number" class="fill-mttr" min="0" step="any" aria-label="Time to repair of each ${esc(typeText(type))}"></td></tr>`).join('')}</tbody></table></div>`;
  }

  field('fill-by-type-btn').addEventListener('click', () => {
    const rows = [...document.querySelectorAll('[data-fill-type]')];
    const typedFor = new Map(rows.map(row => [row.dataset.fillType, { mtbf: mtbfFrom(row.querySelector('.fill-mtbf').value), mttr: mttrFrom(row.querySelector('.fill-mttr').value) }]));
    eligibleComponents().forEach(component => {
      const values = typedFor.get(String(component.type || 'equipment'));
      if (!values) return;
      const next = { ...(inputState.overrides[component.id] || {}) };
      if (mtbfFrom(current(component, 'mtbf')) === undefined && values.mtbf !== undefined) next.mtbf = values.mtbf;
      if (mttrFrom(current(component, 'mttr')) === undefined && values.mttr !== undefined) next.mttr = values.mttr;
      inputState.overrides[component.id] = next;
    });
    persistInputs();
    buildOverrideTable();
  });

  function applyInputsToComponents() {
    return components.map(component => ({
      ...component,
      mtbf: inputState.overrides[component.id]?.mtbf ?? valueOn(component, 'mtbf'),
      mttr: inputState.overrides[component.id]?.mttr ?? valueOn(component, 'mttr'),
      reliabilitySource: inputState.overrides[component.id]?.source || PARTS['ov-source'].read(component) || inputState.defaultSource,
      reliabilitySourceDate: inputState.overrides[component.id]?.sourceDate || PARTS['ov-source-date'].read(component) || inputState.defaultSourceDate,
    }));
  }

  field('apply-source-btn').addEventListener('click', () => {
    persistInputs();
    eligibleComponents().forEach(component => {
      const override = { ...(inputState.overrides[component.id] || {}) };
      if (!override.source && !PARTS['ov-source'].read(component)) override.source = inputState.defaultSource;
      if (!override.sourceDate && !PARTS['ov-source-date'].read(component)) override.sourceDate = inputState.defaultSourceDate;
      inputState.overrides[component.id] = override;
    });
    persistInputs();
    buildOverrideTable();
  });
  [sourceInput, sourceDateInput, notesInput].forEach(input => input.addEventListener('change', persistInputs));

  // ---------------------------------------------------------------------------
  // A supply typed on the page
  // ---------------------------------------------------------------------------
  let chain = [
    { name: 'Utility', beside: false, mtbf: '', mttr: '' }, { name: 'Transformer', beside: false, mtbf: '', mttr: '' },
    { name: 'Main breaker', beside: false, mtbf: '', mttr: '' }, { name: 'Switchboard', beside: false, mtbf: '', mttr: '' },
  ];
  let picture = null;
  let typedShown = false;
  const chainRows = () => [...document.querySelectorAll('#chain-rows tr')];
  const typedLoad = () => ({ name: field('typed-load-name').value.trim() || 'The load', kw: numberFrom(field('typed-load-kw').value, value => value >= 0) ?? 0 });

  function readChain() {
    chain = chainRows().map((row, index) => ({
      name: row.querySelector('.item-name').value.trim(), beside: index > 0 && row.querySelector('.item-beside').value === 'beside',
      mtbf: row.querySelector('.item-mtbf').value, mttr: row.querySelector('.item-mttr').value,
    }));
    return chain;
  }

  function drawPicture() {
    if (picture) { picture.redraw(); return; }
    const host = field('chain-picture');
    picture = drawAtWidth(host, width => { host.innerHTML = toMarkup(drawChain(chain, typedLoad(), { width })); }, { max: 520, usual: 420 });
  }

  function drawChainRows() {
    field('chain-rows').innerHTML = chain.map((row, index) => `<tr>
      <td><input type="text" class="item-name" value="${esc(row.name)}" maxlength="60" aria-label="Name of item ${index + 1}"></td>
      <td>${index ? `<select class="item-beside" aria-label="How item ${index + 1} connects"><option value="line"${row.beside ? '' : ' selected'}>In line, after the one above</option><option value="beside"${row.beside ? ' selected' : ''}>Beside the one above, as its backup</option></select>` : 'The supply'}</td>
      <td><input type="number" class="item-mtbf" min="0" step="any" value="${esc(row.mtbf)}" aria-label="Time between failures of item ${index + 1}, in hours"></td>
      <td><input type="number" class="item-mttr" min="0" step="any" value="${esc(row.mttr)}" aria-label="Time to repair item ${index + 1}, in hours"></td>
      <td>${chain.length > 1 ? `<button type="button" class="btn btn-sm remove-row-btn" data-remove-item="${index}" aria-label="Remove item ${index + 1}">Remove</button>` : ''}</td></tr>`).join('');
    drawPicture();
  }

  field('reliability-typed').addEventListener('input', () => { readChain(); drawPicture(); followTyping(); });
  field('reliability-typed').addEventListener('click', event => {
    const remove = event.target.closest?.('[data-remove-item]');
    if (!remove && !event.target.closest?.('#add-item-btn')) return;
    readChain();
    if (remove) chain.splice(Number(remove.dataset.removeItem), 1); else chain.push({ name: '', beside: false, mtbf: '', mttr: '' });
    if (chain.length) chain[0].beside = false;
    drawChainRows();
    followTyping();
    if (remove) field('add-item-btn').focus(); else chainRows().at(-1).querySelector('.item-name').focus();
  });

  // ---------------------------------------------------------------------------
  // The run
  // ---------------------------------------------------------------------------

  /** Writes beside each box what is missing. @returns {number} how many */
  function markMissing(rows) {
    let missing = 0;
    rows.forEach(([mtbf, mttr]) => {
      if (mtbf && mtbfFrom(mtbf.value) === undefined) { showFieldMessage(mtbf, 'Enter hours above 0.'); missing += 1; }
      if (mttr && mttrFrom(mttr.value) === undefined) { showFieldMessage(mttr, 'Enter hours, 0 or more.'); missing += 1; }
    });
    return missing;
  }

  function block(title, message) {
    lastResult = null;
    resultsDiv.innerHTML = '';
    setReadiness('warn', title, message, saved ? 'The last saved result was kept. Reload the page to see it.' : '');
    exportBtn.disabled = true;
    form.querySelector('[aria-invalid="true"]')?.focus();
  }

  function runTyped() {
    readChain();
    const missing = markMissing(chainRows().map(row => [row.querySelector('.item-mtbf'), row.querySelector('.item-mttr')]));
    if (!chain.length || missing) { block('Not run yet', chain.length ? `${countOf(missing, 'numbers')} ${missing === 1 ? 'is' : 'are'} missing. See the marked boxes.` : 'Add at least one item.'); return; }
    showTyped();
  }

  function showTyped() {
    const network = chainNetwork(chain.map((row, index) => ({ ...row, name: row.name || `Item ${index + 1}` })), typedLoad());
    const result = runReliability(network.components, { loads: network.loads, inputSource: 'typed', inputDate: 'typed' });
    showResult(result, { typed: true });
    typedShown = true;
  }

  /** A typed answer follows what is typed, and goes away while a number is missing. */
  function followTyping() {
    if (!typedShown) return;
    if (chain.every(row => mtbfFrom(row.mtbf) !== undefined && mttrFrom(row.mttr) !== undefined)) { showTyped(); return; }
    resultsDiv.innerHTML = '';
  }

  function runProject() {
    persistInputs();
    components = getDiagramComponents();
    buildOverrideTable();
    if (!eligibleComponents().length) { block('No equipment on the One-Line', 'Draw it on the One-Line, or choose “A supply typed here”.'); return; }
    const missing = markMissing([...overrideArea.querySelectorAll('tbody tr')].map(row => [row.querySelector('.ov-mtbf'), row.querySelector('.ov-mttr')]));
    const result = runReliability(applyInputsToComponents(), {
      loads: getLoads(),
      inputSource: inputState.defaultSource,
      inputDate: inputState.defaultSourceDate,
      notes: inputState.notes,
    });
    if (missing || !result.ready) {
      block('Not run yet', `${result.analyzedCount} of ${result.eligibleCount} items have both times. Enter the marked ones, or fill them by type. A missing item can’t be taken as one that never fails.`);
      if (!field('fill-by-type').hidden) field('fill-by-type').open = true;
      return;
    }
    const governed = result.sourceCoveragePct === 100;
    const coverage = {
      valid: governed,
      status: governed ? 'valid' : 'source-incomplete',
      convergedCount: result.analyzedCount,
      totalCount: result.eligibleCount,
      coveragePct: result.coveragePct,
      message: `${result.analyzedCount} of ${result.eligibleCount} components evaluated; ${result.sourceCoveragePct.toFixed(0)}% source coverage.`,
    };
    const completedResult = {
      ...result,
      inputs: inputState,
      generatedAt: new Date().toISOString(),
      runMetadata: createStudyRunMetadata(
        'reliability',
        {
          ready: governed,
          sourceFingerprint: currentSourceFingerprint(),
          counts: { components: result.eligibleCount, servicePoints: result.servicePoints.length, loads: getLoads().length },
        },
        coverage,
        { source: 'One-Line + Load List + governed MTBF/MTTR inputs', method: result.method },
      ),
    };
    const context = governed ? captureStudyRunContext('reliability', { inputs: completedResult.inputs, options: {} }) : null;
    showResult(completedResult);
    if (governed) {
      const stored = saveShownStudy('reliability', completedResult, context);
      setReadiness('ok', 'Complete', `${countOf(result.analyzedCount, 'items')} and ${countOf(result.servicePoints.length, 'loads')}, each item with a source and a date.`, stored ? describeWhereSaved() : '');
    } else {
      setReadiness('warn', 'Screening only, not saved', `${result.governedCount} of ${result.analyzedCount} items have a source and a date for their failure data.`, 'Give the rest one under “Where the failure data is from”, and run it again to save the result.');
      field('reliability-basis').open = true;
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    clearFieldMessages(form);
    if (isTyped()) runTyped(); else runProject();
  });

  const resultUsable = () => lastResult?.runMetadata?.valid === true && !lastResultStale;

  // ---------------------------------------------------------------------------
  // The result
  // ---------------------------------------------------------------------------

  /** @param {any} result a new one, or a saved one of any age @param {{ typed?: boolean, stale?: { headline: string, why: string } | null }} [how] */
  function showResult(result, { typed = false, stale = null } = {}) {
    lastResult = result;
    lastResultStale = Boolean(stale);
    let answer = describeStudyAnswer('reliability', result, { nameOf });
    if (stale) answer = outdatedAnswer(answer, { savedAt: result.generatedAt || '', reason: stale.why });
    const causes = causeBars(result, nameOf);
    const loads = loadBars(result);
    const impacts = [...(result.n1Impacts || []), ...(result.n2Impacts || [])];
    const all = outageCauses(result, nameOf);
    resultsDiv.innerHTML = `<h2>Results</h2><div id="reliability-answer"></div>
      ${typed ? `<p class="field-hint">${TYPED_NOTE}</p>` : ''}
      ${result.warnings?.length ? `<div class="result-card result-warn"><strong>Notes from the run</strong><ul>${result.warnings.map(warning => `<li>${esc(warning)}</li>`).join('')}</ul></div>` : ''}
      ${causes ? `<h3>Which failure costs the most hours</h3><p class="field-hint">Each bar is the part of the average outage that this failure causes in a year. Two names mean that both have to be out at once.</p>${causes}` : ''}
      ${loads ? `<h3>Which load is without power the longest</h3>${loads}` : ''}
      <details class="study-more"><summary>All numbers</summary>
        <h3>Loads</h3>
        <div class="table-scroll"><table class="data-table" aria-label="Reliability service points">
          <thead><tr><th scope="col">Load</th><th scope="col">Fed at</th><th scope="col">kW</th><th scope="col">Priority</th><th scope="col">Availability</th><th scope="col">Hours out a year</th><th scope="col">kWh a year not supplied</th></tr></thead>
          <tbody>${(result.servicePoints || []).map(point => `<tr><th scope="row">${esc(point.label)}</th><td>${esc(typed ? 'End of the supply' : nameOf(point.nodeId))}</td><td>${formatNumber(point.kw, 1)}</td><td>${point.critical ? 'Critical' : 'Normal'}</td>
            <td>${formatPercent(point.availability)}</td><td>${formatNumber(point.expectedOutageHours, 2)}</td><td>${formatNumber(point.eensKwh, 1)}</td></tr>`).join('') || '<tr><td colspan="7">No load is connected to a supply.</td></tr>'}</tbody>
        </table></div>
        <h3>Failures that cut off a load</h3>
        <div class="table-scroll"><table class="data-table" aria-label="Reliability cut-set impacts">
          <thead><tr><th scope="col">What fails</th><th scope="col">Loads cut off</th><th scope="col">Part of the average outage</th><th scope="col">Share of the time</th></tr></thead>
          <tbody>${all.map(cause => `<tr><th scope="row">${esc(cause.name)}</th><td>${cause.loads.map(esc).join(', ')}</td><td>${hoursText(cause.hours)}</td>
            <td>${formatNumber((impacts.find(impact => impact.failed === cause.ids)?.probability ?? 0) * 100, 6)}%</td></tr>`).join('') || '<tr><td colspan="4">No failure of one or two items cuts off a load.</td></tr>'}</tbody>
        </table></div>
        <h3>Equipment</h3>
        <div class="table-scroll"><table class="data-table" aria-label="Component reliability metrics">
          <thead><tr><th scope="col">Item</th><th scope="col">Between failures (h)</th><th scope="col">To repair (h)</th><th scope="col">Availability</th><th scope="col">Hours down a year</th>${typed ? '' : '<th scope="col">Source</th><th scope="col">Date</th>'}</tr></thead>
          <tbody>${Object.entries(result.componentStats || {}).map(([id, stat]) => `<tr><th scope="row">${esc(stat.label || nameOf(id))}</th><td>${formatNumber(stat.mtbf, 0)}</td><td>${formatNumber(stat.mttr, 1)}</td><td>${formatPercent(stat.availability)}</td><td>${formatNumber(stat.downtime, 2)}</td>
            ${typed ? '' : `<td>${esc(stat.source || 'Not given')}</td><td>${esc(stat.sourceDate || 'Not given')}</td>`}</tr>`).join('')}</tbody>
        </table></div>
      </details>`;
    renderAnswer(field('reliability-answer'), answer);
    if (typed) setReadiness('', '', '');
    exportBtn.disabled = typed || !resultUsable();
  }

  exportBtn.addEventListener('click', () => {
    if (!resultUsable()) return;
    const names = ids => ids.map(id => lastResult.componentStats?.[id]?.label || nameOf(id)).join(' + ');
    const rows = [
      ['summary', 'System availability (%)', (lastResult.systemAvailability * 100).toFixed(6), '', '', ''],
      ['summary', 'Service availability (%)', (lastResult.serviceAvailability * 100).toFixed(6), '', '', ''],
      ['summary', 'EENS (kWh/yr)', lastResult.eensKwh.toFixed(3), '', '', ''],
      ['summary', 'Load-weighted outage (hr/yr)', lastResult.serviceInterruptionHours.toFixed(3), '', '', ''],
      ...(lastResult.supplyIncluded ? [['summary', 'Outage from in-plant equipment alone (hr/yr)', lastResult.inPlantInterruptionHours.toFixed(3), '', '', '']] : []),
      ...(lastResult.method?.outageScope ? [['summary', 'Outages counted', lastResult.method.outageScope, '', '', '']] : []),
      ...lastResult.servicePoints.map(point => [
        'service-point', point.label, point.kw, point.availability, point.expectedOutageHours, point.eensKwh,
      ]),
      ...[...lastResult.n1Impacts, ...lastResult.n2Impacts].map(impact => [
        `N-${impact.failed.length}`, names(impact.failed), impact.impactedKw, impact.probability, impact.impacted.join('; '), '',
      ]),
      ...studyLifecycleMetadataRows(lastResult, { assessment: getStudyAssessments().reliability })
        .map(([key, value]) => ['Lifecycle', key, value, '', '', '']),
    ];
    downloadCSV(
      ['Record Type', 'Name / Failed Components', 'Value / Interrupted kW', 'Availability / Probability', 'Outage / Affected Loads', 'EENS'],
      rows,
      'reliability-analysis.csv',
    );
  });

  // ---------------------------------------------------------------------------
  // The first view
  // ---------------------------------------------------------------------------
  function showSource() {
    field('reliability-project').hidden = isTyped();
    field('reliability-basis').hidden = isTyped();
    field('reliability-typed').hidden = !isTyped();
    if (isTyped()) drawChainRows();
  }
  function showSaved() {
    if (!saved?.componentStats) { setReadiness('', '', ''); return; }
    // The values typed here are kept apart from the project, so they are compared too.
    const typedAgain = saved.inputs && fingerprintStudySource(normalizeInputs(saved.inputs)) !== fingerprintStudySource(inputState);
    const assessment = getStudyAssessments().reliability;
    const stale = isStudyResultStale(saved, currentSourceFingerprint(), assessment);
    showResult(saved, { stale: stale ? staleResultWords(assessment)
      : typedAgain ? { headline: 'Out of date', why: 'A failure rate, repair time or source on this page changed after the run.' } : null });
  }

  form.addEventListener('change', event => {
    if (event.target.name !== 'reliability-from') return;
    showSource();
    typedShown = false;
    resultsDiv.innerHTML = '';
    setReadiness('', '', '');
    exportBtn.disabled = true;
    if (!isTyped()) showSaved();
  });

  // With nothing drawn and no project open, a typed supply is what this page can do.
  if (!components.length && !hasNamedProjectContext()) field('reliability-from-typed').checked = true;
  buildOverrideTable();
  showSource();
  if (!isTyped()) showSaved();
});
