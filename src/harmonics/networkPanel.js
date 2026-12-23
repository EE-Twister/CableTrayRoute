/** harmonics.html: distortion on the drawn network. It runs when the page opens, and again with the demand current that is typed. */
import { withUnit } from '../../analysis/answerModel.mjs';
import { busesWorstFirst } from '../../analysis/answers/harmonicsAnswer.mjs';
import { voltageDistortionLimits } from '../../analysis/harmonicLimits.mjs';
import { runHarmonics } from '../../analysis/harmonics.js';
import { drawnSupplyAt } from '../../analysis/drawnSupply.mjs';
import { hasValue } from '../../analysis/valueRecord.mjs';
import { assertStudyRunContextCurrent, captureStudyRunContext, getOneLine, getStudies, getStudyDependencySnapshots, getStudyProvenance, keepSavedState, saveStudyResult } from '../../dataStore.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { clearFieldMessage, showFieldMessage } from '../components/fieldMessage.js';
import { barChartHtml, statusLegendHtml } from '../components/resultViz.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { readProjectValues } from '../projectValues.js';
import { spectrumModel } from '../quality/spectrumChart.mjs';
import { goToField, showStudyAnswer } from '../quality/studyAnswer.mjs';

const loadNetworkHarmonics = () => import('../harmonicNetwork.lazy.js');
const byId = id => document.getElementById(id);
const metric = (value, digits = 2, suffix = '') => (Number.isFinite(value) ? `${Number(value).toFixed(digits)}${suffix}` : 'Not evaluated');
const BUSES_SHOWN = 25;

/**
 * The network study. A supply bus without a fault level on the drawing gets the one of the saved Short Circuit study,
 * without the running motors. Where there is none that still counts, it gets the one typed at the utility source that
 * feeds the bus directly. The result says which.
 */
function runNetwork(runNetworkHarmonics, options = {}) {
  const network = runNetworkHarmonics(options);
  if (network.calculationStatus !== 'unsupported' || !/PCC source impedance/.test(network.requiredInputs?.[0] || '')) return network;
  const { supplyMva, supplyXr: xrRatio } = readProjectValues().location(network.topology?.pccBusId);
  if (!hasValue(supplyMva)) {
    const components = (getOneLine()?.sheets || []).flatMap(sheet => sheet?.components || []);
    const drawn = drawnSupplyAt(components, network.topology?.pccBusId);
    if (!drawn) return { ...network, faultLevelReason: supplyMva?.detail || '' };
    const faultLevel = { mva: drawn.mva, xrRatio: drawn.xrRatio ?? 10, xrAssumed: drawn.xrRatio === null, source: `${drawn.name} on the One-Line` };
    return { ...runNetworkHarmonics({ ...options, shortCircuitMva: faultLevel.mva, xrRatio: faultLevel.xrRatio }), faultLevel };
  }
  const faultLevel = { mva: supplyMva.value, xrRatio: hasValue(xrRatio) ? xrRatio.value : 10, xrAssumed: !hasValue(xrRatio), source: supplyMva.source };
  return { ...runNetworkHarmonics({ ...options, shortCircuitMva: faultLevel.mva, xrRatio: faultLevel.xrRatio }), faultLevel };
}

/** The study whose fault level was used, so that a new run of it puts this result out of date. */
const dependenciesOf = network => {
  const key = { 'Short Circuit': 'shortCircuit', 'IEC 60909': 'iec60909' }[network.faultLevel?.source];
  return key ? { dependencies: getStudyDependencySnapshots('harmonicNetwork', getStudies(), getStudyProvenance(), [key]) } : {};
};

