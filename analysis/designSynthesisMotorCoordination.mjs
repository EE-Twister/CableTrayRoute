// @ts-check
import selectivity from '../data/siemens3vaSelectivity.json' with { type: 'json' };
import { evaluateEatonConstantCurrentPlot } from './designSynthesisEatonCurveResearch.mjs';
import { fingerprintStudyValue } from './studyLifecycle.mjs';

const METHOD = 'motor-breaker-upstream-coordination-v1';
/** Highest current at which the upstream Eaton curve is read. */
const CURVE_READING_LIMIT_A = 4000;
/** Coordination levels a project can require. The NEC articles are listed in the user documentation. */
export const COORDINATION_REQUIREMENTS = Object.freeze(['not-required', '0.1-seconds', 'selective']);
const REQUIRED_LEVELS = ['0.1-seconds', 'selective'];

export const MOTOR_COORDINATION_SOURCES = Object.freeze([
  Object.freeze({
    id: 'siemens-3va-selectivity-guide', publisher: selectivity.source.publisher, title: selectivity.source.title, url: selectivity.source.url,
    use: 'Coordination of listed Siemens 3VA pairs from their published time-current curves, and the difference between coordination to 0.1 s and selective coordination.',
  }),
  Object.freeze({
    id: 'eaton-f-frame-curves', publisher: 'Eaton', title: 'F-frame time-current curves, TC01200002E, April 2022',
    url: 'https://www.eaton.com/content/dam/eaton/products/electrical-circuit-protection/molded-case-circuit-breakers/series-c-molded-case-circuit-breakers/f-frame-time-current-curves-tc01200002e.pdf',
    use: 'Longest clearing time of an upstream Eaton breaker at the fault current.',
  }),
]);

const LIMITATIONS = Object.freeze([
  'The Siemens values assume every adjustable upstream trip is at its highest setting. A lower setting needs its own evaluation.',
  'Results compare published curves. They do not include breaker current limiting, which can make a pair perform better than its curves.',
  'No published table was found for a Siemens breaker under another manufacturer\'s breaker, so that combination cannot pass.',
  'Coordination of the overload relay with its breaker, ground-fault trips and devices across a transformer are not evaluated.',
]);

/** @param {unknown} value @returns {value is number} */
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
/** @param {any} device */
const siemensFrame = device => /^(3VA[4-6][1-6])\d{2}-/.exec(String(device?.catalogNumber || ''))?.[1] ?? null;
/** @param {any} device */
const ratingA = device => Number(device?.continuousCurrentA ?? device?.tripRatingA);
/** @param {any} device */
const label = device => `${device?.catalogNumber || device?.id || 'No breaker'}`;

/**
 * Compare a motor breaker with one breaker upstream of it at the same voltage.
 * to01s: no overlap of the curves above 0.1 s. selective: no overlap above 0.01 s, up to the fault current.
 * @param {{ downstream?: any, upstream?: any, faultCurrentA?: unknown, upstreamCurrentA?: unknown, voltageVac?: unknown }} values
 */
