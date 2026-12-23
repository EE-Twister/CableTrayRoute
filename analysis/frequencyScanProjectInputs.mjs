import { buildLoadFlowModel, busesFromSupply } from './loadFlowModel.js';
import { fingerprintStudySource } from './studyResultReadiness.mjs';
import { resolveSystemFrequencyHz } from './systemFrequency.mjs';
import { isSwitchOpen } from './switchState.mjs';
import { isCapacitorBank, nearestNodes, readCapacitorBank } from './drawnCapacitors.mjs';

function finite(...values) {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

const round2 = value => Math.round(value * 100) / 100;

function componentsFrom(oneLine = {}) {
  return (Array.isArray(oneLine.sheets) ? oneLine.sheets : [])
    .flatMap(sheet => Array.isArray(sheet?.components) ? sheet.components : []);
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

  const baseFreqHz = resolveSystemFrequencyHz(components, options);
  const capacitorBanks = [];
  const filters = [];
  const bankWarnings = [];
  const kvOf = new Map(model.buses.map(bus => [bus.id, finite(bus.baseKV)]));
  const busOf = nearestNodes(components, kvOf.keys());
  components.filter(isCapacitorBank).forEach(component => {
    const busKv = kvOf.get(busOf.get(component.id)) || systemKv;
    const { label, kvar, reactorPct, detuned, problem } = readCapacitorBank(component, { busKv, frequencyHz: baseFreqHz });
    if (isSwitchOpen(component)) { bankWarnings.push(`${label} is switched off, so it was left out.`); return; }
    if (systemKv > 0 && Math.abs(busKv / systemKv - 1) > 0.1) bankWarnings.push(`${label} is on ${busKv} kV, not on the ${systemKv} kV of the scanned bus. Remove it, or scan its own bus.`);
    if (problem) bankWarnings.push(`${label} ${problem}. Check its size and reactor before you run the scan.`);
    if (kvar === null) return;
    if (detuned) filters.push({ reactorPct: reactorPct === null ? null : round2(reactorPct), kvar: round2(kvar), label });
    else capacitorBanks.push({ kvar: round2(kvar), label });
  });

  const warnings = [];
  if (!(systemKv > 0)) warnings.push('No valid One-Line bus voltage was found.');
  if (!(scMva > 0)) warnings.push(shortCircuitAssessment && shortCircuitAssessment.eligible !== true
    ? 'Saved Short Circuit result is not eligible for this scenario; rerun it or provide independent short-circuit MVA.'
    : 'Run Short Circuit or provide short-circuit MVA at the scanned bus.');
  if (!capacitorBanks.length && !filters.length) warnings.push('No capacitor banks or detuned filters were found.');
  warnings.push(...bankWarnings);
  if (scMva > 0 && !atBus) warnings.push('The saved fault level names no bus. Check that it is the one at this bus.');

  return {
    inputs: {
      baseFreqHz,
      systemKv,
      scMva,
      xrRatio,
      capacitorBanks,
      filters,
      // The fault level is the one at the scanned bus, so it holds every cable ahead of it. The cables after
      // the bus feed loads. Neither is between the source and the bus.
      cables: [],
      harmonicRange: { min: 1, max: 50 },
    },
    ready: systemKv > 0 && scMva > 0,
    warnings,
    sourceStudyKey: shortCircuitKey || null,
    sourceFingerprint: fingerprintStudySource({ oneLine, shortCircuit, cableSchedule: Array.isArray(cableSchedule) ? cableSchedule : [] }),
  };
}
