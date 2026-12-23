// @ts-check
/**
 * The two or three numbers that tell one case of a study from another, read
 * from the result as each study page saves it. Used beside a case's name, in
 * the side-by-side table, and in the report.
 *
 * A value a result does not hold is left out, never guessed. A pass or fail is
 * repeated only when the study itself worked it out.
 */
import { testedRackMinutes } from './answers/bessHazardAnswer.mjs';
import { withCheckedBank } from './batteryScreen.mjs';
import { withCheckedOutput } from './heatTraceSizing.mjs';
import { sdcName } from './seismicBracing.mjs';

/** @typedef {{label: string, value: number|string, unit?: string, warn?: boolean}} KeyResult */

const isNumber = value => typeof value === 'number' && Number.isFinite(value);
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** @returns {KeyResult|null} */
const number = (label, value, unit = '') => (isNumber(value) ? { label, value, unit } : null);
/** @returns {KeyResult|null} */
const words = (label, value) => (value === undefined || value === null || value === '' ? null : { label, value: String(value) });
/** @returns {KeyResult|null} */
const verdict = (label, pass, yes = 'Pass', no = 'Fail') => (typeof pass === 'boolean' ? { label, value: pass ? yes : no, warn: !pass } : null);

/** The records of a result that is a map by bus or component. */
const records = result => (isRecord(result) ? Object.entries(result).filter(([key, value]) => !key.startsWith('_') && isRecord(value)) : []);
const nameOf = (id, record) => record.equipmentTag || record.tag || record.displayLabel || record.label || record.name || record.id || id;

/** The highest or lowest of a value over a map or a list, with where it is. @returns {KeyResult[]} */
function extreme(label, entries, field, unit, lowest = false) {
  const found = entries.filter(([, record]) => isNumber(record?.[field]));
  if (!found.length) return [];
  const [id, record] = found.reduce((best, entry) => ((lowest ? entry[1][field] < best[1][field] : entry[1][field] > best[1][field]) ? entry : best));
  return [{ label, value: record[field], unit }, { label: `${label}, where`, value: String(nameOf(id, record)) }];
}
const listed = list => (Array.isArray(list) ? list.filter(isRecord).map((record, index) => [String(index + 1), record]) : []);

const faults = result => {
  const entries = records(result);
  return [...extreme('Highest three-phase fault', entries, 'threePhaseKA', 'kA'), ...extreme('Lowest three-phase fault', entries, 'threePhaseKA', 'kA', true).slice(0, 1)];
};

/** Of the structural pages: the value of the one tray, or the worst of the schedule. @param {any} r @param {string} field */
const everyTray = (r, field) => (r.mode === 'schedule' ? r.trays || [] : [r]).map((/** @type {any} */ row) => row?.[field]).filter(isNumber);
/** @param {any} r @param {string} field */
const highest = (r, field) => (everyTray(r, field).length ? Math.max(...everyTray(r, field)) : null);
/** @param {any} r @param {string} field */
const lowest = (r, field) => (everyTray(r, field).length ? Math.min(...everyTray(r, field)) : null);
/** @param {number | null} ratio */
const percentOf = ratio => (isNumber(ratio) ? /** @type {number} */ (ratio) * 100 : null);

