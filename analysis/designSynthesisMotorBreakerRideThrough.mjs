// @ts-check
import { kappaIEC } from './iec60909.mjs';
import { fingerprintStudyValue } from './studyLifecycle.mjs';

const METHOD = 'motor-breaker-instantaneous-ride-through-v1';
/** Lowest assumed trip point as a fraction of the setting: widest low-side adjustable-trip tolerance found. */
export const INSTANTANEOUS_LOW_SIDE_TOLERANCE = 0.3;
/** Fully offset first peak divided by the symmetrical peak: 2.8 x RMS is 2 x sqrt(2) x RMS. */
export const FULL_OFFSET_FACTOR = 2;

export const MOTOR_BREAKER_RIDE_THROUGH_SOURCES = Object.freeze([
  Object.freeze({
    id: 'doe-motor-tip-sheet-6',
    publisher: 'U.S. Department of Energy',
    title: 'Avoid Nuisance Trips with Premium Efficiency Motors, Motor Systems Tip Sheet 6',
    url: 'https://www.energy.gov/sites/prod/files/2014/04/f15/avoid_nuisance_motorsys_ts6.pdf',
    use: 'The first peak lasts less than half a cycle and can reach 2.8 times the RMS locked-rotor current.',
  }),
  Object.freeze({
    id: 'neta-adjustable-instantaneous-tolerance',
    publisher: 'TestGuy, reproducing a field-testing tolerance table',
    title: 'Trip tolerances for field testing of circuit breakers',
    url: 'https://wiki.testguy.net/t/trip-tolerances-for-field-testing-of-circuit-breakers/61',
    use: 'Adjustable instantaneous trips: +40% / -30% of the setting. A secondary source for field-test acceptance, not a Siemens tolerance for these breakers.',
  }),
]);

const LIMITATIONS = Object.freeze([
  'The 30% low-side tolerance is a general field-test value, not a tolerance published for the proposed Siemens breaker.',
  'The starting current assumes nominal circuit voltage at the motor. Supply voltage above nominal and restarting before the motor voltage has decayed can draw more.',
  'The calculated offset uses the locked-rotor power factor and the IEC 60909 peak factor. High-efficiency motors can exceed it, so only the fully offset comparison can pass.',
  'The check covers the breaker instantaneous trip only. It does not evaluate the breaker thermal trip, overload relay, fault clearing or coordination.',
]);

/** @param {unknown} value @returns {value is number} */
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * Compare one breaker instantaneous setting with the motor's first starting peak.
 * All currents are symmetrical-RMS equivalents: peak current divided by sqrt(2).
 * @param {{ lockedRotorCurrentA?: unknown, lockedRotorPowerFactor?: unknown, ratedVoltageV?: unknown, circuitVoltageV?: unknown, instantaneousPickupA?: unknown, allowedInstantaneousPickupA?: unknown }} values
 */
