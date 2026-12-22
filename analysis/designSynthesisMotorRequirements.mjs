// @ts-check
import { fingerprintStudyValue } from './studyLifecycle.mjs';

const METHOD = 'motor-apply-requirements-v1';
const REFERENCE_MAX_LENGTH = 500;

/** What a motor needs before its proposal can be applied, in the order shown to the user. */
export const MOTOR_REQUIREMENT_LABELS = Object.freeze({
  starter: 'Starter parts and settings',
  startingVoltage: 'Starting voltage',
  breakerRideThrough: 'Breaker rides through starting',
  overloadLimit: 'Overload trip limit',
  overloadTiming: 'Overload lets the motor start and protects it when stalled',
  faultDuty: 'Fault current at the starter',
  cableWithstand: 'Cable withstands the fault until the breaker clears',
  coordination: 'Coordination with upstream breakers',
  assemblyRating: 'Short-circuit rating of the assembled starter',
  installation: 'Enclosure, terminals, grounding and code edition',
});

/** Requirements an engineer can close with a recorded reference when the app has no result. */
export const REFERENCEABLE_MOTOR_REQUIREMENTS = Object.freeze([
  'breakerRideThrough', 'overloadLimit', 'overloadTiming', 'faultDuty', 'cableWithstand', 'coordination', 'assemblyRating', 'installation',
]);

/** @typedef {{ id: string, label: string, state: 'open' | 'closed', closedBy: 'check' | 'reference' | 'not-required' | null, checkStatus: 'pass' | 'fail' | 'unevaluated', referenceAllowed: boolean, reference: string | null, message: string }} MotorRequirement */

/** @param {unknown} value */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {any[] | undefined} cases @param {string} motorId */
const caseFor = (cases, motorId) => (cases || []).find(item => String(item.motorId) === motorId);

/**
 * Validate motor.protectionReferences: { basis, [requirement]: reference text }.
 * @param {any} value @param {string} path
 */
export function validateMotorProtectionReferences(value, path) {
  if (value === undefined) return [];
  /** @param {string} message @param {string} [key] */
  const invalid = (message, key) => ({ code: 'INVALID_MOTOR_PROTECTION_REFERENCE', message, path: key ? `${path}.${key}` : path, severity: 'blocking' });
  if (!object(value)) return [invalid('motor.protectionReferences must be an object.')];
  const issues = [];
  if (typeof value.basis !== 'string' || !value.basis.trim()) issues.push(invalid('motor.protectionReferences.basis must state the starter, cable and fault current the references were made for.', 'basis'));
  for (const [key, reference] of Object.entries(value)) {
    if (key === 'basis') continue;
    if (!REFERENCEABLE_MOTOR_REQUIREMENTS.includes(key)) issues.push(invalid(`${key} is not a motor requirement that accepts a reference.`, key));
    else if (typeof reference !== 'string' || !reference.trim() || reference.length > REFERENCE_MAX_LENGTH) issues.push(invalid(`The ${key} reference must be 1 to ${REFERENCE_MAX_LENGTH} characters of text.`, key));
  }
  return issues;
}

/** Parts and settings to save on Apply. @param {any} candidate */
function starterRecord(candidate) {
  const { contactor = {}, overloadRelay = {}, branchCircuitBreaker: breaker, shortCircuitController: controller } = candidate;
  const rating = candidate.conditionalCombination || candidate.ulCombination;
  return {
    manufacturer: candidate.manufacturer ?? null,
    contactor: { catalogNumber: contactor.catalogNumber ?? null, coilVoltageV: contactor.coilVoltageV ?? null, coilCurrentType: contactor.coilCurrentType ?? null },
    overloadRelay: { catalogNumber: overloadRelay.catalogNumber ?? null, dialSettingA: overloadRelay.candidateDialSettingA ?? candidate.relayDialSettingCandidateA ?? null, tripClass: overloadRelay.tripClass ?? null },
    ...(breaker ? { branchBreaker: { catalogNumber: breaker.catalogNumber ?? null, tripUnit: breaker.tripUnit ?? null, fixedTripA: breaker.fixedOverloadPickupA ?? null, instantaneousPickupA: breaker.instantaneousPickupA ?? null } } : {}),
    ...(controller ? { shortCircuitController: { catalogNumber: controller.catalogNumber ?? null, settingA: candidate.shortCircuitControllerSettingA ?? null } } : {}),
    conditionalRating: rating ? { currentKA: rating.shortCircuitCurrentKA ?? null, voltageV: rating.circuitVoltageV ?? rating.voltageV ?? null, certificate: rating.certificate ?? null } : null,
  };
}