export function screenBreakerPair({ downstream, upstream, faultCurrentA, upstreamCurrentA, voltageVac } = {}) {
  const open = { to01s: 'not-established', selective: 'not-established', limitA: null };
  if (!downstream?.catalogNumber || !upstream) return { ...open, message: 'Both breakers must be proposed before they can be compared.' };
  /** @type {any} */
  const tables = selectivity.downstream;
  const table = tables[siemensFrame(downstream) ?? '']?.[siemensFrame(upstream) ?? ''];
  const value = table?.rows[String(ratingA(downstream))]?.[table.ratings.indexOf(ratingA(upstream))];
  if (value !== undefined) {
    const source = { table: table.table, page: table.page };
    if (value === 'y') return { to01s: 'yes', selective: 'yes', limitA: null, source, message: `Siemens lists ${label(downstream)} and ${label(upstream)} as coordinated at any fault current.` };
    if (value === 'n') return { to01s: 'no', selective: 'no', limitA: null, source, message: `Siemens lists ${label(downstream)} and ${label(upstream)} as not coordinated.` };
    const limit = `Siemens lists this pair as coordinated up to ${value} A`;
    if (!positive(faultCurrentA)) return { to01s: 'yes', selective: 'not-established', limitA: value, source, message: `${limit}. The fault current is not established.` };
    const within = faultCurrentA <= value;
    return { to01s: 'yes', selective: within ? 'yes' : 'no', limitA: value, source, message: `${limit}. The fault current is ${Math.round(faultCurrentA)} A${within ? '.' : ', so both breakers may trip.'}` };
  }
  if (positive(upstreamCurrentA)) {
    // The 480 V curves end at the 0.01 s chart floor near 8 kA. A trip at a lower current already shows the overlap.
    const currentA = Math.min(upstreamCurrentA, CURVE_READING_LIMIT_A);
    const reading = evaluateEatonConstantCurrentPlot({ device: upstream, voltageVac: Number(voltageVac), currentA });
    const seconds = reading.plotUpperTimeSeconds;
    if (positive(seconds) && seconds < 0.1) {
      return { ...open, selective: 'no', upstreamClearingS: seconds, message: `${label(upstream)} clears within ${seconds.toFixed(3)} s at ${Math.round(currentA)} A${upstreamCurrentA > currentA ? `, and the fault can reach ${Math.round(upstreamCurrentA)} A` : ''}. That is its instantaneous range, so both breakers may trip.` };
    }
  }
  return { ...open, message: `No published coordination data was found for ${label(downstream)} under ${label(upstream)}.` };
}

/**
 * Feeder breakers that Siemens lists as coordinated with every motor breaker on a panel.
 * The fault current at each motor is not known yet, so pairs are tried at the source fault current first.
 * If none passes, pairs with a published limit are returned, and evaluateMotorCoordination compares the limit with the fault study.
 * @param {{ devices: any[], motorBreakers: any[], requirement: string | undefined, sourceFaultKA: unknown }} values
 */
export function coordinatedFeederDevices({ devices, motorBreakers, requirement, sourceFaultKA }) {
  if (!requirement || !REQUIRED_LEVELS.includes(requirement) || !motorBreakers.length) return [];
  const faultCurrentA = Number(sourceFaultKA) * 1000;
  /** @param {(result: any) => boolean} accepts */
  const matching = accepts => devices.filter(upstream => motorBreakers.every(downstream => accepts(screenBreakerPair({ downstream, upstream, faultCurrentA }))));
  const atSourceFault = matching(result => (requirement === 'selective' ? result.selective : result.to01s) === 'yes');
  return atSourceFault.length ? atSourceFault : matching(result => result.to01s === 'yes');
}

/** Breakers between a motor breaker and the source, nearest first. @param {any} proposal @param {any} branch */
function upstreamDevices(proposal, branch) {
  const cables = proposal.cables || [];
  const transformers = (proposal.equipment || []).filter((/** @type {any} */ item) => item?.type === 'transformer');
  const result = [];
  const visited = new Set();
  let busId = branch.from;
  while (busId && !visited.has(busId)) {
    visited.add(busId);
    const feeder = cables.find((/** @type {any} */ item) => item.to === busId);
    if (feeder) { result.push({ placementId: `cable:${feeder.id}`, device: feeder.protectiveDevice }); busId = feeder.from; continue; }
    const transformer = transformers.find((/** @type {any} */ item) => item.secondaryBusId === busId);
    if (!transformer) break;
    result.push({ placementId: `secondary-main:${transformer.id}`, device: transformer.secondaryMainDevice });
    result.push({ placementId: `cable:F-${transformer.id}-PRI`, device: transformer.primaryProtectiveDevice, acrossTransformer: true });
    break;
  }
  return result;
}