export function screenMotorBreakerRideThrough(values = {}) {
  const { lockedRotorCurrentA, lockedRotorPowerFactor: powerFactor, ratedVoltageV, circuitVoltageV, instantaneousPickupA } = values;
  if (!positive(lockedRotorCurrentA) || !positive(ratedVoltageV) || !positive(circuitVoltageV) || !positive(powerFactor) || powerFactor > 1) {
    return { status: 'unevaluated', outcome: 'missing-motor-data', message: 'Locked-rotor current and power factor, motor rated voltage and circuit voltage are required.' };
  }
  const startingCurrentA = lockedRotorCurrentA * circuitVoltageV / ratedVoltageV;
  const calculatedOffsetFactor = kappaIEC(Math.sqrt(1 - powerFactor ** 2) / powerFactor) ?? 1.02;
  const calculatedPeakEquivalentA = startingCurrentA * calculatedOffsetFactor;
  const fullOffsetPeakEquivalentA = startingCurrentA * FULL_OFFSET_FACTOR;
  /** @param {number} setting */
  const lowestTripA = setting => setting * (1 - INSTANTANEOUS_LOW_SIDE_TOLERANCE);
  const settings = (Array.isArray(values.allowedInstantaneousPickupA) ? values.allowedInstantaneousPickupA : []).filter(positive).sort((a, b) => a - b);
  const smallestPassingSettingA = settings.find(setting => lowestTripA(setting) >= fullOffsetPeakEquivalentA) ?? null;
  const numbers = {
    startingCurrentA, calculatedOffsetFactor, calculatedPeakEquivalentA, fullOffsetPeakEquivalentA,
    requiredSettingA: fullOffsetPeakEquivalentA / (1 - INSTANTANEOUS_LOW_SIDE_TOLERANCE), smallestPassingSettingA,
  };
  const suggestion = smallestPassingSettingA === null
    ? 'No listed setting for this breaker clears the fully offset peak.'
    : `The smallest listed setting that clears it is ${smallestPassingSettingA} A.`;
  if (!positive(instantaneousPickupA)) {
    return { status: 'unevaluated', outcome: 'no-setting', instantaneousPickupA: null, lowestTripCurrentA: null, ...numbers, message: `No instantaneous setting is proposed. ${suggestion}` };
  }
  const lowestTripCurrentA = lowestTripA(instantaneousPickupA);
  const result = { instantaneousPickupA, lowestTripCurrentA, ...numbers };
  const compared = `The ${instantaneousPickupA} A setting could trip at ${lowestTripCurrentA.toFixed(1)} A`;
  if (lowestTripCurrentA >= fullOffsetPeakEquivalentA) {
    return { status: 'pass', outcome: 'clears-full-offset', ...result, message: `${compared}, which is not below the fully offset starting peak of ${fullOffsetPeakEquivalentA.toFixed(1)} A.` };
  }
  if (lowestTripCurrentA < calculatedPeakEquivalentA) {
    return { status: 'fail', outcome: 'may-trip-on-start', ...result, message: `${compared}, below the calculated starting peak of ${calculatedPeakEquivalentA.toFixed(1)} A, so the breaker may trip when the motor starts. ${suggestion}` };
  }
  return { status: 'unevaluated', outcome: 'between-peaks', ...result, message: `${compared}, above the calculated starting peak of ${calculatedPeakEquivalentA.toFixed(1)} A but below the fully offset peak of ${fullOffsetPeakEquivalentA.toFixed(1)} A. Use the manufacturer's peak inrush current to decide. ${suggestion}` };
}

/**
 * Screen every generated motor against its proposed branch breaker.
 * @param {{ loads?: any[], motorStarterCandidates?: { cases?: any[] } }} proposal
 */
export function evaluateMotorBreakerRideThrough(proposal) {
  const starters = new Map((proposal?.motorStarterCandidates?.cases || []).map(item => [String(item.motorId), item]));
  const cases = (proposal?.loads || []).filter(load => load.motor).map(load => {
    const motorId = String(load.id);
    const breaker = starters.get(motorId)?.candidate?.branchCircuitBreaker;
    if (!breaker) return { motorId, breakerCatalogNumber: null, status: 'unevaluated', outcome: 'no-breaker-candidate', message: 'No separate branch-breaker candidate is available to check.' };
    return {
      motorId,
      breakerCatalogNumber: breaker.catalogNumber,
      ...screenMotorBreakerRideThrough({
        lockedRotorCurrentA: load.motor.lockedRotorCurrentA,
        lockedRotorPowerFactor: load.motor.lockedRotorPowerFactor,
        ratedVoltageV: load.motor.ratedVoltageV,
        circuitVoltageV: load.voltage,
        instantaneousPickupA: breaker.instantaneousPickupA,
        allowedInstantaneousPickupA: breaker.allowedInstantaneousPickupA,
      }),
    };
  });
  const status = cases.some(item => item.status === 'fail') ? 'fail'
    : cases.length > 0 && cases.every(item => item.status === 'pass') ? 'pass' : 'unevaluated';
  return {
    status, method: METHOD,
    assumptions: { lowSideTolerance: INSTANTANEOUS_LOW_SIDE_TOLERANCE, fullOffsetFactor: FULL_OFFSET_FACTOR },
    inputFingerprint: fingerprintStudyValue({ method: METHOD, cases }),
    cases,
    sources: MOTOR_BREAKER_RIDE_THROUGH_SOURCES.map(source => ({ ...source })),
    limitations: [...LIMITATIONS],
  };
}