async function runBoth() {
  const sourceRunContext = captureStudyRunContext('harmonics', {
    inputs: getOneLine(), options: {},
    assumptions: ['Harmonic source and impedance results are evaluated from the active One-Line model.'],
  });
  const sources = runHarmonics();
  const { runNetworkHarmonics } = await loadNetworkHarmonics();
  // The demand current typed here earlier still counts. Without it this run would put "not evaluated" over a saved TDD.
  const typedDemand = Number(getStudyProvenance().harmonicNetwork?.optionsSnapshot?.maximumDemandCurrentA);
  const options = typedDemand > 0 ? { maximumDemandCurrentA: typedDemand } : {};
  const network = runNetwork(runNetworkHarmonics, options);
  const networkRunContext = captureStudyRunContext('harmonicNetwork', {
    inputs: getOneLine(), options, ...dependenciesOf(network),
    assumptions: ['Network harmonic results use the same active One-Line topology and source data.'],
  });
  assertStudyRunContextCurrent(sourceRunContext);
  assertStudyRunContextCurrent(networkRunContext);
  // The page runs these itself each time it opens, so they are not an edit.
  keepSavedState(() => {
    saveStudyResult('harmonics', sources, sourceRunContext);
    saveStudyResult('harmonicNetwork', network, networkRunContext);
  });
  return { sources, network, runNetworkHarmonics };
}

/** Bars of the buses against their limit, or of the single sources when the drawing can't be modeled as a network. */
function showBars(network, sources) {
  const host = byId('harmonics-chart');
  const buses = busesWorstFirst(network).filter(bus => Number.isFinite(bus.voltageThdPct));
  const usesBuses = network?.topology?.sourceCount > 0 && buses.length > 0;
  const rows = usesBuses
    ? buses.slice(0, BUSES_SHOWN).map(bus => ({ label: bus.label || bus.id, value: bus.voltageThdPct, limit: bus.voltageLimitPct, status: bus.voltageThdPct > bus.voltageLimitPct ? 'fail' : bus.voltageThdPct > bus.voltageLimitPct * 0.8 ? 'warn' : 'pass', valueText: withUnit(bus.voltageThdPct, '%', 2) }))
    : Object.entries(sources || {}).map(([id, item]) => (Number.isFinite(item.vthd)
      ? { label: id, value: item.vthd, limit: item.limit, status: item.vthd > item.limit ? 'fail' : item.vthd > item.limit * 0.8 ? 'warn' : 'pass', valueText: withUnit(item.vthd, '%', 2) }
      : { label: id, value: null, missing: true, status: 'na', note: `Not checked: ${item.requiredInputs?.[0] || 'no fault level'}` }));
  host.hidden = !rows.length;
  host.innerHTML = rows.length ? `<h3 class="study-chart__title">${usesBuses ? 'Voltage distortion at each bus, worst first' : 'Voltage distortion from each source alone'}</h3>
    ${barChartHtml(rows, { unit: '%', ariaLabel: 'Voltage distortion against its limit' })}
    ${statusLegendHtml(rows.some(row => row.missing) ? ['pass', 'warn', 'fail', 'na'] : undefined)}
    <p class="field-hint">The upright line on each bar is the limit of IEEE 519 for that voltage.${buses.length > BUSES_SHOWN && usesBuses ? ` The worst ${BUSES_SHOWN} of ${buses.length} buses are drawn. The table has all of them.` : ''}</p>` : '';
}

let spectrum = null;
/** The orders at one bus, each against the limit for a single order. */
function showSpectrum(network) {
  const section = byId('harmonic-spectrum');
  const picker = byId('harmonic-spectrum-bus');
  const buses = busesWorstFirst(network).filter(bus => Object.keys(bus.harmonics || {}).length);
  section.hidden = !buses.length;
  if (!buses.length) return;
  const picked = picker.value;
  picker.innerHTML = buses.map(bus => `<option value="${escapeHtml(bus.id)}">${escapeHtml(bus.label || bus.id)}: ${withUnit(bus.voltageThdPct, '%', 2)}</option>`).join('');
  if (buses.some(bus => bus.id === picked)) picker.value = picked;
  const draw = () => {
    const bus = buses.find(item => item.id === picker.value) || buses[0];
    const orders = Object.entries(bus.harmonics).map(([order, item]) => ({ order: Number(order), pct: item.voltagePct }));
    const model = spectrumModel(orders, voltageDistortionLimits(bus.baseKV).individual, `Voltage distortion by order at ${bus.label || bus.id}`);
    if (spectrum) spectrum.update(model); else spectrum = mountChart(byId('harmonic-spectrum-chart'), model);
  };
  picker.onchange = draw;
  draw();
}