/** The design a reference applies to. A different starter, setting, cable or fault current needs a new reference. @param {any} starter @param {any} cable @param {number | null} faultCurrentKA */
function referenceBasis(starter, cable, faultCurrentKA) {
  const { contactor, overloadRelay, branchBreaker, shortCircuitController } = starter;
  return [
    contactor.catalogNumber,
    `${overloadRelay.catalogNumber} at ${overloadRelay.dialSettingA} A`,
    branchBreaker ? `${branchBreaker.catalogNumber} at ${branchBreaker.instantaneousPickupA} A` : shortCircuitController?.catalogNumber,
    `cable ${cable?.conductor_size ?? 'not sized'}`,
    faultCurrentKA === null ? 'fault current not calculated' : `${faultCurrentKA.toFixed(1)} kA fault`,
  ].join('; ');
}

/** @param {any} proposal @param {string} motorId */
function timingResult(proposal, motorId) {
  const item = caseFor(proposal.motorProtectionTimingValidation?.cases, motorId);
  if (item?.status === 'fail') return { status: 'fail', message: 'The supplied trip and stall curves do not leave the required margin.' };
  if (item?.status !== 'pass') return { status: 'unevaluated', message: 'No trip and stall curves were compared.' };
  if (item.evidenceClass !== 'manufacturer') return { status: 'unevaluated', message: 'The comparison passed with example curves, not manufacturer curves.' };
  return { status: 'pass', message: 'The supplied manufacturer curves pass.' };
}

/** @param {any} proposal @param {any} cable */
function cableResult(proposal, cable) {
  const validation = proposal.cableFaultWithstandValidation;
  const rows = validation?.status === 'evaluated' ? validation.cases.filter((/** @type {any} */ row) => String(row.cableId) === String(cable?.id)) : [];
  if (rows.some((/** @type {any} */ row) => row.comparison === 'fail')) return { status: 'fail', message: 'The cable is over its fault limit for the supplied clearing time.' };
  if (!rows.length || rows.some((/** @type {any} */ row) => row.comparison !== 'pass')) return { status: 'unevaluated', message: 'The motor cable was not compared with a clearing time.' };
  if ((proposal.faultEvolution?.profiles || []).some((/** @type {any} */ profile) => profile?.source?.evidenceClass === 'synthetic')) return { status: 'unevaluated', message: 'The comparison passed with example fault data.' };
  return { status: 'pass', message: 'The cable is within its fault limit for the supplied clearing time.' };
}

/** @param {any} proposal @param {string} motorId */
function faultDutyResult(proposal, motorId) {
  const rows = (proposal.motorFaultDuty?.cases || []).filter((/** @type {any} */ item) => item.motorId === motorId);
  const worst = rows.find((/** @type {any} */ item) => item.status === 'fail') ?? rows.find((/** @type {any} */ item) => item.status !== 'pass') ?? rows[0];
  return worst ? { status: worst.status, message: worst.message, studied: true } : { status: 'unevaluated', message: 'No fault study result is available for this breaker.', studied: false };
}

/** @param {any} proposal @param {string} motorId */
function coordinationResult(proposal, motorId) {
  const screen = proposal.motorCoordination;
  if (!['0.1-seconds', 'selective'].includes(screen?.requirement)) return { status: 'unevaluated', notRequired: true, message: screen?.requirement === 'not-required' ? 'The project says the code does not require it.' : 'The project does not say that the code requires it.' };
  const rows = screen.cases.filter((/** @type {any} */ item) => item.motorId === motorId);
  const worst = rows.find((/** @type {any} */ item) => item.status === 'fail') ?? rows.find((/** @type {any} */ item) => item.status !== 'pass') ?? rows[0];
  return worst ? { status: worst.status, message: worst.message } : { status: 'unevaluated', message: 'No upstream breaker was compared.' };
}

/** @param {any} candidate */
function starterResult(candidate) {
  if (!candidate) return { status: 'fail', message: 'No starter combination fits this motor.' };
  const failed = (candidate.checks || []).filter((/** @type {any} */ item) => item.status === 'fail');
  if (failed.length) return { status: 'fail', message: failed.map((/** @type {any} */ item) => item.message).join(' ') };
  if (candidate.branchCircuitBreaker && !(candidate.branchCircuitBreaker.instantaneousPickupA > 0)) return { status: 'fail', message: 'Choose an instantaneous setting for the motor breaker.' };
  return { status: 'pass', message: 'Parts and settings are proposed.' };
}

/**
 * List what each motor still needs before Apply.
 * A failed check stays open. A recorded reference closes a requirement only when the app has no result for it.
 * @param {any} proposal the finished candidate, with every motor check attached
 */
