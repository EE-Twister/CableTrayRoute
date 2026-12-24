/** Tray Hardware BOM (trayhardwarebom.html): the parts for the trays of the project, or for runs typed here. */
import { buildAnswer } from '../analysis/answerModel.mjs';
import { trayQRPayload } from '../analysis/pullCards.mjs';
import { designLimits } from '../analysis/designLimits.mjs';
import { projectTrayLoads } from '../analysis/projectTrayLoads.mjs';
import { applyCatalogParts, buildTrayHardwareBOM, buildTypedRunBOM, productFitsLine } from '../analysis/trayHardware.mjs';
import { defaultValue } from '../analysis/valueRecord.mjs';
import { getCables, getDesignBasis, getTrays, on, STORAGE_KEYS } from '../dataStore.mjs';
import { initSettings, initDarkMode, initCompactMode, initHelpModal, initNavToggle } from '../site.js';
import { mountCatalogBrowser } from './catalogBrowser.js';
import { renderAnswer } from './components/answerStrip.mjs';
import { showAlertModal } from './components/modal.js';
import { recalculateOnInput } from './components/resultFreshness.js';
import { drawAtWidth, toMarkup } from './components/svgKit.mjs';
import { linkFieldsToProject } from './components/valueSourceTag.js';
import { failBeside, firstProblem } from './structural/pageMessages.mjs';
import { takeoffPlan } from './tray-hardware/drawing.mjs';
import { describeTakeoff, detailsHtml, lineName, summaryHtml, workbookSheets } from './tray-hardware/results.mjs';
import { mountRunRows } from './tray-hardware/runRows.mjs';
import { onUnitsChange } from './units/unitLayer.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
  const byId = id => document.getElementById(id);
  const results = byId('results');
  const typedMode = byId('mode-typed');
  const number = id => { const value = parseFloat(byId(id).value); return Number.isFinite(value) ? value : null; };
  const projectTrays = () => { const trays = getTrays(); return Array.isArray(trays) ? trays : []; };
  let shown = null;
  let plan = null;
  /** The products chosen in the catalog, kept while the page is open. */
  const chosen = [];

  // ---- The form ----
  function showMode() {
    byId('typed-form').hidden = !typedMode.checked;
    byId('project-options').hidden = typedMode.checked;
    const count = projectTrays().length;
    byId('project-count').textContent = count ? `${count} tray${count === 1 ? '' : 's'} in the Raceway Schedule.` : 'No trays in the Raceway Schedule yet.';
  }
  function setMode(typed) {
    typedMode.checked = typed;
    byId('mode-project').checked = !typed;
    typedMode.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (!projectTrays().length) { typedMode.checked = true; byId('mode-project').checked = false; }
  ['mode-project', 'mode-typed'].forEach(id => byId(id).addEventListener('change', showMode));
  const runRows = mountRunRows({ host: byId('run-list'), addButton: byId('add-run'), onChange: () => { if (shown?.typed) calculate(() => {}); } });
  linkFieldsToProject({ fields: { supportSpacing: designLimits(getDesignBasis()).supportSpacingFt, sectionLength: { record: defaultValue(12, 'ft', 'A usual length. Take the length that your supplier ships.') }, loadClass: { record: defaultValue('16A', '', 'A usual class for industrial trays. Take the class of the tray you buy.') } } });
  showMode();

  // ---- The count ----
  /** @param {(title: string, text: string, fieldId: string) => void} [fail] */
  function calculate(fail = failBeside) {
    const typed = typedMode.checked;
    const sectionLength = number('sectionLength');
    const supportSpacing = number('supportSpacing');
    const runs = typed ? runRows.read() : [];
    const whole = value => Number.isInteger(value) && value >= 0;
    if (firstProblem(fail, [
      ...runs.flatMap(run => /** @type {Array<[string, boolean, string]>} */ ([
        [`${run.id}-length`, !(run.length_ft > 0), `Enter the length of ${run.name}, more than 0.`],
        [`${run.id}-width`, !(run.width_in > 0), `Enter the inside width of ${run.name}, more than 0.`],
        ...['elbows', 'tees', 'crosses'].map(key => [`${run.id}-${key}`, !whole(run[key]), `Enter how many ${key} ${run.name} has, as a whole number.`]),
        [`${run.id}-load`, run.load_lb_ft !== null && run.load_lb_ft < 0, 'The cable weight can’t be below 0.'],
      ])),
      ['sectionLength', !(sectionLength > 0), 'Enter the length of a straight section, more than 0.'],
      ['supportSpacing', !(supportSpacing > 0), 'Enter the support spacing, more than 0.'],
      ['cableLoadPerFt', !typed && number('cableLoadPerFt') < 0, 'The cable weight can’t be below 0.'],
    ])) return;
    const options = { loadClass: byId('loadClass').value, standardSectionLength: sectionLength, supportSpacingFt: supportSpacing };
    if (typed) {
      const bom = buildTypedRunBOM(runs, options);
      draw({ typed, bom, trays: bom.trays, context: { typed, loadClass: options.loadClass, noWeight: runs.filter(run => !run.load_lb_ft).map(run => run.name), overloaded: overloadedIn(bom) } });
      return;
    }
    const trays = projectTrays();
    const fallback = number('cableLoadPerFt') || 0;
    // The weight of each tray's own cables, as Support Span counts it.
    const loads = projectTrayLoads(trays, getCables()).filter(row => row.load.cableCount || row.load.missing.length);
    const bom = buildTrayHardwareBOM(trays, { ...options, covers: byId('covers').value, cableLoadPerFt: fallback, trayWeights: Object.fromEntries(loads.map(row => [row.tray_id, row.load])) });
    const site = new URL('.', window.location.href).href.replace(/\/$/, '');
    [...bom.sections, ...bom.supports].forEach(row => { row.field_view_url = trayQRPayload(row.tray_id, site); });
    const counted = new Set(bom.sections.map(row => row.tray_id));
    draw({
      typed, bom, trays,
      context: {
        typed, loadClass: options.loadClass, overloaded: overloadedIn(bom),
        leftOut: trays.filter(tray => (!tray.raceway_type || tray.raceway_type === 'tray') && !counted.has(tray.tray_id)).map((tray, index) => tray.tray_id || `tray ${index + 1} without an ID`),
        unknownCover: byId('covers').value === 'schedule' ? bom.sections.filter(row => row.cover === 'not entered').map(row => row.tray_id) : [],
        noWeight: bom.supports.filter(row => !row.cable_load_lb_ft).map(row => row.tray_id),
        missingWeights: loads.filter(row => row.load.missing.length && counted.has(row.tray_id)).map(row => row.tray_id),
      },
    });
  }
  const overloadedIn = bom => bom.supports.filter(row => /exceeds Class/.test(row.load_note || '')).map(row => row.tray_id);

  function draw(run) {
    shown = run;
    const { typed, trays, context } = run;
    const bom = { ...run.bom, summary: applyCatalogParts(run.bom.summary, chosen) };
    run.listed = bom;
    results.innerHTML = '<div id="takeoff-answer" data-units-text="ft"></div>';
    renderAnswer(byId('takeoff-answer'), buildAnswer(describeTakeoff(bom, context)), { onAction: () => setMode(true) });
    byId('takeoff-tables').innerHTML = bom.sections.length ? `${summaryHtml(bom.summary)}${detailsHtml(bom, typed)}` : '';
    plan?.stop();
    const host = byId('takeoff-plan');
    host.innerHTML = '';
    plan = drawAtWidth(host, width => { const node = takeoffPlan(trays, bom, { width, typed }); host.innerHTML = node ? toMarkup(node) : ''; }, { min: 280, max: 960 });
    byId('exportXlsxBtn').disabled = !bom.summary.length;
    byId('print-btn').disabled = !bom.summary.length;
  }

  byId('generateBtn').addEventListener('click', () => calculate());
  recalculateOnInput({ regions: ['results'], companions: ['takeoff-plan', 'takeoff-tables'], run: ['generateBtn'], exports: ['exportXlsxBtn'], recalculate: calculate });
  onUnitsChange(() => { if (shown && results.innerHTML) draw(shown); });
  [STORAGE_KEYS.trays, STORAGE_KEYS.cables].forEach(key => on(key, () => { showMode(); if (shown && !shown.typed && results.innerHTML) calculate(() => {}); }));
  byId('print-btn').addEventListener('click', () => window.print());
  byId('exportXlsxBtn').addEventListener('click', () => {
    if (!shown) return;
    if (typeof XLSX === 'undefined') { showAlertModal('Export', 'The Excel export did not load. Check your connection and reload the page.'); return; }
    const book = XLSX.utils.book_new();
    workbookSheets(shown.listed).forEach(({ name, rows }) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name));
    XLSX.writeFile(book, `tray-hardware-bom-${new Date().toISOString().split('T')[0]}.xlsx`);
  });

  // ---- Parts from the catalog ----
  mountCatalogBrowser(byId('catalog-browser'), {
    onSelect: product => {
      document.dispatchEvent(new CustomEvent('ctr:catalog-selected', { detail: product }));
      const message = byId('pick-message');
      const lines = shown && byId('takeoff-tables').innerHTML ? shown.bom.summary.filter(line => productFitsLine(line, product)) : null;
      if (!lines) { message.textContent = 'Make the list first, then choose the products for it.'; return; }
      if (!lines.length) { message.textContent = `No line of the list fits ${product.description}. Nothing was changed.`; return; }
      chosen.push(product);
      draw(shown);
      message.textContent = `${product.catalogNumber || product.id} is now on ${lines.map(line => `${lineName(line)}, ${line.width_in} in`).join(' and ')}.`;
    },
  });
});