/** Largest current through an upstream breaker for a fault just past the motor breaker. @param {any} proposal @param {string} placementId @param {string} busId */
function upstreamCurrentKA(proposal, placementId, busId) {
  const screens = proposal.faultScenarioValidation?.scenarios?.map((/** @type {any} */ row) => row.deviceFaultValidation) ?? [proposal.deviceFaultValidation];
  const values = screens.map((/** @type {any} */ screen) => {
    const rows = (screen?.placements?.find((/** @type {any} */ item) => item.id === placementId)?.cases || []).filter((/** @type {any} */ item) => item.faultBusId === busId);
    // At the upstream breaker's own bus, only the load-side case sends the fault current through it.
    return (rows.find((/** @type {any} */ item) => item.kind === 'immediate-load-side-zero-impedance-fault') ?? rows[0])?.throughDeviceCurrentRmsKA;
  }).filter(positive);
  return values.length ? Math.max(...values) : null;
}

/**
 * Compare every motor breaker with the breakers upstream of it.
 * @param {any} proposal needs motorFaultDuty, which supplies the fault currents
 * @param {any} criteria
 */
export function evaluateMotorCoordination(proposal, criteria) {
  const requirement = criteria?.coordinationRequirement ?? 'not-specified';
  const required = REQUIRED_LEVELS.includes(requirement);
  /** @type {any[]} */
  const cases = [];
  for (const load of proposal?.loads || []) {
    if (!load.motor) continue;
    const motorId = String(load.id);
    const branch = (proposal.cables || []).find((/** @type {any} */ item) => String(item.loadId) === motorId);
    if (!branch) continue;
    const currents = (proposal.motorFaultDuty?.cases || []).filter((/** @type {any} */ item) => item.motorId === motorId).map((/** @type {any} */ item) => item.faultCurrentKA).filter(positive);
    const faultCurrentA = currents.length ? Math.max(...currents) * 1000 : null;
    for (const upstream of upstreamDevices(proposal, branch)) {
      const through = upstreamCurrentKA(proposal, upstream.placementId, branch.from);
      const result = /** @type {any} */ (upstream.acrossTransformer
        ? { to01s: 'not-established', selective: 'not-established', limitA: null, message: 'This breaker is on the other side of a transformer and is not compared.' }
        : screenBreakerPair({ downstream: branch.protectiveDevice, upstream: upstream.device, faultCurrentA, upstreamCurrentA: through === null ? null : through * 1000, voltageVac: load.voltage }));
      const level = requirement === '0.1-seconds' ? result.to01s : result.selective;
      cases.push({
        motorId, placementId: upstream.placementId,
        breakerCatalogNumber: branch.protectiveDevice?.catalogNumber ?? null, upstreamCatalogNumber: upstream.device?.catalogNumber ?? null,
        faultCurrentA, ...result, status: level === 'yes' ? 'pass' : level === 'no' ? 'fail' : 'unevaluated',
      });
    }
  }
  const issues = cases.filter(item => required ? item.status !== 'pass' : item.status === 'fail').map(item => ({
    code: required ? 'MOTOR_COORDINATION_REQUIRED' : 'MOTOR_BREAKERS_NOT_COORDINATED',
    severity: required ? 'blocking' : 'warning',
    path: `motorCoordination.${item.motorId}.${item.placementId}`,
    message: `${item.motorId}: ${item.message}`,
  }));
  if (required && !cases.length) issues.push({ code: 'MOTOR_COORDINATION_REQUIRED', severity: 'blocking', path: 'motorCoordination', message: 'Coordination is required, but no motor breaker and upstream breaker were available to compare.' });
  const status = cases.some(item => item.status === 'fail') ? 'fail'
    : cases.length > 0 && cases.every(item => item.status === 'pass') ? 'pass' : 'unevaluated';
  return {
    status, method: METHOD, requirement,
    inputFingerprint: fingerprintStudyValue({ method: METHOD, requirement, cases }),
    cases, issues, sources: MOTOR_COORDINATION_SOURCES.map(source => ({ ...source })), limitations: [...LIMITATIONS],
  };
}
