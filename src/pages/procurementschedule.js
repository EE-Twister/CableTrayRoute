import {
  calculateProcurement,
  exportProcurementCSV,
  normalizeProcurementRegister,
  PROCUREMENT_STATUSES,
  reconcileProcurementRegister,
  STANDARD_REEL_SIZES
} from '../../analysis/cableProcurement.mjs';
import { designLimits } from '../../analysis/designLimits.mjs';
import {
  getDesignBasis,
  getCables,
  getConduits,
  getDuctbanks,
  getProjectInputFingerprint,
  getProcurementRegister,
  getTrays,
  setProcurementRegister,
  upsertDeliverableArtifact
} from '../../dataStore.mjs';
import { measureHtml } from '../units/unitLayer.mjs';
import { normalizeDeliverableArtifact } from '../../analysis/deliverableArtifacts.mjs';
import { readSavedRoutes, renderRouteAge } from '../savedRoutes.js';
import { scheduleLengths, typedOrder } from '../procurement/lengths.js';
import { describeOrder, HIGH_WASTE_PCT, reelBarsHtml, warningGroupsHtml, lengthGapText } from '../procurement/panels.js';
import { lengthGaps } from '../../analysis/cableLengthGap.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { highlightQuery } from '../components/crossHighlight.mjs';
import { showFieldMessage } from '../components/fieldMessage.js';
import { buildRouteQuantityLedger } from '../../analysis/routeCostAssurance.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const generateBtn = document.getElementById('generateBtn');
  const exportCsvBtn = document.getElementById('exportCsvBtn');
  const noDataMsg = document.getElementById('noDataMsg');
  const summarySection = document.getElementById('summarySection');
  const summaryTbody = document.querySelector('#summaryTable tbody');
  const lineItemsSection = document.getElementById('lineItemsSection');
  const lineItemsTbody = document.querySelector('#lineItemsTable tbody');
  const coverageSection = document.getElementById('coverageSection');
  const coverageStatus = document.getElementById('coverageStatus');
  const coverageWarnings = document.getElementById('coverageWarnings');
  const routeQuantitySection = document.getElementById('routeQuantitySection');
  const routeQuantityStatus = document.getElementById('routeQuantityStatus');
  const routeQuantityTbody = document.querySelector('#routeQuantityTable tbody');
  const registerSection = document.getElementById('registerSection');
  const registerTbody = document.querySelector('#registerTable tbody');
  const inactiveRegisterMsg = document.getElementById('inactiveRegisterMsg');

  let lastReport = null;
  let procurementRegister = normalizeProcurementRegister(getProcurementRegister());

  const reelGroup = document.getElementById('reelSizeGroup');
  if (reelGroup) {
    reelGroup.innerHTML = STANDARD_REEL_SIZES.map(rs =>
      `<label><input type="checkbox" class="reel-size-check" value="${rs.feet}" checked> ${rs.name}</label>`
    ).join('');
  }

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escAttr(value) {
    return esc(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  const cutsBody = document.querySelector('#typedCuts tbody');
  const basisInputs = [...document.querySelectorAll('input[name="lengthBasis"]')];
  const lengthGapNote = document.getElementById('lengthGap');
  const basisNow = () => basisInputs.find(input => input.checked)?.value || 'routes';

  function addCutRow() {
    const row = document.createElement('tr');
    const number = cutsBody.children.length + 1;
    row.innerHTML = `<td><input type="text" data-cut="name" aria-label="Name of cut ${number}" placeholder="C-${number}"></td>
      <td><input type="number" data-cut="length" min="0" step="any" aria-label="Length of cut ${number} (ft)"></td>
      <td><input type="number" data-cut="quantity" min="1" step="1" value="1" aria-label="Quantity of cut ${number}"></td>
      <td><input type="text" data-cut="size" aria-label="Conductor size of cut ${number}" placeholder="#4 AWG"></td>
      <td><button type="button" class="btn btn-sm" data-cut-remove>Remove</button></td>`;
    cutsBody.append(row);
  }

  const typedCuts = () => [...cutsBody.querySelectorAll('tr')].map(row => {
    const value = name => row.querySelector(`[data-cut="${name}"]`)?.value ?? '';
    return { name: value('name'), lengthFt: Number(value('length')) || 0, quantity: Number(value('quantity')) || 1, size: value('size') };
  });

  /** Where the lengths can come from, with how many there are, so that nobody finds out after pressing the button. */
  function showBasis() {
    const routes = readSavedRoutes();
    const lengths = scheduleLengths(getCables());
    const counts = { routes: routes?.rows.length || 0, schedule: lengths.length };
    basisInputs.forEach(input => {
      const count = counts[input.value];
      const hint = document.getElementById(`basis-${input.value}-count`);
      if (hint) hint.textContent = count ? `${count} cable${count === 1 ? '' : 's'}` : 'none in this project';
      input.disabled = count === 0;
    });
    const wanted = basisInputs.find(input => input.checked && !input.disabled) || basisInputs.find(input => !input.disabled);
    basisInputs.forEach(input => { input.checked = input === wanted; });
    const basis = basisNow();
    document.getElementById('typedCutsPanel').hidden = basis !== 'typed';
    renderRouteAge(document.getElementById('routeAge'), basis === 'routes' ? routes : null);
    const gapText = lengthGapText(routes ? lengthGaps(routes.rows, getCables()) : [], basis);
    lengthGapNote.hidden = !gapText;
    lengthGapNote.textContent = gapText;
    return routes;
  }

  basisInputs.forEach(input => input.addEventListener('change', showBasis));
  document.getElementById('addCutBtn').addEventListener('click', addCutRow);
  cutsBody.addEventListener('click', event => {
    if (!event.target.closest?.('[data-cut-remove]')) return;
    event.target.closest('tr').remove();
    if (!cutsBody.children.length) addCutRow();
  });
  addCutRow();
  showBasis();

  function getSelectedReelSizes() {
    const checked = [...document.querySelectorAll('.reel-size-check:checked')];
    if (checked.length === 0) return STANDARD_REEL_SIZES;
    return checked.map(checkbox => {
      const feet = parseInt(checkbox.value, 10);
      return STANDARD_REEL_SIZES.find(reel => reel.feet === feet)
        ?? { name: `${feet} ft`, feet };
    });
  }

  function renderSummary(summary) {
    const rows = [
      ['Product specifications', summary.total_line_items],
      ['Total cable cuts', summary.total_cut_count],
      ['Total required', `${summary.total_required_ft} ft`],
      ['Total ordered', `${summary.total_ordered_ft} ft`],
      ['Total waste', `${summary.total_waste_ft} ft`],
      ['Average waste', `${Math.round(summary.avg_waste_pct)}%`],
    ];
    summaryTbody.innerHTML = rows.map(([label, value]) =>
      `<tr><th scope="row">${esc(label)}</th><td data-units-text="ft">${esc(value)}</td></tr>`
    ).join('');
    summarySection.hidden = false;
  }

  function renderCoverage(report) {
    const coverage = report.coverage ?? {};
    const status = coverage.procurement_ready
      ? 'Ready for commercial review'
      : 'Schedule data needs attention';
    coverageStatus.textContent = `${status}: ${coverage.complete_spec_cables ?? 0} of `
      + `${coverage.routed_cables ?? 0} cables have a complete specification.`;
    coverageStatus.className = coverage.procurement_ready ? 'status-pass' : 'status-warn';

    const warnings = report.warnings ?? [];
    coverageWarnings.innerHTML = warningGroupsHtml(warnings, tags => `cableschedule.html?${highlightQuery(tags.slice(0, 40), 'the Procurement Schedule')}`);
    coverageWarnings.hidden = warnings.length === 0;
    coverageSection.hidden = false;
  }

  function renderRouteQuantityLedger(ledger) {
    const length = feet => measureHtml(feet, 'ft', { digits: 1 });
    routeQuantityStatus.innerHTML = `${ledger.status === 'pass' ? 'The routes and the schedules agree:' : 'Some routes or raceways are missing:'} `
      + `${length(ledger.summary.cableRunFt)} of cable runs, `
      + `${length(ledger.summary.uniqueTrayFt)} of tray and ${length(ledger.summary.uniqueConduitFt)} of conduit, each raceway counted once. Check number ${esc(ledger.signature)}.`;
    routeQuantityStatus.className = ledger.status === 'pass' ? 'status-pass' : 'status-warn';
    routeQuantityTbody.innerHTML = ledger.rows.map(row => `<tr>
      <td>${esc(row.category)}</td><td>${esc(row.id)}</td><td>${/ft$/.test(row.unit) ? measureHtml(Number(row.quantity || 0), 'ft', { digits: 1, label: false }) : esc(Number(row.quantity || 0).toFixed(1))}</td>
      <td>${esc(row.unit).replace(/ft$/, '<span data-base-unit="ft">ft</span>')}</td><td>${esc(row.basis)}</td>
    </tr>`).join('');
    routeQuantitySection.hidden = false;
  }

  function specLabel(record) {
    const insulation = [
      record.insulation_type,
      record.insulation_rating && record.insulation_rating !== 'Unspecified' && `${record.insulation_rating} °C`
    ].filter(value => value && value !== 'Unspecified').join(' ');
    const catalog = [record.manufacturer, record.model]
      .filter(value => value && value !== 'Unspecified')
      .join(' ');
    return [
      record.cable_type,
      record.conductors && record.conductors !== 'Unspecified' && `${record.conductors}C`,
      record.conductor_size,
      record.material,
      record.cable_rating && record.cable_rating !== 'Unspecified' && `${record.cable_rating} V`,
      insulation,
      catalog,
    ].filter(value => value && value !== 'Unspecified').join(' · ');
  }

  function registerInput(record, field, type = 'text', extra = '') {
    const value = record[field] ?? '';
    const displayedValue = type === 'number' && Number(value) === 0 ? '' : value;
    const label = `${field.replaceAll('_', ' ')} for ${specLabel(record) || record.spec_key}`;
    return `<input type="${type}" data-register-field="${escAttr(field)}" `
      + `value="${escAttr(displayedValue)}" aria-label="${escAttr(label)}" ${extra}>`;
  }

  function renderRegister() {
    const activeRecords = procurementRegister.filter(record => record.schedule_state !== 'inactive');
    const inactiveCount = procurementRegister.length - activeRecords.length;
    inactiveRegisterMsg.hidden = inactiveCount === 0;
    inactiveRegisterMsg.textContent = inactiveCount
      ? `${inactiveCount} prior line item${inactiveCount === 1 ? '' : 's'} is retained but not present in the current schedule.`
      : '';

    if (!activeRecords.length) {
      registerTbody.innerHTML = '';
      registerSection.hidden = true;
      return;
    }

    registerTbody.innerHTML = activeRecords.map(record => {
      const label = specLabel(record) || record.spec_key;
      const statusOptions = PROCUREMENT_STATUSES.map(status =>
        `<option value="${escAttr(status)}"${status === record.status ? ' selected' : ''}>${esc(status)}</option>`
      ).join('');
      return `<tr data-spec-key="${escAttr(record.spec_key)}">
        <th scope="row">${esc(label)}</th>
        <td>${esc(record.planned_order_ft)}</td>
        <td>${registerInput(record, 'vendor')}</td>
        <td>${registerInput(record, 'quote_number')}</td>
        <td>${registerInput(record, 'quote_date', 'date')}</td>
        <td>${registerInput(record, 'need_by_date', 'date')}</td>
        <td>${registerInput(record, 'lead_time_weeks', 'number', 'min="0" step="any"')}</td>
        <td>${registerInput(record, 'po_number')}</td>
        <td>${registerInput(record, 'po_date', 'date')}</td>
        <td><select data-register-field="status" aria-label="${escAttr(`status for ${label}`)}">${statusOptions}</select></td>
        <td>${registerInput(record, 'promised_delivery_date', 'date')}</td>
        <td>${registerInput(record, 'actual_delivery_date', 'date')}</td>
        <td>${registerInput(record, 'ordered_quantity_ft', 'number', 'min="0" step="any"')}</td>
        <td>${registerInput(record, 'received_quantity_ft', 'number', 'min="0" step="any"')}</td>
        <td>${registerInput(record, 'received_date', 'date')}</td>
        <td>${registerInput(record, 'notes')}</td>
      </tr>`;
    }).join('');
    registerSection.hidden = false;
  }

  /** A value nobody entered is a flag beside the order, never part of what is ordered. */
  const given = (value, unit, name) => (value && value !== 'Unspecified' ? `${esc(value)}${unit}` : `<span class="not-set">${name} not set</span>`);

  function renderLineItems(lineItems) {
    if (!lineItems.length) {
      lineItemsTbody.innerHTML = '<tr><td colspan="16">No line items generated.</td></tr>';
      lineItemsSection.hidden = false;
      return;
    }

    lineItemsTbody.innerHTML = lineItems.map((lineItem, index) => {
      const tagCounts = new Map();
      lineItem.cuts.forEach(cut => {
        tagCounts.set(cut.cable_tag, (tagCounts.get(cut.cable_tag) ?? 0) + 1);
      });
      const cutsHtml = lineItem.cuts.map(cut =>
        `<li>${cut.pull_number ? `Pull #${esc(cut.pull_number)} · ` : ''}${esc(cut.cable_tag)}`
        + `${tagCounts.get(cut.cable_tag) > 1 ? ` · parallel ${esc(cut.parallel_run)}` : ''}`
        + ` · <span data-units-text="ft">${esc(cut.length_ft)} ft</span></li>`
      ).join('');
      const detailId = `cuts-${index + 1}`;
      const catalog = [lineItem.manufacturer, lineItem.model]
        .filter(value => value !== 'Unspecified')
        .join(' ') || 'Unspecified';
      return `<tr>
        <td title="${escAttr(lineItem.spec_key)}">${esc(specLabel(lineItem))}</td>
        <td>${esc(lineItem.cable_type)}</td>
        <td>${esc(lineItem.conductor_size)}</td>
        <td>${esc(lineItem.material)}</td>
        <td>${esc(lineItem.conductors)}</td>
        <td>${given(lineItem.cable_rating, ' V', 'voltage rating')}</td>
        <td>${given(lineItem.insulation_type, '', 'insulation')} ${given(lineItem.insulation_rating, ' °C', 'temperature rating')}</td>
        <td>${esc(catalog)}</td>
        <td>${esc(lineItem.cut_count)}</td>
        <td>${esc(lineItem.total_required_ft)}</td>
        <td>${esc(lineItem.selected_reel_size.name)}</td>
        <td>${esc(lineItem.num_reels)}</td>
        <td>${esc(lineItem.total_ordered_ft)}</td>
        <td>${esc(lineItem.waste_ft)}</td>
        <td${lineItem.waste_pct > HIGH_WASTE_PCT ? ' class="high-waste"' : ''}>${Math.round(lineItem.waste_pct)}%${lineItem.waste_pct > HIGH_WASTE_PCT ? ' (high)' : ''}</td>
        <td>
          <button type="button" class="btn btn-sm" aria-expanded="false"
            aria-controls="${escAttr(detailId)}" data-cut-toggle="${escAttr(detailId)}">Show</button>
          <ul id="${escAttr(detailId)}" class="cuts-list" hidden>${cutsHtml}</ul>
        </td>
      </tr>`;
    }).join('');

    lineItemsSection.hidden = false;
  }

  lineItemsTbody.addEventListener('click', event => {
    const button = event.target.closest('[data-cut-toggle]');
    if (!button) return;
    const detail = document.getElementById(button.dataset.cutToggle);
    if (!detail) return;
    const open = detail.hidden === false;
    detail.hidden = open;
    button.setAttribute('aria-expanded', String(!open));
    button.textContent = open ? 'Show' : 'Hide';
  });

  registerTbody.addEventListener('change', event => {
    const control = event.target.closest('[data-register-field]');
    const row = control?.closest('[data-spec-key]');
    if (!control || !row) return;
    const record = procurementRegister.find(item => item.spec_key === row.dataset.specKey);
    if (!record) return;
    const field = control.dataset.registerField;
    record[field] = control.type === 'number'
      ? (control.value === '' ? null : Math.max(0, Number(control.value) || 0))
      : control.value.trim();
    record.updated_at = new Date().toISOString();
    setProcurementRegister(procurementRegister);
  });

  function drawReels(all) {
    const { html, total, shown } = reelBarsHtml(lastReport, all);
    document.getElementById('reelBars').innerHTML = html;
    const button = document.getElementById('allReelsBtn');
    button.hidden = !all && shown === total;
    button.textContent = all ? 'Show the emptiest only' : `Show all ${total} reels`;
    button.onclick = () => drawReels(!all);
    document.getElementById('reelSection').hidden = false;
  }

  generateBtn.addEventListener('click', () => {
    noDataMsg.hidden = true;
    summarySection.hidden = true;
    lineItemsSection.hidden = true;
    coverageSection.hidden = true;
    routeQuantitySection.hidden = true;
    exportCsvBtn.disabled = true;
    lastReport = null;

    renderAnswer(document.getElementById('orderAnswer'), null);
    document.getElementById('reelSection').hidden = true;
    const routes = showBasis();
    const basis = basisNow();
    const typed = basis === 'typed' ? typedOrder(typedCuts()) : [];
    const cables = basis === 'typed' ? typed.map(item => item.cable) : getCables();
    const routeResults = basis === 'routes' ? routes?.rows : basis === 'schedule' ? scheduleLengths(cables) : typed.map(item => item.route);
    if (!routeResults?.length) {
      if (basis === 'typed') showFieldMessage(cutsBody.querySelector('[data-cut="length"]'), 'Enter a length for at least one cut.', { focus: true });
      else noDataMsg.hidden = false;
      return;
    }

    const toleranceInput = Number(document.getElementById('tolerancePct').value);
    const tolerancePct = Number.isFinite(toleranceInput) ? toleranceInput : 3;
    const report = calculateProcurement(routeResults, cables, {
      lengthsOnly: basis !== 'routes',
      tolerancePct,
      reelSizes: getSelectedReelSizes()
    });
    const routeQuantityLedger = basis !== 'routes' ? null : buildRouteQuantityLedger({
      routeResults,
      cables: getCables(),
      trays: getTrays(),
      conduits: getConduits(),
      ductbanks: getDuctbanks(),
      options: { traySupportSpacingFt: designLimits(getDesignBasis()).supportSpacingFt.value },
    });

    if (!report.lineItems.length) {
      noDataMsg.hidden = false;
      return;
    }

    lastReport = report;
    const listed = new Set(report.lineItems.flatMap(item => item.cuts.map(cut => cut.cable_tag)));
    const missed = basis === 'typed' ? [] : cables.map(cable => String(cable.tag ?? cable.name ?? '').trim()).filter(tag => tag && !listed.has(tag)).map(label => ({ label, reason: basis === 'routes' ? 'no route' : 'no length' }));
    renderAnswer(document.getElementById('orderAnswer'), describeOrder(report, { basis, missed, gaps: basis === 'typed' || !routes ? [] : lengthGaps(routes.rows, getCables()) }));
    drawReels(false);
    if (basis === 'typed') {
      // Cuts typed here belong to no project, so nothing of them is stored.
      renderSummary(report.summary);
      renderLineItems(report.lineItems);
      registerSection.hidden = true;
      exportCsvBtn.disabled = false;
      return;
    }
    procurementRegister = reconcileProcurementRegister(report.lineItems, procurementRegister);
    setProcurementRegister(procurementRegister);
    upsertDeliverableArtifact(normalizeDeliverableArtifact({
      id: 'procurement-schedule-current',
      type: 'procurement-schedule',
      title: 'Current Cable Procurement Schedule',
      revision: 'current',
      status: 'draft',
      sourceFingerprint: getProjectInputFingerprint(),
      sourcePage: 'procurementschedule.html',
      includedSections: ['procurement'],
      summary: {
        lineItems: report.summary.total_line_items,
        cuts: report.summary.total_cut_count,
        requiredFt: report.summary.total_required_ft,
        orderedFt: report.summary.total_ordered_ft,
        wasteFt: report.summary.total_waste_ft,
        procurementReady: report.coverage.procurement_ready,
        lengthBasis: basis,
        ...(routeQuantityLedger ? {
          routeQuantityStatus: routeQuantityLedger.status,
          routeQuantitySignature: routeQuantityLedger.signature,
          routeQuantityBlockers: routeQuantityLedger.blockingIssues.length,
        } : {}),
      },
    }));
    renderSummary(report.summary);
    renderCoverage(report);
    if (routeQuantityLedger) renderRouteQuantityLedger(routeQuantityLedger);
    renderLineItems(report.lineItems);
    renderRegister();
    exportCsvBtn.disabled = false;
  });

  exportCsvBtn.addEventListener('click', () => {
    if (!lastReport) return;
    const csv = exportProcurementCSV(lastReport, procurementRegister);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'procurement_schedule.csv';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  });

  renderRegister();
});
