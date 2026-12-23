import { buildLoadFlowModel, busesFromSupply } from './loadFlowModel.js';
import { fingerprintStudySource } from './studyResultReadiness.mjs';
import { resolveSystemFrequencyHz } from './systemFrequency.mjs';
import { cableLengthFt, drawnSymbolLengthFt } from '../utils/cableLength.mjs';

function finite(...values) {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function componentsFrom(oneLine = {}) {
  return (Array.isArray(oneLine.sheets) ? oneLine.sheets : [])
    .flatMap(sheet => Array.isArray(sheet?.components) ? sheet.components : []);
}

function propsOf(component = {}) {
  return { ...component, ...(component.parameters || {}), ...(component.props || {}) };
}

function labelOf(component, index) {
  const props = propsOf(component);
  return props.tag || props.ref || props.name || props.label || component.id || `Item ${index + 1}`;
}

function findFirstNumber(value, keys, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return null;
  seen.add(value);
  for (const key of keys) {
    const number = finite(value[key]);
    if (number !== null && number > 0) return number;
  }
  for (const child of Object.values(value)) {
    const found = findFirstNumber(child, keys, seen);
    if (found !== null) return found;
  }
  return null;
}

export function buildFrequencyScanProjectInputs(oneLine = {}, studies = {}, cableSchedule = [], options = {}) {
  const model = buildLoadFlowModel(oneLine);
  const components = componentsFrom(oneLine);
  const scannedBus = busesFromSupply(model.buses).supplyBus ?? model.buses[0];
  const systemKv = finite(scannedBus?.baseKV);
  const scAssessment = options.studyAssessments?.shortCircuit;
  const iecAssessment = options.studyAssessments?.iec60909;
  const shortCircuitReady = studies.shortCircuit
    && (!scAssessment || scAssessment.eligible === true);
  const iecReady = studies.iec60909
    && (!iecAssessment || iecAssessment.eligible === true);
  const shortCircuitKey = shortCircuitReady ? 'shortCircuit' : iecReady ? 'iec60909' : '';
  const rawShortCircuit = shortCircuitKey ? studies[shortCircuitKey] || {} : {};
  const shortCircuitAssessment = shortCircuitKey ? options.studyAssessments?.[shortCircuitKey] : null;
  const shortCircuit = !shortCircuitAssessment || shortCircuitAssessment.eligible === true
    ? rawShortCircuit : {};
  // The level at the scanned bus. A search finds whichever bus was drawn first, so it is only for older and
  // imported results that name no bus.
  const atBus = shortCircuit[scannedBus?.id]
    ?? [shortCircuit.buses, shortCircuit.results].flatMap(rows => (Array.isArray(rows) ? rows : [])).find(row => row?.id === scannedBus?.id);
  const faultFields = ['availableFaultKa', 'availableFaultKA', 'faultCurrentKA', 'faultKa', 'ikssKA', 'ikKA', 'threePhaseKA'];
  const faultKa = findFirstNumber(atBus, faultFields) || findFirstNumber(shortCircuit, faultFields);
  const directScMva = findFirstNumber(shortCircuit, ['scMva', 'shortCircuitMva', 'faultMva', 'faultMVA']);
  const scMva = directScMva || (systemKv > 0 && faultKa > 0 ? Math.sqrt(3) * systemKv * faultKa : null);
  const xrFields = ['xrRatio', 'xOverR', 'x_r_ratio', 'asymXR'];
  const xrRatio = findFirstNumber(atBus, xrFields) || findFirstNumber(shortCircuit, xrFields) || 10;

  const capacitorBanks = [];
  const filters = [];
  components.forEach((component, index) => {
    const props = propsOf(component);
    const kind = `${component.type || ''} ${component.subtype || ''}`.toLowerCase();
    if (!kind.includes('capacitor')) return;
    const kvar = finite(props.rated_kvar, props.kvar, props.kVAr);
    if (!(kvar > 0)) return;
    const label = labelOf(component, index);
    const explicitReactorPct = finite(props.reactor_percent, props.reactor_pct, props.detuning_percent);
    const detunedHz = finite(props.detuned_hz, props.tuning_hz);
    const reactorPct = explicitReactorPct || (detunedHz > 0 ? 100 * Math.pow(60 / detunedHz, 2) : null);
    if (props.detuned === true || reactorPct > 0) filters.push({ reactorPct, kvar, label });
    else capacitorBanks.push({ kvar, label });
  });

  const scheduleRows = Array.isArray(cableSchedule) ? cableSchedule : [];
  const rawCables = components.filter(component => `${component.type || ''} ${component.subtype || ''}`.toLowerCase().includes('cable'));
  const cableRows = scheduleRows.length ? scheduleRows : rawCables;
  const cables = cableRows.map((component, index) => {
    const props = propsOf(component);
    const lengthFt = scheduleRows.length ? cableLengthFt(component) : drawnSymbolLengthFt(props);
    return {
      rOhmPerKft: finite(props.r_ohm_per_kft, props.rOhmPerKft, props.resistance_ohm_per_kft),
      xOhmPerKft: finite(props.x_ohm_per_kft, props.xOhmPerKft, props.reactance_ohm_per_kft, 0) || 0,
      lengthKft: lengthFt > 0 ? lengthFt / 1000 : null,
      label: labelOf(component, index),
    };
  }).filter(cable => Number.isFinite(cable.rOhmPerKft) && cable.rOhmPerKft >= 0 && cable.lengthKft > 0);

  const warnings = [];
  if (!(systemKv > 0)) warnings.push('No valid One-Line bus voltage was found.');
  if (!(scMva > 0)) warnings.push(shortCircuitAssessment && shortCircuitAssessment.eligible !== true
    ? 'Saved Short Circuit result is not eligible for this scenario; rerun it or provide independent short-circuit MVA.'
    : 'Run Short Circuit or provide short-circuit MVA at the scanned bus.');
  if (!capacitorBanks.length && !filters.length) warnings.push('No capacitor banks or detuned filters were found.');
  if (!cables.length) warnings.push('No cable rows with R and length were found; the scan will use source impedance only.');

  return {
    inputs: {
      baseFreqHz: resolveSystemFrequencyHz(components, options),
      systemKv,
      scMva,
      xrRatio,
      capacitorBanks,
      filters,
      cables,
      harmonicRange: { min: 1, max: 50 },
    },
    ready: systemKv > 0 && scMva > 0,
    warnings,
    sourceStudyKey: shortCircuitKey || null,
    sourceFingerprint: fingerprintStudySource({ oneLine, shortCircuit, cableSchedule: scheduleRows }),
  };
}
