// @ts-check
import { buildDesignSynthesisFaultNetwork } from './designSynthesisFaultStudy.mjs';
import { preparePositiveSequenceNetworkLinearResponse } from './faultNetwork.mjs';
import { kappaIEC } from './iec60909.mjs';
import { fingerprintStudyValue } from './studyLifecycle.mjs';

const METHOD = 'motor-proposal-peak-fault-duty-v1';
/** IEC 60909 equivalent-frequency method: 20 Hz in a 50 Hz system, 24 Hz in a 60 Hz system. */
const EQUIVALENT_FREQUENCY_RATIO = 0.4;
const RELATIVE_TOLERANCE = 1e-9;

export const MOTOR_FAULT_DUTY_SOURCES = Object.freeze([
  Object.freeze({
    id: 'ecm-first-cycle-duties',
    publisher: 'EC&M',
    title: 'Short-Circuit Current Duties: Circuit Breakers and Fuses, Part 2',
    url: 'https://www.ecmweb.com/design/short-circuit-current-duties-circuit-breakers-and-fuses-part-2',
    use: 'Molded-case breakers need no adjustment up to X/R 1.7 (rated 10 kA or less), 3.2 (above 10 kA to 20 kA) or 4.9 (above 20 kA). A secondary source for the UL 489 test circuits.',
  }),
  Object.freeze({
    id: 'ieee-ias-breaker-ratings',
    publisher: 'IEEE Industry Applications Society, San Francisco chapter',
    title: 'Standards and Ratings for MCCBs, ICCBs and PCBs',
    url: 'https://ewh.ieee.org/r6/san_francisco/ias/archive/pdf/archived_presentations/Standards_and_Ratings_for_MCCBs__ICCBs__and_PCBs.pdf',
    use: 'A breaker rating is reduced when the circuit X/R exceeds the test X/R. The first peak is about 2.2 times the RMS symmetrical current at X/R 4.9 and 2.3 times at X/R 6.6.',
  }),
]);

const LIMITATIONS = Object.freeze([
  'The result is only as complete as the supplied fault study. A utility current below the maximum available understates the peak.',
  'The breaker test X/R values come from secondary explanations of UL 489, not from the standard or a Siemens or Eaton statement for each breaker.',
  'The peak factor uses an equivalent X/R for the whole network at the fault. Individual motor contributions decay differently.',
  'Only the breaker standalone rating is compared. The peak duty of the contactor, overload relay, starter combination and assembled panel is not evaluated.',
  'Three-phase bolted faults only. Ground faults, fault clearing time and coordination are not evaluated.',
]);

/** @param {unknown} value @returns {value is number} */
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** @param {number} xr X/R of the circuit; Infinity when it has no resistance. */
const peakFactor = xr => xr === Infinity ? 2 : kappaIEC(xr) ?? 1.02;

/**
 * X/R of the UL 489 test circuit for a molded-case breaker interrupting rating.
 * @param {number} ratingKA
 */
export function moldedCaseTestXr(ratingKA) {
  if (ratingKA <= 10) return 1.7;
  return ratingKA <= 20 ? 3.2 : 4.9;
}

/**
 * Compare the first fault peak at one breaker with the peak its interrupting rating was tested at.
 * @param {{ faultCurrentKA?: unknown, xr?: unknown, ratingKA?: unknown }} values faultCurrentKA and ratingKA are RMS symmetrical.
 */
export function screenBreakerPeakDuty({ faultCurrentKA, xr, ratingKA } = {}) {
  if (!positive(faultCurrentKA) || !positive(ratingKA) || typeof xr !== 'number' || Number.isNaN(xr) || xr < 0) {
    return { status: 'unevaluated', outcome: 'missing-data', message: 'The fault current, circuit X/R and an applicable breaker interrupting rating are required.' };
  }
  const testXr = moldedCaseTestXr(ratingKA);
  const peakKA = Math.SQRT2 * peakFactor(xr) * faultCurrentKA;
  const testedPeakKA = Math.SQRT2 * peakFactor(testXr) * ratingKA;
  const result = { faultCurrentKA, xr: Number.isFinite(xr) ? xr : null, ratingKA, testXr, peakKA, testedPeakKA };
  if (faultCurrentKA > ratingKA * (1 + RELATIVE_TOLERANCE)) {
    return { status: 'fail', outcome: 'symmetrical-rating-exceeded', ...result, message: `The ${faultCurrentKA.toFixed(2)} kA symmetrical fault current is above the ${ratingKA} kA breaker rating.` };
  }
  const compared = `The calculated fault peak of ${peakKA.toFixed(1)} kA`;
  if (peakKA > testedPeakKA * (1 + RELATIVE_TOLERANCE)) {
    return { status: 'fail', outcome: 'peak-exceeded', ...result, message: `${compared} is above the ${testedPeakKA.toFixed(1)} kA peak of the ${ratingKA} kA breaker test. Use a higher interrupting rating or get the manufacturer's confirmation for this X/R.` };
  }
  return { status: 'pass', outcome: 'within-tested-peak', ...result, message: `${compared} is within the ${testedPeakKA.toFixed(1)} kA peak of the ${ratingKA} kA breaker test.` };
}

/**
 * X/R at each bus from the network solved at the equivalent frequency.
 * @param {any} proposal @param {any} faultStudy @param {string[]} busIds
 * @returns {Map<string, number>}
 */