/** @type {Record<string, (result: any) => (KeyResult|null)[]>} */
const READERS = {
  generatorSizing: r => [number('Generator size', r.exceedsCatalog ? null : r.selectedSizeKw, 'kW'), number('Required', r.requiredKw, 'kW'), number('Voltage dip', r.voltageDip?.dipPct, '%'), number('Fuel runtime', r.fuelRuntime?.runtimeHours, 'h')],
  batterySizing: r => {
    const checked = withCheckedBank(r);
    return [number('Battery bank', r.exceedsStandard ? null : checked.selectedBankKwh, 'kWh'), number('Required energy', checked.kwhFinal, 'kWh'), number('UPS size', r.standardKva, 'kVA'), number('Runtime', r.runtimeHours, 'h')];
  },
  bessHazard: r => [number('Rated energy', r.ratedKwh, 'kWh'), number('Vent area needed', r.ventArea?.ventAreaM2, 'm²'), number('Tested spread through a rack', testedRackMinutes(r.propagation), 'min')],
  busDuctSizing: r => [number('Bus duct rating', r.selectedBusway?.rating, 'A'), number('Ampacity after derating', r.ampacity?.deratedAmpacity, 'A'), number('Utilization', r.ampacity?.utilizationPct, '%'), number('Voltage drop', r.voltageDrop?.vdPercent, '%'), verdict('Support span', r.faultStress?.spanPass)],
  capacitorBank: r => [number('Capacitor bank', r.bankSelection?.exceedsCatalog ? null : r.bankSize, 'kVAR'), number('Required', r.kvarRequired, 'kVAR'), number('Power factor after', r.achievedPf), number('Resonance at harmonic', r.resonance?.harmonicOrder)],
  cathodicProtection: r => [number('Protection current', r.requiredCurrentA, 'A'), number('Predicted life', r.predictedLifeYears, 'years'), number('Least anode mass', r.minimumAnodeMassKg, 'kg')],
  conduitBendSchedule: r => [number('Runs', r.summary?.totalRuns), number('Bends', r.summary?.totalBends), number('Runs over the bend limit', r.summary?.violationCount)],
  cyberCompliance: r => [number('Assets', r.summary?.assets), number('Assets with gaps', r.summary?.assetsWithGaps), number('Open gaps', r.summary?.gap)],
  dcShortCircuit: r => [number('Bolted fault current', r.result?.faultCurrent?.boltedFaultCurrentA, 'A'), number('Time constant', r.result?.faultCurrent?.timeConstantMs, 'ms'), number('Incident energy', r.result?.arcFlash?.incidentEnergyCalCm2, 'cal/cm²')],
  derInterconnect: r => [verdict('All checks', r.result?.overall_pass), number('Voltage change', r.result?.pcc_voltage?.delta_v_pct, '%'), number('Total fault current', r.result?.fault_impact?.total_fault_kA, 'kA'), number('Harmonic distortion', r.result?.harmonics?.thd_pct, '%')],
  differentialProtection: r => [typeof r.tripResult?.trip === 'boolean' ? words('Relay', r.tripResult.trip ? 'Trips' : 'Does not trip') : null, number('Operating current', r.currents?.iOp, 'pu'), number('Pickup there', r.tripResult?.threshold, 'pu'), number('CT mismatch', r.ctMismatch?.mismatchPct, '%')],
  dissimilarMetals: r => [words('Corrosion severity', r.severity), number('Corrosion rate', r.corrosionRateMmYear, 'mm/year'), number('Estimated life', r.estimatedLifeYears, 'years')],
  frequencyScan: r => [number('Resonances found', r.resonances?.length), ...extreme('Strongest resonance', listed(r.resonances).map(([id, record]) => [id, { ...record, label: `harmonic ${record.h}` }]), 'zMagOhm', 'ohm')],
  harmonicScan: r => [number('Resonances found', r.results?.resonances?.length), number('Banks', r.params?.capacitorBanks?.length)],
  harmonics: r => [...extreme('Highest voltage distortion', records(r), 'vthd', '%'), ...extreme('Highest current distortion', records(r), 'ithd', '%')],
  harmonicNetwork: r => [number('Voltage distortion at the supply', r.pcc?.voltageThdPct, '%'), number('Limit there', r.pcc?.voltageLimitPct, '%')],
  hazAreaClassification: r => [number('Areas', r.summary?.totalAreas), number('Equipment', r.summary?.totalEquipment), number('Not suitable', r.summary?.failCount), number('Not fully checked', r.summary?.incompleteCount)],
  heatTraceSizing: r => {
    const checked = withCheckedOutput(r);
    return [number('Heat needed', r.requiredWPerFt, 'W/ft'), number('Installed', checked.installedWPerFt, 'W/ft'), number('Installed load', checked.installedTotalWatts, 'W')];
  },
  heatTraceSizingCircuits: r => [number('Saved circuits', Array.isArray(r) ? r.length : null)],
  ibr: r => [number('PV output', r.pvResult?.pAC_kW, 'kW'), number('BESS output', r.bessResult?.pAC_kW, 'kW')],
  iec60287: r => [number('Rated current', r.I_rated, 'A'), number('Conductor size', r.sizeMm2, 'mm²'), number('Before grouping', r.I_base, 'A')],
  cableThermalDetailed: r => [number('Rated current', r.ampacityA, 'A')],
  cableThermalEnvironment: r => [words('Best installation', caseLabel(r, r.comparison?.bestCase)), ...extreme('Lowest ampacity', listed(r.cases), 'deratedAmpacity_A', 'A', true)],
  insulationCoordination: r => [number('Impulse level (BIL)', r.liResult?.selectedBilKv, 'kV'), number('Lightning margin at the equipment', r.liResult?.equipmentKvPeak ? r.liResult.protectiveMargin?.marginPct : null, '%'), number('Power frequency withstand', r.tovResult?.selectedPfwvKv, 'kV')],
  lighting: r => [number('Average light', r.lumenMethod?.avgFc, 'fc'), number('Least light', r.pointGrid?.minFc, 'fc'), number('Fixtures', r._inputs?.numFixtures)],
  lightningProtection: r => [words('Protection level', r.lpl?.level), typeof r.lpl?.required === 'boolean' ? words('Protection needed', r.lpl.required ? 'Yes' : 'No') : null, number('Expected strikes', r.expectedStrikesPerYear, 'per year')],
  optimalPowerFlow: r => [number('Cost', r.totalCostPerHr, '$/h'), number('Generation', r.totalGenMW, 'MW'), typeof r.feasible === 'boolean' ? { label: 'Demand met', value: r.feasible ? 'Yes' : 'No', warn: !r.feasible } : null],
  sagTension: r => [number('Largest sag', r.longTerm?.sagFt ?? r.maximumSag?.sagFt ?? r.designSagFt, 'ft'), number('Tension', r.designTensionLb, 'lb'), number('Ruling span', r.rulingSpan, 'ft')],
  substationLayout: r => [number('Equipment', r.equipmentCount), number('Site width', r.siteBoundary?.width, 'ft'), number('Site depth', r.siteBoundary?.height, 'ft')],
  demandSchedule: r => [number('Demand', r.summary?.totalDemandKva, 'kVA'), number('Running load', r.summary?.totalConnectedKva, 'kVA'), number('Service voltage', r.service?.voltageV, 'V')],
  sustainabilityFootprint: r => [number('Total footprint', r._result?.totalTonnes, 't CO₂e'), number('Materials', r._result?.embodied?.totalKg, 'kg CO₂e'), number('Project life', r._result?.projectLifeYears, 'years')],
  transientStability: r => [verdict('Rotor', r.simulation?.stable, 'Stable', 'Unstable'), number('Largest rotor angle', r.simulation?.deltaMax_deg, '°'), number('Clearing time', r.inputs?.t_clear, 's'), number('Critical clearing time', r.cct?.cct_s, 's')],
  windLoad: r => [number('Sideways wind load', highest(r, 'windForce_per_ft'), 'lb/ft')],
  seismicBracing: r => [number('Sideways earthquake load', highest(r, 'lateralForce'), 'lb/ft'), words('Seismic design category', r.sdc && sdcName(r.sdc))],
  supportSpan: r => [number('Longest span', lowest(r, 'maxSpan'), 'ft'), number('Share of the rating', percentOf(highest(r, 'utilizationRatio')), '%')],
  structuralCombinations: r => [number('Largest load', r.governingResultant?.demand_lbs_ft ?? highest(r, 'resultant_lbs_ft'), 'lb/ft'), number('Share of the capacity', percentOf(r.capacityCheck ? Math.max(...[r.capacityCheck.verticalUtilization, r.capacityCheck.lateralUtilization].filter(isNumber)) : highest(r, 'utilization')), '%')],
  voltageFlicker: r => [number('Worst short-term flicker (Pst)', r.worstPst), number('Long-term flicker (Plt)', r.plt), number('Load steps', r.loadStepResults?.length)],
  voltageStability: r => [number('Load margin', r.summary?.loadabilityMarginPct, '%'), number('Operating load', r.summary?.operatingLoadMW, 'MW'), number('Reactive margin', r.summary?.reactiveMarginMvar, 'MVAR')],
  loadFlow: r => [...extreme('Lowest bus voltage', listed(r.buses), 'Vm', 'pu', true), number('Losses', r.losses?.P, 'kW')],
  voltageDropStudy: r => [number('Largest cable drop', r.summary?.maxDropPct, '%'), number('Largest drop from the source', r.summary?.maxCombinedDropPct, '%'), number('Cables over the limit', r.summary?.fail), number('Cables checked', r.summary?.evaluated)],
  shortCircuit: faults,
  iec60909: faults,
  arcFlash: r => extreme('Highest incident energy', records(r), 'incidentEnergy', 'cal/cm²'),
  contingency: r => [number('Outages checked', r.contingencies?.length), number('Outages with a problem', r.summary?.criticalContingencies), number('Values out of range', r.summary?.totalViolations)],
  motorStart: r => extreme('Largest voltage dip', Array.isArray(r?.results) ? listed(r.results) : records(r), 'voltageSagPct', '%'),
  reliability: r => [number('Energy not supplied', r.eensKwh, 'kWh/year'), number('Outage', r.serviceInterruptionHours, 'h/year')],
  quasiDynamic: r => [number('Energy lost', r.totalEnergyLossKwh, 'kWh'), number('Times a voltage was out of range', isNumber(r.overVoltageCount) || isNumber(r.underVoltageCount) ? (r.overVoltageCount || 0) + (r.underVoltageCount || 0) : null)],
  probabilisticLoadFlow: r => [number('Chance of a voltage out of range', isNumber(r.probabilityOfViolation) ? r.probabilityOfViolation * 100 : null, '%'), number('Average loss', r.lossStats?.mean, 'kW')]
};