function showTable(network) {
  const filter = byId('harmonic-bus-filter');
  const status = byId('harmonic-bus-status');
  const tbody = byId('harmonic-bus-results');
  const branchByBus = new Map(Object.values(network.branches || {}).map(branch => [branch.toBusId, branch]));
  const buses = busesWorstFirst(network);
  byId('harmonic-bus-details').hidden = !buses.length;
  const renderRows = () => {
    const query = filter.value.trim().toLowerCase();
    const matches = buses.filter(bus => !query || String(bus.id).toLowerCase().includes(query) || String(bus.label || '').toLowerCase().includes(query));
    const visible = matches.slice(0, 100);
    status.textContent = `Showing ${visible.length} of ${matches.length} matching buses (${buses.length} total).`;
    if (!visible.length) {
      tbody.innerHTML = '<tr><td colspan="8">No buses match the current search.</td></tr>';
      return;
    }
    tbody.innerHTML = visible.map(bus => {
      const branch = branchByBus.get(bus.id);
      const rows = Object.entries(bus.harmonics || {}).map(([order, harmonic]) => `<tr><td>${escapeHtml(order)}</td><td>${metric(harmonic.voltageV, 3, ' V')}</td><td>${metric(harmonic.voltagePct, 3, '%')}</td><td>${metric(harmonic.currentA, 3, ' A')}</td><td>${metric(branch?.harmonics?.[order]?.currentA, 3, ' A')}</td></tr>`).join('');
      return `<tr>
        <td><strong>${escapeHtml(bus.label || bus.id)}</strong><br><small>${escapeHtml(bus.id)}</small></td>
        <td>${metric(bus.voltageThdPct, 2, '%')}</td><td>${metric(bus.voltageLimitPct, 2, '%')}</td>
        <td>${metric(bus.harmonicCurrentRmsA, 2, ' A')}</td><td>${metric(bus.currentThdPct, 2, '%')}</td>
        <td>${bus.dominantOrder ? escapeHtml(bus.dominantOrder) : 'None'}</td>
        <td>${escapeHtml((bus.localSourceIds || []).join(', ') || 'None')}</td>
        <td>${rows ? `<details><summary>View</summary><table class="data-table"><thead><tr><th>Order</th><th>Bus V</th><th>Bus V%</th><th>Bus I</th><th>Feeder I</th></tr></thead><tbody>${rows}</tbody></table></details>` : 'No injected orders'}</td>
      </tr>`;
    }).join('');
  };
  filter.oninput = renderRows;
  renderRows();
}

function showNetwork(network, sources, runNetworkHarmonics) {
  const demand = byId('harmonic-max-demand');
  const pcc = network?.pcc || {};
  if (!demand.value && Number.isFinite(pcc.maximumDemandCurrentA)) demand.value = pcc.maximumDemandCurrentA;
  byId('harmonic-network-summary').innerHTML = '<div id="harmonic-network-answer"></div>';
  showStudyAnswer(byId('harmonic-network-answer'), 'harmonicNetwork', network, { onAction: () => goToField('harmonic-max-demand') });
  showBars(network, sources);
  showSpectrum(network);
  showTable(network || {});
  byId('harmonic-network-rerun').onclick = () => {
    clearFieldMessage(demand);
    const maximumDemandCurrentA = Number(demand.value);
    if (!(maximumDemandCurrentA >= 0)) { showFieldMessage(demand, 'Enter the demand current in A, or leave it blank.', { focus: true }); return; }
    const next = runNetwork(runNetworkHarmonics, { maximumDemandCurrentA: maximumDemandCurrentA > 0 ? maximumDemandCurrentA : undefined });
    try {
      saveStudyResult('harmonicNetwork', next, captureStudyRunContext('harmonicNetwork', { inputs: { maximumDemandCurrentA }, options: { maximumDemandCurrentA }, ...dependenciesOf(next) }));
    } catch (error) {
      console.warn('[harmonics] network result was not persisted:', error?.message || error);
    }
    showNetwork(next, sources, runNetworkHarmonics);
  };
}

if (typeof document !== 'undefined' && byId('harmonic-network-summary')) {
  runBoth().then(({ sources, network, runNetworkHarmonics }) => showNetwork(network, sources, runNetworkHarmonics))
    .catch(error => console.warn('[harmonics] network initialization skipped:', error?.message || error));
}
