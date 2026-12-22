// @ts-check
import { fingerprintStudyValue } from './studyLifecycle.mjs';

const METHOD = 'motor-overload-trip-limit-v1';

export const MOTOR_OVERLOAD_LIMIT_SOURCES = Object.freeze([
  Object.freeze({
    id: 'eepower-nec-430-32',
    publisher: 'EEPower',
    title: 'Sizing overload protection for motors above 1 hp',
    url: 'https://eepower.com/technical-articles/sizing-overload-protection-for-motors-above-1-hp/',
    use: 'Explains NEC 430.32(A)(1): 125% of nameplate current for a marked service factor of 1.15 or more or a marked rise of 40 °C or less, and 115% for all other motors.',
  }),
  Object.freeze({
    id: 'schneider-faq-000278064',
    publisher: 'Schneider Electric',
    title: 'FAQ000278064, overload settings and service factor',
    url: 'https://www.se.com/us/en/faqs/FAQ000278064/',
    use: 'States the same 125% and 115% limits.',
  }),
]);

const LIMITATIONS = Object.freeze([
  'The limits come from secondary explanations of NEC 430.32(A)(1). The adopted code edition and local amendments are not checked.',
  'The trip current is the relay dial multiplied by the nominal calibration in its UL certificate. Relay tolerance, ambient temperature and mounting position are not included.',
  'The higher limits that 430.32(C) allows when a motor cannot start or carry its load are not applied.',
  'The check compares the ultimate trip current only. It does not show that the relay lets the motor start or protects a stalled motor.',
]);

/** @param {unknown} value @returns {value is number} */
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
/** @param {number} value */
const amps = value => `${value.toFixed(2)} A`;

/**
 * Compare a relay's nominal trip current with the overload limit for a motor above 1 hp.
 * @param {{ nameplateCurrentA?: unknown, nameplateHorsepower?: unknown, serviceFactor?: unknown, temperatureRiseC?: unknown, dialSettingA?: unknown, tripCalibrationMultiplier?: unknown, relayMinA?: unknown, runningCurrentA?: unknown }} values
 */
export function screenMotorOverloadLimit(values = {}) {
  const { nameplateCurrentA, nameplateHorsepower, serviceFactor, temperatureRiseC, dialSettingA, tripCalibrationMultiplier: multiplier, relayMinA, runningCurrentA } = values;
  if (!positive(nameplateCurrentA) || !positive(nameplateHorsepower)) {
    return { status: 'unevaluated', outcome: 'missing-motor-data', message: 'Nameplate current and horsepower are required.' };
  }
  if (nameplateHorsepower <= 1) {
    return { status: 'unevaluated', outcome: 'one-horsepower-or-less', message: 'Motors of 1 hp or less follow different overload rules, which are not checked.' };
  }
  if (!positive(dialSettingA) || !positive(multiplier)) {
    return { status: 'unevaluated', outcome: 'no-relay-calibration', message: 'The proposed relay has no sourced trip calibration to compare.' };
  }
  const higherLimit = (positive(serviceFactor) && serviceFactor >= 1.15) || (positive(temperatureRiseC) && temperatureRiseC <= 40);
  const marked = positive(serviceFactor) || positive(temperatureRiseC);
  const limitPercent = higherLimit ? 125 : 115;
  const limitA = nameplateCurrentA * limitPercent / 100;
  const nominalTripA = dialSettingA * multiplier;
  const maximumDialA = limitA / multiplier;
  const numbers = { limitPercent, limitA, dialSettingA, nominalTripA, maximumDialA };
  // Equal products can differ in the last bits, for example 125% x 16.8 A.
  if (nominalTripA <= limitA * (1 + 1e-12)) {
    return { status: 'pass', outcome: 'within-limit', ...numbers, message: `The relay trips at a nominal ${amps(nominalTripA)}, within the ${limitPercent}% limit of ${amps(limitA)}.` };
  }
  if (!marked) {
    return { status: 'unevaluated', outcome: 'marking-not-supplied', ...numbers, message: `The relay trips at a nominal ${amps(nominalTripA)}. That exceeds the 115% limit of ${amps(limitA)}, which applies unless the motor is marked with a service factor of 1.15 or more or a temperature rise of 40 °C or less. Enter the nameplate values.` };
  }
  const roundedDialA = Math.floor(maximumDialA * 100 + 1e-9) / 100;
  let advice = `A dial of ${amps(roundedDialA)} or less meets the limit.`;
  if (positive(relayMinA) && maximumDialA < relayMinA) advice += ` This relay starts at ${amps(relayMinA)}, so a lower range is needed.`;
  if (positive(runningCurrentA) && maximumDialA < runningCurrentA) advice += ` That is below the calculated running current of ${amps(runningCurrentA)}, so the relay may trip in normal operation. Review the motor size and load.`;
  return { status: 'fail', outcome: 'exceeds-limit', ...numbers, message: `The relay trips at a nominal ${amps(nominalTripA)}, above the ${limitPercent}% limit of ${amps(limitA)}. ${advice}` };
}

/**
 * Screen the overload relay in every proposed starter.
 * @param {{ loads?: any[], motorStarterCandidates?: { cases?: any[] } }} proposal
 * @param {{ code?: unknown }} [criteria]
 */
export function evaluateMotorOverloadLimits(proposal, criteria = {}) {
  const starters = new Map((proposal?.motorStarterCandidates?.cases || []).map(item => [String(item.motorId), item]));
  const cases = (proposal?.loads || []).filter(load => load.motor).map(load => {
    const motorId = String(load.id);
    const candidate = starters.get(motorId)?.candidate;
    const relay = candidate?.overloadRelay;
    if (!relay) return { motorId, relayCatalogNumber: null, status: 'unevaluated', outcome: 'no-starter-candidate', message: 'No starter candidate is available to check.' };
    const base = { motorId, relayCatalogNumber: relay.catalogNumber };
    if (criteria?.code !== 'NEC') return { ...base, status: 'unevaluated', outcome: 'code-not-nec', message: 'The check applies NEC limits, and the project code is not set to NEC.' };
    return {
      ...base,
      serviceFactor: load.motor.serviceFactor ?? null,
      temperatureRiseC: load.motor.temperatureRiseC ?? null,
      ...screenMotorOverloadLimit({
        nameplateCurrentA: load.motor.nameplateCurrentA,
        nameplateHorsepower: load.motor.nameplateHorsepower,
        serviceFactor: load.motor.serviceFactor,
        temperatureRiseC: load.motor.temperatureRiseC,
        dialSettingA: relay.candidateDialSettingA ?? candidate.relayDialSettingCandidateA,
        tripCalibrationMultiplier: relay.publishedTripCalibrationMultiplier,
        relayMinA: relay.currentSettingMinA,
        runningCurrentA: load.kw * 1000 / (Math.sqrt(3) * load.voltage * load.powerFactor),
      }),
    };
  });
  const status = cases.some(item => item.status === 'fail') ? 'fail'
    : cases.length > 0 && cases.every(item => item.status === 'pass') ? 'pass' : 'unevaluated';
  return {
    status, method: METHOD, inputFingerprint: fingerprintStudyValue({ method: METHOD, cases }), cases,
    sources: MOTOR_OVERLOAD_LIMIT_SOURCES.map(source => ({ ...source })), limitations: [...LIMITATIONS],
  };
}
