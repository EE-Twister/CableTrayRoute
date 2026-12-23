// @ts-check
/**
 * What a cathodic protection sizing says: is there enough anode (or rectifier) for the life that is wanted, and does the
 * protection reach every stretch. Whether the pipe is protected is shown only by readings in the field.
 */
import { countOf, tidyNumber } from '../answerModel.mjs';

/** The limits of src/studies/cp: the potential for protected steel and the least share of an anode's output. */
const POTENTIAL_LIMIT_MV = -850;
const LEAST_EFFECTIVENESS = 75;

/** @returns {import('../answerModel.mjs').AnswerStatus} */
const passIf = (/** @type {boolean} */ ok) => (ok ? 'pass' : 'fail');
const numberOf = (/** @type {any} */ value) => (value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);

/**
 * One entry for each stretch along the row of anodes.
 * @param {any} result
 */
export function anodeCoverage(result) {
  const bands = result?.profileData?.thresholdBands || {};
  const potentialLimitMv = numberOf(bands.potentialMv?.passWhenLessThanOrEqual) ?? POTENTIAL_LIMIT_MV;
  const mostAttenuation = numberOf(bands.attenuation?.passWhenLessThanOrEqual) ?? 100 / LEAST_EFFECTIVENESS;
  const reference = numberOf(result?.modeledReferencePotentialMv);
  const potentials = reference === null ? [] : result?.profileData?.scenarios?.base?.potential || [];
  const places = (result?.profileData?.attenuation || []).map((/** @type {any} */ row, /** @type {number} */ index) => {
    const potentialMv = numberOf(potentials[index]?.value);
    const attenuation = numberOf(row.value) ?? 1;
    const tooHigh = potentialMv !== null && potentialMv > potentialLimitMv;
    const tooFar = attenuation > mostAttenuation;
    return { number: index + 1, distanceM: numberOf(row.distanceM) ?? 0, potentialMv, effectiveness: 100 / attenuation, tooHigh, tooFar, fails: tooHigh || tooFar };
  });
  return { places, failed: places.filter((/** @type {any} */ place) => place.fails), potentialKnown: potentials.length > 0, potentialLimitMv, leastEffectiveness: LEAST_EFFECTIVENESS };
}

