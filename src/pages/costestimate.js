import {
  summarizeCosts,
  DEFAULT_PRICES,
  DEFAULT_ESTIMATE_BASIS,
  COST_SOURCE_URLS,
  buildEstimateBasis,
  applyEstimateBasis,
  parsePricingCSV,
  exportPricingCSV,
  buildCostEstimateWorkbookSheets,
  listChangedEstimateInputs,
  fallbackPriceNote,
} from '../../analysis/costEstimate.mjs';
import { costSplit, partName, runCostEstimate } from '../../analysis/costEstimateRun.mjs';
import { costCheckSentences, describeCost } from '../../analysis/answers/costAnswers.mjs';
import { outdatedAnswer } from '../../analysis/answerModel.mjs';
import { designLimits } from '../../analysis/designLimits.mjs';
import {
  getDesignBasis,
  getCables,
  getConduits,
  getDuctbanks,
  getItem,
  getProjectInputFingerprint,
  getStudies,
  getTrays,
  migrateLegacyItem,
  removeItem,
  setItem,
  upsertDeliverableArtifact,
} from '../../dataStore.mjs';
import { getLatestRouteResults } from '../savedRoutes.js';
import { showAlertModal } from '../components/modal.js';
import { normalizeDeliverableArtifact } from '../../analysis/deliverableArtifacts.mjs';
import { normalizeRouteResults } from '../../analysis/routeResults.mjs';
import { buildRouteCostAssurance } from '../../analysis/routeCostAssurance.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { splitBarHtml } from '../cost-estimate/splitBar.mjs';
import { mountTypedQuantities } from '../cost-estimate/typedQuantities.js';