function equivalentXrByBus(proposal, faultStudy, busIds) {
  /** @type {any} */
  const built = buildDesignSynthesisFaultNetwork({ proposal, faultStudy });
  if (built.status !== 'ready' || !busIds.length) return new Map();
  /** @param {any} item */
  const scaled = item => ({ ...item, impedance: { ...item.impedance, xOhm: item.impedance.xOhm * EQUIVALENT_FREQUENCY_RATIO } });
  const { networkBaseMVA, buses, branches, sources, sourceInventory } = built.network;
  /** @type {any} */
  const response = preparePositiveSequenceNetworkLinearResponse({
    networkBaseMVA, buses, branches: branches.map(scaled), sources: sources.map(scaled), sourceInventory,
    responseBusIds: busIds, targetBranchIds: [],
  });
  if (response.status !== 'evaluated') return new Map();
  return new Map(response.unitCurrentInjectionResponses.map((/** @type {any} */ row) => {
    const impedance = row.voltagePuByBusId[row.injectionBusId];
    return [row.injectionBusId, impedance.re > 0 ? Math.max(0, impedance.im) / impedance.re / EQUIVALENT_FREQUENCY_RATIO : Infinity];
  }));
}

/** @param {any} proposal */
function suppliedStudies(proposal) {
  if (Array.isArray(proposal?.faultScenarios)) {
    const results = new Map((proposal.faultScenarioValidation?.scenarios || []).map((/** @type {any} */ row) => [row.id, row]));
    return proposal.faultScenarios.map((/** @type {any} */ row) => ({
      scenarioId: row?.id ?? null, study: row?.study,
      faultStatus: results.get(row?.id)?.faultStudyValidation?.status, device: results.get(row?.id)?.deviceFaultValidation,
    }));
  }
  if (proposal?.faultStudy === undefined) return [];
  return [{ scenarioId: null, study: proposal.faultStudy, faultStatus: proposal.faultStudyValidation?.status, device: proposal.deviceFaultValidation }];
}

/**
 * Require a fault study for a motor proposal and check the first fault peak at every proposed breaker.
 * @param {any} proposal
 */
export function evaluateMotorFaultDuty(proposal) {
  const motorIds = (proposal?.loads || []).filter((/** @type {any} */ load) => load.motor).map((/** @type {any} */ load) => String(load.id));
  const faultStudies = suppliedStudies(proposal);
  const evaluated = faultStudies.length > 0 && faultStudies.every((/** @type {any} */ item) => item.faultStatus === 'evaluated');
  const studyStatus = !faultStudies.length ? 'missing' : evaluated ? 'evaluated' : 'blocked';
  // A motor modeled as off in every study adds nothing to the fault, so the peak could be understated.
  const motorsWithoutContribution = evaluated ? motorIds.filter((/** @type {string} */ id) => !faultStudies.some((/** @type {any} */ item) =>
    item.study.sources.some((/** @type {any} */ source) => source.equipmentId === id && source.inService))) : [];

  /** @type {any[]} */
  const cases = [];
  if (evaluated) for (const { scenarioId, study, device } of faultStudies) {
    const placements = device?.placements || [];
    /** @type {string[]} */
    const busIds = [...new Set(/** @type {string[]} */ (placements.map((/** @type {any} */ row) => row.proposedLocation.fromBusId)))];
    const xrByBus = equivalentXrByBus(proposal, study, busIds);
    for (const placement of placements) {
      const { fromBusId, protectedSideBusId } = placement.proposedLocation;
      const currents = [placement.comparisons.lineTerminalAvailableInitialRms?.valueKA, placement.comparisons.maximumThroughDeviceInitialRms?.valueKA];
      let result = /** @type {any} */ (screenBreakerPeakDuty({
        faultCurrentKA: currents.every(positive) ? Math.max(...currents) : null,
        xr: xrByBus.get(fromBusId),
        ratingKA: placement.ratingComparable ? placement.device?.standaloneInterruptingRating?.currentKA : null,
      }));
      if (result.status === 'pass' && motorsWithoutContribution.length) {
        result = { ...result, status: 'unevaluated', outcome: 'motor-contribution-excluded', message: `${result.message} This leaves out the contribution of ${motorsWithoutContribution.join(', ')}, which the fault study models as out of service.` };
      }
      cases.push({
        placementId: placement.id, scenarioId, busId: fromBusId,
        motorId: motorIds.includes(protectedSideBusId) ? protectedSideBusId : null,
        breakerCatalogNumber: placement.device?.catalogNumber ?? null,
        ...result,
      });
    }
  }

  const issues = [];
  if (studyStatus === 'missing') issues.push({ code: 'MOTOR_FAULT_STUDY_REQUIRED', path: 'faultStudy', message: 'A proposal with motors needs a fault study that includes the utility and every motor. Supply faultStudy or faultScenarios.' });
  for (const item of cases) if (item.outcome === 'peak-exceeded') {
    issues.push({
      code: 'MOTOR_BREAKER_PEAK_DUTY_EXCEEDED',
      path: `motorFaultDuty.${item.scenarioId ? `${item.scenarioId}.` : ''}${item.placementId}`,
      message: `${item.breakerCatalogNumber} at ${item.busId}: ${item.message}`,
    });
  }
  const status = cases.some(item => item.status === 'fail') ? 'fail'
    : cases.length > 0 && cases.every(item => item.status === 'pass') ? 'pass' : 'unevaluated';
  return {
    status, method: METHOD, studyStatus, motorsWithoutContribution,
    inputFingerprint: fingerprintStudyValue({ method: METHOD, studyStatus, motorsWithoutContribution, cases }),
    cases, issues,
    sources: MOTOR_FAULT_DUTY_SOURCES.map(source => ({ ...source })),
    limitations: [...LIMITATIONS],
  };
}