/** @param {any} result a saved study @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeCathodicProtection(result) {
  if (!result || numberOf(result.requiredCurrentA) === null) return null;
  const isIccp = result.anodeTypeSystem === 'iccp';
  const sizing = result.iccpSizing || {};
  const enough = isIccp ? sizing.overallStatus === 'pass' : result.safetyMarginYears >= 0;
  const cover = anodeCoverage(result);
  const evidence = result.criteriaCheckEvidence?.overallStatus;
  const interference = result.interferenceAssessment || {};
  const risk = interference.unresolvedHighRisk === true;
  const source = isIccp
    ? (enough ? 'The rectifier is large enough' : 'The rectifier is too small')
    : (enough ? `Enough anode for ${tidyNumber(result.targetLifeYears)} years` : `Not enough anode: it lasts ${tidyNumber(result.predictedLifeYears)} of the ${tidyNumber(result.targetLifeYears)} years that are wanted`);
  const reach = !cover.places.length ? '' : cover.failed.length ? `coverage falls short at ${cover.failed.length === cover.places.length ? `all ${cover.places.length}` : `${cover.failed.length} of ${cover.places.length}`} stretches` : cover.potentialKnown ? `the model covers all ${countOf(cover.places.length, 'stretches')}` : `the anodes reach all ${countOf(cover.places.length, 'stretches')}`;
  const failed = !enough || cover.failed.length > 0 || evidence === 'fail' || risk;
  const joined = reach ? `${source}${enough === !cover.failed.length ? ', and ' : ', but '}${reach}.` : `${source}.`;
  const extra = [evidence === 'fail' ? 'The field readings do not meet the criteria.' : '', risk ? 'A high risk of interference is not solved.' : ''].filter(Boolean).join(' ');
  const curve = result.coatingModel?.modelType === 'degradation-curve';
  const endCurrent = numberOf(result.highestRequiredCurrentA);
  const coating = isIccp
    ? (curve ? (result.coatingModel.factorBasis === 'highest-over-life' ? ' That is with the coating at its worst, normally at the end of life.' : ' That is with the average coating over the life, from an earlier version. Run it again to size the rectifier for the end of life.') : ' That is with the coating factor as entered. Enter the one expected at the end of life.')
    : (curve && endCurrent !== null && endCurrent > result.requiredCurrentA ? ` That is the average over the life. With the coating at its worst it needs ${tidyNumber(endCurrent)} A. This page does not check that the anodes can still give that.` : '');
  const highest = cover.potentialKnown ? cover.places.reduce((/** @type {any} */ a, /** @type {any} */ b) => (b.potentialMv > a.potentialMv ? b : a)) : null;
  const least = cover.places.length ? cover.places.reduce((/** @type {any} */ a, /** @type {any} */ b) => (b.effectiveness < a.effectiveness ? b : a)) : null;
  const missed = [
    ...(cover.potentialKnown ? [] : [{ label: 'Pipe potential', reason: 'no potential is entered' }]),
    ...(evidence === 'pass' || evidence === 'fail' ? [] : [{ label: 'Field readings', reason: evidence === 'incomplete' ? 'a reading is missing' : 'none are entered' }]),
  ];
  return {
    status: failed ? 'fail' : missed.length ? 'warn' : 'pass',
    label: failed ? undefined : missed.length ? 'Partly checked' : undefined,
    headline: `${joined}${extra ? ` ${extra}` : ''}`,
    measures: [
      isIccp
        ? { label: 'Rectifier current needed', value: numberOf(sizing.requiredRectifierCurrentA), unit: 'A', max: numberOf(result.iccpRatedCurrentA), limitName: 'rated', status: sizing.currentCapacityStatus === 'fail' ? 'fail' : 'pass' }
        : { label: 'Life of the anodes', value: result.predictedLifeYears, unit: 'years', min: result.targetLifeYears, limitName: 'wanted', status: enough ? 'pass' : 'fail', from: 0, to: Math.max(result.targetLifeYears * 1.5, Math.min(result.predictedLifeYears * 1.05, result.targetLifeYears * 4)) },
      ...(isIccp ? [{ label: 'Rectifier voltage needed', value: numberOf(sizing.requiredRectifierVoltageV), unit: 'V', max: numberOf(result.iccpRatedVoltageV), limitName: 'rated', status: passIf(sizing.voltageCapacityStatus !== 'fail') }] : []),
      highest
        ? { label: 'Highest pipe potential', item: `stretch ${highest.number}`, value: highest.potentialMv, unit: 'mV', digits: 0, max: cover.potentialLimitMv, limitName: 'protected at', status: highest.tooHigh ? 'fail' : 'pass', from: Math.min(cover.potentialLimitMv, highest.potentialMv) - 100, to: Math.max(cover.potentialLimitMv, highest.potentialMv) + 100 }
        : { label: 'Pipe potential', value: null, note: 'Not evaluated. Enter a potential from a survey or a model.' },
      ...(least ? [{ label: 'Weakest reach of an anode', item: `stretch ${least.number}`, value: least.effectiveness, unit: '%', digits: 0, min: cover.leastEffectiveness, status: passIf(!least.tooFar) }] : []),
    ],
    coverage: { done: 4 - missed.length, total: 4, unit: 'checks', missed },
    meaning: `The structure needs ${tidyNumber(result.requiredCurrentA)} A.${coating}${cover.failed.length ? ' A stretch that falls short can corrode although there is enough anode in total. Move anodes closer, add some, or look at the soil there.' : ''} This is a first sizing. Only potentials measured in the field show that the structure is protected.`,
    next: [
      ...(!enough ? [{ label: isIccp ? 'Change the rectifier' : 'Change the anode mass', action: isIccp ? 'rectifier' : 'mass' }] : []),
      ...(cover.failed.length ? [{ label: 'See where it falls short', action: 'coverage' }] : []),
      ...(cover.potentialKnown ? [] : [{ label: 'Enter the pipe potential', action: 'potential' }]),
      ...(evidence === 'pass' || evidence === 'fail' ? [] : [{ label: 'Add field readings', action: 'evidence' }]),
    ].slice(0, 3),
  };
}