const CUSTOM_PRICING_KEY = 'customPricing';
const COST_ESTIMATE_BASIS_KEY = 'costEstimateBasis';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  // ── Custom pricing state ─────────────────────────────────────────────────
  let customPrices = null;          // null = use DEFAULT_PRICES
  let customPricingMeta = { source: '', date: '', rowCount: 0 };
  let lastEstimateBasis = buildEstimateBasis();
  let lastRouteCostAssurance = null;
  let lastDuctbankAssemblies = [];
  // Frozen copy of the last displayed estimate; XLSX export reads only this.
  let lastEstimateSnapshot = null;

  // Restore persisted custom pricing from project settings.
  try {
    const parsed = migrateLegacyItem('ctr-custom-prices', CUSTOM_PRICING_KEY, null);
    if (parsed && parsed.prices && typeof parsed.prices === 'object') {
      customPrices = parsed.prices;
      customPricingMeta = parsed.meta || {};
    }
  } catch { /* ignore corrupt project settings */ }

  try {
    const savedBasis = migrateLegacyItem('ctr-cost-estimate-basis', COST_ESTIMATE_BASIS_KEY, null);
    if (savedBasis && typeof savedBasis === 'object') restoreEstimateBasis(savedBasis);
  } catch { /* ignore corrupt project settings */ }

  renderPricingBasis();
  updateEscalationPreview();

  // ── Button wiring ────────────────────────────────────────────────────────
  document.getElementById('estimate-btn').addEventListener('click', () => runEstimate());
  document.getElementById('export-xlsx-btn').addEventListener('click', exportXlsx);

  document.getElementById('import-pricing-btn').addEventListener('click', () => {
    document.getElementById('pricing-csv-input').click();
  });

  document.getElementById('pricing-csv-input').addEventListener('change', handlePricingImport);

  document.getElementById('export-pricing-btn').addEventListener('click', handlePricingExport);

  [
    'estimate-class',
    'pricing-base-date',
    'estimate-date',
    'labor-region',
    'national-electrician-wage',
    'local-electrician-wage',
    'material-base-index',
    'material-current-index',
    'material-series-id',
    'material-series-name',
    'labor-base-index',
    'labor-current-index',
    'labor-series-id',
    'labor-series-name',
  ].forEach(id => {
    document.getElementById(id)?.addEventListener('input', updateEscalationBasis);
    document.getElementById(id)?.addEventListener('change', updateEscalationBasis);
  });

  document.getElementById('reset-pricing-btn').addEventListener('click', () => {
    customPrices = null;
    customPricingMeta = { source: '', date: '', rowCount: 0 };
    removeItem(CUSTOM_PRICING_KEY);
    renderPricingBasis();
    showAlertModal('Pricing Reset', 'Unit prices have been reset to the built-in 2024 conceptual allowances.');
  });

  let lastLineItems = [];

  // ── Pricing helpers ──────────────────────────────────────────────────────

  function renderPricingBasis() {
    const el = document.getElementById('pricing-basis');
    if (!el) return;
    if (customPrices) {
      const src  = customPricingMeta.source ? `"${customPricingMeta.source}"` : 'custom source';
      const dt   = customPricingMeta.date   ? ` (${customPricingMeta.date})`  : '';
      const cnt  = customPricingMeta.rowCount != null ? ` — ${customPricingMeta.rowCount} entries` : '';
      el.textContent = `Custom pricing active: ${src}${dt}${cnt}`;
    } else {
      el.textContent = 'Using built-in 2024 conceptual pricing allowances.';
    }
  }

  function handlePricingImport(e) {
    const file = e.target.files && e.target.files[0];
    // Reset so the same file can be re-imported after a reset
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = evt => {
      const text = evt.target.result;
      const { prices, meta } = parsePricingCSV(text);
      if (meta.rowCount === 0) {
        showAlertModal('Import Failed', 'No valid pricing rows were found in the CSV. Check the format and try again.');
        return;
      }
      customPrices     = prices;
      customPricingMeta = meta;
      try {
        setItem(CUSTOM_PRICING_KEY, { prices, meta });
      } catch { /* project storage quota is handled centrally */ }
      renderPricingBasis();
      let msg = `Loaded ${meta.rowCount} pricing entries.`;
      if (meta.source) msg += `\nSource: ${meta.source}`;
      if (meta.date)   msg += `\nDate: ${meta.date}`;
      if (meta.warnings && meta.warnings.length) {
        msg += `\n\nWarnings (${meta.warnings.length}):\n` + meta.warnings.slice(0, 5).join('\n');
        if (meta.warnings.length > 5) msg += `\n…and ${meta.warnings.length - 5} more`;
      }
      showAlertModal('Pricing Imported', msg);
    };
    reader.onerror = () => {
      showAlertModal('Import Error', 'Could not read the file. Please try again.');
    };
    reader.readAsText(file);
  }

  function handlePricingExport() {
    // Merge current custom prices (or defaults) with any manual UI overrides
    const merged = buildMergedPrices(false);
    const csv = exportPricingCSV(merged, customPricingMeta);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = 'pricing-book.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ── Price building ───────────────────────────────────────────────────────

  /** Build the merged prices object used for the estimate. `keep` saves the basis in the project. */
  function buildMergedPrices(applyBasis = true, keep = true) {
    // Start from custom prices (if loaded) or defaults
    const base = customPrices
      ? {
          cable:             { ...DEFAULT_PRICES.cable,   ...(customPrices.cable   || {}) },
          tray:              { ...DEFAULT_PRICES.tray,    ...(customPrices.tray    || {}) },
          conduit:           { ...DEFAULT_PRICES.conduit, ...(customPrices.conduit || {}) },
          traySupport:       { ...DEFAULT_PRICES.traySupport, ...(customPrices.traySupport || {}) },
          construction:      { ...DEFAULT_PRICES.construction, ...(customPrices.construction || {}) },
          fitting:           customPrices.fitting ?? DEFAULT_PRICES.fitting,
          labor:             { ...DEFAULT_PRICES.labor,            ...(customPrices.labor            || {}) },
          laborProductivity: { ...DEFAULT_PRICES.laborProductivity, ...(customPrices.laborProductivity || {}) },
          laborUnitHours:    { ...DEFAULT_PRICES.laborUnitHours, ...(customPrices.laborUnitHours || {}) },
        }
      : {
          cable:             { ...DEFAULT_PRICES.cable   },
          tray:              { ...DEFAULT_PRICES.tray    },
          conduit:           { ...DEFAULT_PRICES.conduit },
          traySupport:       { ...DEFAULT_PRICES.traySupport },
          construction:      { ...DEFAULT_PRICES.construction },
          fitting:           DEFAULT_PRICES.fitting,
          labor:             { ...DEFAULT_PRICES.labor   },
          laborProductivity: { ...DEFAULT_PRICES.laborProductivity },
          laborUnitHours:    { ...DEFAULT_PRICES.laborUnitHours },
        };

    const estimateBasis = buildEstimateBasis(readEstimateBasis());
    const adjusted = applyBasis ? applyEstimateBasis(base, estimateBasis) : base;
    if (applyBasis && keep) {
      lastEstimateBasis = estimateBasis;
      try {
        setItem(COST_ESTIMATE_BASIS_KEY, estimateBasis);
      } catch { /* project storage quota is handled centrally */ }
    }

    // Manual UI labor-rate fields always take precedence as final rates.
    const manualCableLabor   = numVal('labor-cable-rate',   null);
    const manualTrayLabor    = numVal('labor-tray-rate',    null);
    const manualConduitLabor = numVal('labor-conduit-rate', null);
    const manualFitting      = numVal('fitting-price',      null);

    if (manualCableLabor   !== null) adjusted.labor.cableInstall    = manualCableLabor;
    if (manualTrayLabor    !== null) adjusted.labor.trayInstall     = manualTrayLabor;
    if (manualConduitLabor !== null) adjusted.labor.conduitInstall  = manualConduitLabor;
    if (manualFitting      !== null) adjusted.fitting               = manualFitting;

    return adjusted;
  }

  function textVal(id, fallback = '') {
    const el = document.getElementById(id);
    return el ? el.value.trim() : fallback;
  }

  function readEstimateBasis() {
    return {
      estimateClass: textVal('estimate-class', DEFAULT_ESTIMATE_BASIS.estimateClass),
      baseDate: textVal('pricing-base-date', DEFAULT_ESTIMATE_BASIS.baseDate),
      estimateDate: textVal('estimate-date'),
      laborRegion: textVal('labor-region', DEFAULT_ESTIMATE_BASIS.laborRegion),
      nationalElectricianHourlyWage: numVal('national-electrician-wage', DEFAULT_ESTIMATE_BASIS.nationalElectricianHourlyWage),
      localElectricianHourlyWage: numVal('local-electrician-wage', DEFAULT_ESTIMATE_BASIS.localElectricianHourlyWage),
      wageDataDate: 'May 2024',
      wageSource: DEFAULT_ESTIMATE_BASIS.wageSource,
      wageSourceUrl: COST_SOURCE_URLS.oewsElectricians,
      materialBaseIndex: numVal('material-base-index', 100),
      materialCurrentIndex: numVal('material-current-index', 100),
      materialSeriesId: textVal('material-series-id'),
      materialSeriesName: textVal('material-series-name', DEFAULT_ESTIMATE_BASIS.materialSeriesName),
      materialSourceUrl: COST_SOURCE_URLS.ppiData,
      laborBaseIndex: numVal('labor-base-index', 100),
      laborCurrentIndex: numVal('labor-current-index', 100),
      laborSeriesId: textVal('labor-series-id'),
      laborSeriesName: textVal('labor-series-name', DEFAULT_ESTIMATE_BASIS.laborSeriesName),
      laborSourceUrl: COST_SOURCE_URLS.eciEscalation,
    };
  }

  function restoreEstimateBasis(basis) {
    const values = {
      'estimate-class': basis.estimateClass,
      'pricing-base-date': basis.baseDate,
      'estimate-date': basis.estimateDate,
      'labor-region': basis.laborRegion,
      'national-electrician-wage': basis.nationalElectricianHourlyWage,
      'local-electrician-wage': basis.localElectricianHourlyWage,
      'material-base-index': basis.materialBaseIndex,
      'material-current-index': basis.materialCurrentIndex,
      'material-series-id': basis.materialSeriesId,
      'material-series-name': basis.materialSeriesName,
      'labor-base-index': basis.laborBaseIndex,
      'labor-current-index': basis.laborCurrentIndex,
      'labor-series-id': basis.laborSeriesId,
      'labor-series-name': basis.laborSeriesName,
    };
    Object.entries(values).forEach(([id, value]) => {
      const el = document.getElementById(id);
      if (el && value != null) el.value = value;
    });
  }

  /** Every page input that feeds an estimate, for run-time vs export-time comparison. */
  function readEstimateInputs() {
    return {
      basis: readEstimateBasis(),
      contingencyPct: getContingencyPct(),
      overrides: {
        laborCableRate: numVal('labor-cable-rate', null),
        laborTrayRate: numVal('labor-tray-rate', null),
        laborConduitRate: numVal('labor-conduit-rate', null),
        fittingPrice: numVal('fitting-price', null),
      },
      pricing: customPrices ? { prices: customPrices, meta: customPricingMeta } : null,
    };
  }

  function updateEscalationBasis() {
    const basis = updateEscalationPreview();
    try {
      setItem(COST_ESTIMATE_BASIS_KEY, basis);
    } catch { /* project storage quota is handled centrally */ }
  }

  function updateEscalationPreview() {
    // Preview only: the run-time basis in lastEstimateBasis changes only when an estimate runs.
    const basis = buildEstimateBasis(readEstimateBasis());
    const el = document.getElementById('escalation-preview');
    if (el) {
      el.innerHTML = `<strong>Applied factors:</strong> materials ×${basis.materialFactor.toFixed(3)};
        regional labor ×${basis.regionalLaborFactor.toFixed(3)};
        labor escalation ×${basis.laborEscalationFactor.toFixed(3)};
        combined labor ×${basis.combinedLaborFactor.toFixed(3)}.
        ${basis.materialIndexDocumented ? '' : ' Add a PPI series ID to complete material provenance.'}
        ${basis.laborIndexDocumented ? '' : ' Add an ECI series ID to complete labor provenance.'}`;
    }
    return basis;
  }

  function numVal(id, fallback) {
    const el = document.getElementById(id);
    if (!el) return fallback;
    const v = parseFloat(el.value);
    return Number.isFinite(v) ? v : fallback;
  }

  // ── Estimate execution ───────────────────────────────────────────────────

  /** @param {{ fromSchedules?: boolean }} [options] `fromSchedules` leaves the saved routes aside */
  function runEstimate({ fromSchedules = false } = {}) {
    const cables = getCables();
    const trays  = getTrays();
    const conduits = getConduits();
    const ductbanks = getDuctbanks();
    const savedRoutes = getLatestRouteResults();
    const latestRouteResults = normalizeRouteResults(savedRoutes);
    const availableRoutes = latestRouteResults.length ? latestRouteResults : normalizeRouteResults(getStudies().routeResults || []);
    const routeResults = fromSchedules ? [] : availableRoutes;
    const routeFingerprint = latestRouteResults.length ? savedRoutes?.inputFingerprint : '';
    const context = {
      routesAreOld: Boolean(routeFingerprint) && routeFingerprint !== getProjectInputFingerprint(),
      usesSchedule: fromSchedules,
    };

    const spacing = designLimits(getDesignBasis()).supportSpacingFt;
    const supportSpacingFt = spacing.state === 'project' ? Number(spacing.value) : undefined;
    const run = runCostEstimate({ cables, trays, conduits, ductbanks, routeResults, prices: buildMergedPrices(), supportSpacingFt });
    lastDuctbankAssemblies = run.ductbankAssemblies;
    lastLineItems = run.lineItems;
    Object.assign(context, { routeScoped: run.routeScoped, leftOut: run.leftOut });

    if (!lastLineItems.length) {
      lastEstimateSnapshot = null;
      document.getElementById('results').innerHTML =
        '<p class="field-hint">No project data found. Add cables and raceways to the schedules first.</p>';
      return;
    }

    const summary = summarizeCosts(lastLineItems);
    const contingencyPct = getContingencyPct();
    const contingencyAmt = summary.grandTotal * contingencyPct;
    const totalWithContingency = summary.grandTotal + contingencyAmt;

    const generatedAt = new Date().toISOString();
    const inputFingerprint = getProjectInputFingerprint();
    lastRouteCostAssurance = buildRouteCostAssurance({
      routeResults,
      cables,
      trays,
      conduits,
      ductbanks,
      lineItems: lastLineItems,
      estimateBasis: lastEstimateBasis,
      pricingMeta: customPricingMeta,
      governedPrices: customPrices,
      ductbankAssemblies: lastDuctbankAssemblies,
      contingencyPct,
      inputFingerprint,
      quantityOptions: { traySupportSpacingFt: supportSpacingFt },
    });
    const savedEstimate = {
      generatedAt,
      inputFingerprint,
      pricingMeta: customPricingMeta,
      basis: lastEstimateBasis,
      summary: {
        material: summary.grandMaterial,
        labor: summary.grandLabor,
        subtotal: summary.grandTotal,
        contingencyPct: contingencyPct * 100,
        contingency: contingencyAmt,
        total: totalWithContingency,
      },
      lengthsFrom: context,
      rows: lastLineItems,
      routeCostAssurance: lastRouteCostAssurance,
    };
    setItem('costEstimateArtifact', savedEstimate);
    upsertDeliverableArtifact(normalizeDeliverableArtifact({
      id: 'cost-estimate-current',
      type: 'cost-estimate',
      title: 'Current Cost Estimate',
      revision: lastEstimateBasis.estimateDate || lastEstimateBasis.baseDate || '0',
      status: 'draft',
      generatedAt,
      sourceFingerprint: inputFingerprint,
      sourcePage: 'costestimate.html',
      includedSections: ['costEstimate'],
      summary: {
        ...savedEstimate.summary,
        routeCostStatus: lastRouteCostAssurance.status,
        routeCostSignature: lastRouteCostAssurance.signature,
        routeQuantitySignature: lastRouteCostAssurance.quantityLedger.signature,
        routeCostBlockers: lastRouteCostAssurance.blockingIssues.length,
      },
    }));

    lastEstimateSnapshot = structuredClone({
      generatedAt,
      inputs: readEstimateInputs(),
      basis: lastEstimateBasis,
      contingencyPct,
      pricingSource: customPrices && customPricingMeta.source
        ? `Custom pricing: ${customPricingMeta.source}${customPricingMeta.date ? ' (' + customPricingMeta.date + ')' : ''}`
        : 'Built-in 2024 conceptual pricing allowances',
      lineItems: lastLineItems,
      routeCostAssurance: lastRouteCostAssurance,
      ductbankAssemblies: lastDuctbankAssemblies,
    });

    renderResults(summary, lastLineItems, contingencyPct, contingencyAmt, totalWithContingency, lastEstimateBasis, { context });
  }

  function getContingencyPct() {
    const v = parseFloat(document.getElementById('contingency-pct').value);
    return Number.isFinite(v) ? v / 100 : 0.15;
  }

  // ── Rendering ────────────────────────────────────────────────────────────

  function fmt(n) {
    return '$' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function pricingSourceNote() {
    if (customPrices && customPricingMeta.source) {
      const dt = customPricingMeta.date ? ` (${customPricingMeta.date})` : '';
      return `Prices from custom pricing book: "${esc(customPricingMeta.source)}"${esc(dt)}.`;
    }
    return 'Prices based on built-in 2024 USD conceptual allowances. Replace them with a licensed cost source or supplier quote for issued estimates.';
  }

  function routeCostAssuranceMarkup(assurance) {
    if (!assurance) return '';
    const ledger = assurance.quantityLedger;
    const status = assurance.status === 'pass' ? 'Ready for commercial review' : 'Some checks are open';
    const issues = [...assurance.blockingIssues, ...assurance.warnings];
    const issueRows = issues.map(item => `<li>${esc(item.message)} <code>${esc(item.code)}</code></li>`).join('');
    const sentences = costCheckSentences(assurance).map(sentence => `<li>${esc(sentence)}</li>`).join('');
    const ledgerRows = ledger.rows.map(row => `
      <tr><td>${esc(row.category)}</td><td>${esc(row.id)}</td><td>${Number(row.quantity || 0).toFixed(1)}</td><td>${esc(row.unit)}</td><td>${esc(row.basis)}</td></tr>`
    ).join('');
    return `
      <section class="field-group" aria-label="Route quantity and cost assurance">
        <h3>What this estimate rests on</h3>
        <p><strong>${status}.</strong> ${esc(assurance.classification)}.</p>
        ${sentences ? `<ul>${sentences}</ul>` : '<p class="field-hint">Every quantity, price and labor check passed.</p>'}
        <p class="field-hint">Quantities on the routes. Shared tray and conduit count once.</p>
        <table class="result-table" aria-label="Route quantity summary" data-units-text="ft"><tbody>
          ${[['Cable, every run', ledger.summary.cableRunFt], ['Conductor', ledger.summary.conductorFt], ['Tray', ledger.summary.uniqueTrayFt], ['Conduit', ledger.summary.uniqueConduitFt], ['Ductbank', ledger.summary.uniqueDuctbankFt]].map(([name, feet]) => `<tr><th scope="row">${name}</th><td>${feet.toFixed(1)} ft</td></tr>`).join('')}
          ${[['Tray supports', ledger.summary.traySupports], ['Bends', ledger.summary.routeBends], ['Pull setups', ledger.summary.pullSetups]].map(([name, count]) => `<tr><th scope="row">${name}</th><td>${count}</td></tr>`).join('')}
        </tbody></table>
        ${issueRows ? `<details><summary>Every open check (${issues.length})</summary><ul class="field-hint">${issueRows}</ul><p class="field-hint">Cost signature <code>${esc(assurance.signature)}</code>, quantity signature <code>${esc(ledger.signature)}</code>.</p></details>` : ''}
        <details><summary>Quantities by route (${ledger.rows.length} rows)</summary>
          <table class="result-table" aria-label="Route quantity ledger"><thead><tr><th>Category</th><th>ID</th><th>Quantity</th><th>Unit</th><th>Basis</th></tr></thead><tbody>${ledgerRows}</tbody></table>
        </details>
      </section>`;
  }

  function renderResults(summary, lineItems, contingencyPct, contingencyAmt, totalWithContingency, basis, { context = {}, outdated = null } = {}) {
    const catRows = Object.entries(summary.categories).map(([cat, s]) => `
      <tr>
        <td><strong>${esc(partName(cat))}</strong></td>
        <td>${fmt(s.materialCost)}</td>
        <td>${fmt(s.laborCost)}</td>
        <td><strong>${fmt(s.totalCost)}</strong></td>
      </tr>`).join('');

    const detailRows = lineItems.map(item => `
      <tr>
        <td>${esc(item.category)}</td>
        <td>${esc(item.id)}</td>
        <td>${esc(item.description)}</td>
        <td>${esc(item.manufacturer || '')}</td>
        <td>${esc(item.catalogNumber || '')}</td>
        <td>${item.approvedPart ? 'Approved' : 'Unreviewed'}</td>
        <td>${(item.quantity || 0).toFixed(0)} ${esc(item.unit)}</td>
        <td><code>${esc(item.priceKey || '')}</code>${item.usedDefaultPrice ? `<br><span class="result-warn">${fallbackPriceNote(item)}</span>` : ''}</td>
        <td>$${(Number(item.unitPrice) || 0).toFixed(2)}</td>
        <td>${esc(item.laborHoursKey || (item.productivityEaPerHr ? `${item.productivityEaPerHr} EA/hr` : item.productivityFtPerHr ? `${item.productivityFtPerHr} ft/hr` : ''))}</td>
        <td>${fmt(item.materialCost)}</td>
        <td>${fmt(item.laborCost)}</td>
        <td><strong>${fmt(item.totalCost)}</strong></td>
      </tr>`).join('');

    document.getElementById('results').innerHTML = `
      <div id="cost-answer"></div>
      ${splitBarHtml(costSplit(lineItems, contingencyAmt, context.leftOut))}
      <div class="table-scroll-x">
      <table class="result-table" aria-label="Cost summary by category">
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Material</th>
            <th scope="col">Labor</th>
            <th scope="col">Subtotal</th>
          </tr>
        </thead>
        <tbody>${catRows}</tbody>
        <tfoot>
          <tr class="summary-subtotal">
            <th scope="row">Subtotal</th>
            <td>${fmt(summary.grandMaterial)}</td>
            <td>${fmt(summary.grandLabor)}</td>
            <td><strong>${fmt(summary.grandTotal)}</strong></td>
          </tr>
          <tr class="summary-contingency">
            <th scope="row">Contingency (${(contingencyPct * 100).toFixed(0)}%)</th>
            <td colspan="2"></td>
            <td>${fmt(contingencyAmt)}</td>
          </tr>
          <tr class="result-ok summary-grand-total">
            <th scope="row">Grand Total (incl. contingency)</th>
            <td colspan="2"></td>
            <td><strong>${fmt(totalWithContingency)}</strong></td>
          </tr>
        </tfoot>
      </table>
      </div>
      <details>
        <summary>Every line (${lineItems.length} items)</summary>
        <div class="table-scroll-x"><table class="result-table" aria-label="Line item cost detail">
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">ID</th>
              <th scope="col">Description</th>
              <th scope="col">Manufacturer</th>
              <th scope="col">Catalog No.</th>
              <th scope="col">Approval</th>
              <th scope="col">Quantity</th>
              <th scope="col">Price Key</th>
              <th scope="col">Unit Price</th>
              <th scope="col">Labor Basis</th>
              <th scope="col">Material</th>
              <th scope="col">Labor</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>${detailRows}</tbody>
        </table></div>
      </details>
      ${routeCostAssuranceMarkup(lastRouteCostAssurance)}
      <details class="cost-basis" aria-label="Estimate basis summary">
        <summary>Dates, region and price indexes used</summary>
        <table class="result-table" aria-label="Estimate escalation basis">
          <tbody>
            <tr><td>Classification</td><td><strong>${esc(basis.estimateClass)}</strong></td></tr>
            <tr><td>Pricing period</td><td>${esc(basis.baseDate || 'not recorded')} → ${esc(basis.estimateDate || 'estimate date not recorded')}</td></tr>
            <tr><td>Material escalation</td><td>×${basis.materialFactor.toFixed(3)} from ${esc(basis.materialSeriesId || 'undocumented PPI series')} (${basis.materialBaseIndex} → ${basis.materialCurrentIndex}) — <a href="${COST_SOURCE_URLS.ppiData}" target="_blank" rel="noopener">BLS PPI data</a></td></tr>
            <tr><td>Regional labor</td><td>×${basis.regionalLaborFactor.toFixed(3)} for ${esc(basis.laborRegion)} (${basis.localElectricianHourlyWage.toFixed(2)} ÷ ${basis.nationalElectricianHourlyWage.toFixed(2)}) — <a href="${COST_SOURCE_URLS.oewsElectricians}" target="_blank" rel="noopener">BLS OEWS basis</a></td></tr>
            <tr><td>Labor escalation</td><td>×${basis.laborEscalationFactor.toFixed(3)} from ${esc(basis.laborSeriesId || 'undocumented ECI series')} (${basis.laborBaseIndex} → ${basis.laborCurrentIndex}) — <a href="${COST_SOURCE_URLS.eciEscalation}" target="_blank" rel="noopener">BLS escalation guidance</a></td></tr>
            <tr><td>Combined labor adjustment</td><td><strong>×${basis.combinedLaborFactor.toFixed(3)}</strong></td></tr>
          </tbody>
        </table>
        ${!basis.materialIndexDocumented || !basis.laborIndexDocumented
          ? '<p class="field-hint">The price indexes have no series ID. Add them before you pass this estimate on.</p>'
          : ''}
      </details>


      <p class="field-hint" style="margin-top:1rem">
        ${pricingSourceNote()}
        Regional and labor-index factors scale contractor labor rates; employee wage data is used only as a geographic index.
        Contingency covers design changes, site conditions, and minor scope additions.
      </p>`;
    const answer = describeCost(lineItems, { ...context, contingencyPct, builtInPrices: !lastRouteCostAssurance?.pricing?.source && !customPrices });
    renderAnswer(document.getElementById('cost-answer'), outdated ? outdatedAnswer(answer, outdated) : answer, { onAction: onAnswerAction });
  }

  function openPrices() {
    const panel = document.getElementById('price-overrides');
    panel.open = true;
    document.getElementById('import-pricing-btn').focus();
  }

  function onAnswerAction(action) {
    if (action === 'schedule-lengths') runEstimate({ fromSchedules: true });
    if (action === 'prices') openPrices();
  }

  /** The last estimate of the project, with its date. It says when the project changed after it. */
  function showSavedEstimate() {
    const saved = getItem('costEstimateArtifact', null);
    if (!saved?.rows?.length || !saved.basis || !saved.summary) return false;
    lastRouteCostAssurance = saved.routeCostAssurance?.quantityLedger ? saved.routeCostAssurance : null;
    if (Number.isFinite(saved.summary.contingencyPct)) document.getElementById('contingency-pct').value = String(Math.round(saved.summary.contingencyPct * 100) / 100);
    const changed = saved.inputFingerprint !== getProjectInputFingerprint();
    const share = (Number(saved.summary.contingencyPct) || 0) / 100;
    renderResults(summarizeCosts(saved.rows), saved.rows, share, saved.summary.contingency || 0, saved.summary.total || 0, buildEstimateBasis(saved.basis), {
      context: saved.lengthsFrom || {}, outdated: changed ? { savedAt: saved.generatedAt, reason: 'The project changed after this estimate. Press Generate Estimate again.' } : null,
    });
    const made = new Date(saved.generatedAt);
    document.getElementById('cost-answer').insertAdjacentHTML('afterend', `<p class="field-hint" id="cost-saved-line">Saved estimate${Number.isNaN(made.getTime()) ? '' : ` of ${esc(made.toLocaleString())}`}.</p>`);
    return true;
  }

  const hasSaved = showSavedEstimate();
  mountTypedQuantities({
    host: document.getElementById('typed-quantities'), settings: document.getElementById('cost-settings'),
    startTyped: !hasSaved && ![getCables(), getTrays(), getConduits(), getDuctbanks()].some(rows => rows.length),
    prices: () => buildMergedPrices(true, false), contingencyPct: getContingencyPct, builtInPrices: () => !customPrices, openPrices,
  });

  // ── XLSX export ──────────────────────────────────────────────────────────

  function exportXlsx() {
    if (!lastEstimateSnapshot) {
      showAlertModal('No Data', 'Run the estimate first before exporting.');
      return;
    }
    if (!window.XLSX) {
      showAlertModal('XLSX Not Available', 'XLSX export library is not loaded. Use Print to export as PDF.');
      return;
    }

    // The workbook is built only from the run-time snapshot. If any input that
    // feeds the estimate has changed since, the snapshot no longer matches the
    // page, so require a rerun rather than exporting a stale or mixed estimate.
    const changedInputs = listChangedEstimateInputs(lastEstimateSnapshot.inputs, readEstimateInputs());
    if (changedInputs.length) {
      showAlertModal(
        'Rerun Estimate to Export',
        `These inputs changed after the estimate was run: ${changedInputs.join(', ')}. ` +
        'Click Generate Estimate so the displayed estimate reflects them, then export again.'
      );
      return;
    }

    const wb = { SheetNames: [], Sheets: {} };
    buildCostEstimateWorkbookSheets(lastEstimateSnapshot).forEach(({ name, rows }) => {
      wb.SheetNames.push(name);
      wb.Sheets[name] = XLSX.utils.aoa_to_sheet(rows);
    });
    XLSX.writeFile(wb, 'cost_estimate.xlsx');
  }
});