function caseLabel(result, installation) {
  return (Array.isArray(result?.cases) ? result.cases : []).find(entry => entry?.installation === installation)?.label || null;
}

/** The studies that have a reader, for the test that every study with cases has one. */
export const STUDIES_WITH_KEY_RESULTS = Object.freeze(Object.keys(READERS));

/**
 * @param {string} studyKey
 * @param {any} result The result as it is saved under studyResults.
 * @returns {KeyResult[]} the most telling value first; empty when there is no result or it can't be read.
 */
export function getStudyKeyResults(studyKey, result) {
  if (result === null || result === undefined || !READERS[studyKey]) return [];
  try {
    return READERS[studyKey](result).filter(entry => entry !== null);
  } catch {
    // A result of an older version, or one edited by hand, can lack a part.
    return [];
  }
}

/** @param {KeyResult} entry @returns {string} "350 kW" */
export function formatKeyResult({ value, unit }) {
  if (typeof value !== 'number') return value;
  const digits = Math.abs(value) >= 1000 || Number.isInteger(value) ? 0 : Math.abs(value) >= 100 ? 1 : Math.abs(value) >= 1 ? 2 : 4;
  const shown = value.toLocaleString('en-US', { maximumFractionDigits: digits });
  return `${shown}${unit ? (unit === '%' || unit === '°' ? unit : ` ${unit}`) : ''}`;
}