export function evaluateMotorRequirements(proposal) {
  const cases = (proposal?.loads || []).filter((/** @type {any} */ load) => load.motor).map((/** @type {any} */ load) => {
    const motorId = String(load.id);
    const cable = (proposal.cables || []).find((/** @type {any} */ item) => String(item.loadId) === motorId);
    const candidate = caseFor(proposal.motorStarterCandidates?.cases, motorId)?.candidate ?? null;
    const starter = candidate ? starterRecord(candidate) : null;
    const currents = (proposal.motorFaultDuty?.cases || []).filter((/** @type {any} */ item) => item.motorId === motorId && item.faultCurrentKA > 0).map((/** @type {any} */ item) => item.faultCurrentKA);
    const basis = starter ? referenceBasis(starter, cable, currents.length ? Math.max(...currents) : null) : null;
    const recorded = load.motor.protectionReferences;
    const referencesCurrent = Boolean(recorded && basis && recorded.basis === basis);
    const startCase = caseFor(proposal.motorStartingValidation?.cases, motorId);
    const starting = proposal.motorStartingValidation?.status === 'pass' ? 'pass' : startCase?.status === 'fail' ? 'fail' : 'unevaluated';
    /** @type {Record<string, any>} */
    const results = {
      starter: starterResult(candidate),
      startingVoltage: { status: starting, message: starting === 'pass' ? 'The motor starts above the voltage limit.' : 'The starting voltage has not passed the project limit.' },
      breakerRideThrough: caseFor(proposal.motorBreakerRideThrough?.cases, motorId),
      overloadLimit: caseFor(proposal.motorOverloadLimits?.cases, motorId),
      overloadTiming: timingResult(proposal, motorId),
      faultDuty: faultDutyResult(proposal, motorId),
      cableWithstand: cableResult(proposal, cable),
      coordination: coordinationResult(proposal, motorId),
      assemblyRating: { status: 'unevaluated', message: 'The app shows a rating for the parts only. The assembled starter needs its own marked rating.' },
      installation: { status: 'unevaluated', message: 'The app does not check these.' },
    };
    /** @type {MotorRequirement[]} */
    const requirements = Object.entries(MOTOR_REQUIREMENT_LABELS).map(([id, label]) => {
      const result = results[id] ?? { status: 'unevaluated', message: 'Not checked.' };
      const referenceAllowed = REFERENCEABLE_MOTOR_REQUIREMENTS.includes(id) && result.status === 'unevaluated' && !result.notRequired && result.studied !== false;
      const reference = typeof recorded?.[id] === 'string' && recorded[id].trim() ? recorded[id].trim() : null;
      const accepted = referenceAllowed && referencesCurrent && reference !== null;
      const closedBy = result.status === 'pass' ? 'check' : result.notRequired ? 'not-required' : accepted ? 'reference' : null;
      const note = reference === null || closedBy ? ''
        : result.status === 'fail' ? ' A reference cannot clear a failed check.'
          : referenceAllowed ? ' The recorded reference was made for a different design.' : '';
      return { id, label, state: closedBy ? 'closed' : 'open', closedBy, checkStatus: result.status, referenceAllowed, reference, message: `${result.message}${note}` };
    });
    const open = requirements.filter(item => item.state === 'open');
    return { motorId, status: open.length ? 'open' : 'complete', basis, starter, requirements, openRequirementIds: open.map(item => item.id) };
  });
  const issues = cases.filter((/** @type {any} */ item) => item.status === 'open').map((/** @type {any} */ item) => ({
    code: 'MOTOR_PROTECTION_UNRESOLVED', path: `motorProtection.${item.motorId}`,
    message: `${item.motorId} still needs: ${item.requirements.filter((/** @type {MotorRequirement} */ row) => row.state === 'open').map((/** @type {MotorRequirement} */ row) => row.label).join('; ')}.`,
  }));
  return {
    status: cases.length > 0 && !issues.length ? 'complete' : 'open', method: METHOD,
    inputFingerprint: fingerprintStudyValue({ method: METHOD, cases }), cases, issues,
    limitations: [
      'References are recorded as entered. The app does not open or verify them.',
      'A complete list means every item has a passing check or a recorded reference. It is not an engineering approval.',
    ],
  };
}

/**
 * Put the selected starter on the motor's cable so that Apply saves it with the record.
 * @param {any} cable @param {any} item one case from evaluateMotorRequirements @param {any} candidate
 */
export function selectMotorStarter(cable, item, candidate) {
  cable.motor = {
    ...cable.motor,
    overloadProtectionStatus: 'requirements-recorded', shortCircuitAndGroundFaultCoordinationStatus: 'requirements-recorded',
    ...(cable.motor.branchBreakerCandidate ? { branchBreakerCandidate: { ...cable.motor.branchBreakerCandidate, selectedForApply: true } } : {}),
    starter: {
      ...structuredClone(item.starter), basis: item.basis,
      requirements: item.requirements.map((/** @type {MotorRequirement} */ row) => ({ id: row.id, closedBy: row.closedBy, ...(row.closedBy === 'reference' ? { reference: row.reference } : {}) })),
      evidenceRef: fingerprintStudyValue(candidate),
    },
  };
  cable.protectiveRequirement = { ...cable.protectiveRequirement, status: 'motor-requirements-recorded' };
  if (candidate.branchCircuitBreaker && cable.protectiveDevice) {
    cable.protectiveDevice = { ...cable.protectiveDevice, selectionStatus: 'selected-with-motor-starter', selectedForApply: true, protectionStatus: 'requirements-recorded', note: 'Selected with the motor starter. The checks and references that support it are on the cable record.' };
  }
}
