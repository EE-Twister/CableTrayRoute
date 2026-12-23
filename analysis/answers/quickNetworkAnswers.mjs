// @ts-check
/** What the quick network says. The verdicts are those of the project studies, for one place. */
import { countOf, tidyNumber, withUnit } from '../answerModel.mjs';
import { enteredInterruptingRatingKA } from '../equipmentRatings.mjs';
import { interruptingDuty } from '../interruptingDuty.mjs';
import { QUICK_IDS, governingPart, impedanceShares } from '../quickNetwork.mjs';
import { longestTimeFor } from '../quickArcFlash.mjs';
import { nextStandardAicKa } from '../../src/components/resultViz.mjs';
import { describeArcFlash, roundedUp } from './networkAnswers.mjs';

/** @typedef {import('../answerModel.mjs').AnswerInput} AnswerInput */

/** What each part of the path is called in a sentence. @type {Record<string, string>} */
const PART_NAMES = { source: 'the supply', transformer: 'the transformer', cable: 'the cable' };
/** @param {{ type: string, tag: string }} part */
export const partName = part => PART_NAMES[part.type] || part.tag;

/**
 * "The transformer holds it back most, with 85% of the impedance."
 * @param {any} result @param {{ named?: boolean }} [options] `named` uses the tags of the project
 * @returns {string}
 */
export function whatSetsTheFault(result, { named = false } = {}) {
  const most = governingPart(result);
  if (!most) return '';
  const name = named ? String(most.tag) : partName(most);
  if (impedanceShares(result).length === 1) return `Only ${name} holds it back.`;
  return `${name[0].toUpperCase()}${name.slice(1)} holds it back most, with ${tidyNumber(most.share * 100, 0)}% of the impedance.`;
}

/**
 * @param {{ bus: any, components: any[] }} run from runQuickShortCircuit()
 * @param {{ arcLink?: string }} [options]
 * @returns {AnswerInput | null}
 */
export function describeQuickShortCircuit({ bus, components }, { arcLink = '' } = {}) {
  if (!(bus?.threePhaseKA > 0)) return null;
  const component = components.find(item => item.id === QUICK_IDS.bus);
  const ratingKA = enteredInterruptingRatingKA(component);
  const duty = interruptingDuty(bus, { component, ratingKA });
  const dutyKA = duty?.dutyKA ?? bus.threePhaseKA;
  const enough = ratingKA !== null && dutyKA <= ratingKA;
  const unsure = enough && duty?.needsReview;
  const needs = nextStandardAicKa(dutyKA);
  const top = `The fault current at the equipment is ${withUnit(bus.threePhaseKA, 'kA', 1)}.`;
  const higher = dutyKA > bus.threePhaseKA + 0.05 ? ` The rating has to cover ${withUnit(dutyKA, 'kA', 1)}, which counts the highest fault type and the X/R the rating was tested at.` : '';
  return {
    ...(ratingKA === null ? { status: /** @type {'info'} */ ('info') } : unsure ? { status: /** @type {'na'} */ ('na'), label: 'Rating not checked' } : {}),
    headline: ratingKA === null ? top : enough ? (unsure ? `${top} The rating needs a review.` : `${top} The rating of ${withUnit(ratingKA, 'kA')} covers it.`) : `${top} The rating of ${withUnit(ratingKA, 'kA')} is too low.`,
    measures: ratingKA === null
      ? [{ label: 'Three-phase fault current', value: bus.threePhaseKA, unit: 'kA', digits: 1 }]
      : [{ label: 'What the equipment must interrupt', value: unsure ? null : dutyKA, unit: 'kA', digits: 1, max: ratingKA, limitName: 'rating' }],
    meaning: [
      unsure ? duty?.note : needs ? `Equipment here needs an interrupting rating of at least ${needs} kA, the next standard size.` : 'This is above every standard rating.',
      higher.trim(), whatSetsTheFault(bus),
    ].filter(Boolean).join(' '),
    next: arcLink ? [{ label: 'Take this network to Arc Flash', href: arcLink }] : [],
  };
}

const MM_PER_FOOT = 304.8;
/** Down, never up: a time rounded up would not reach the energy it stands for. @param {number} seconds */
const roundedTime = seconds => Math.floor(seconds * 1000 + 1e-6) / 1000;

/**
 * @param {any} location from runQuickArcFlash()
 * @returns {AnswerInput | null}
 */
export function describeQuickArcFlash(location) {
  const base = describeArcFlash({ [QUICK_IDS.bus]: location });
  if (!base || !(location?.incidentEnergy > 0)) return null;
  const used = location.calculationInputs;
  const outside = used.withinModelRange === false;
  const energy = location.incidentEnergy;
  const open = location.requiredInputs || [];
  const target = [40, 8, 1.2].find(limit => energy > limit);
  const time = target ? longestTimeFor(location, target) : null;
  const faster = target && time ? ` To get to ${withUnit(target, 'cal/cm²')}, it has to clear in ${withUnit(roundedTime(time), 's')} instead of ${withUnit(location.clearingTime, 's')}.` : '';
  const at = `${withUnit(used.workingDistanceMM / 25.4, 'in', 0)} from the arc`;
  return {
    ...base,
    ...(outside ? { status: /** @type {'na'} */ ('na'), label: 'Outside IEEE 1584' } : {}),
    headline: outside ? `The inputs are outside the range IEEE 1584-2018 was tested for, so ${withUnit(energy, 'cal/cm²', 1)} can’t be relied on.`
      : energy > 40 ? `The energy is ${withUnit(energy, 'cal/cm²', 1)} at ${at}. That is above 40 cal/cm².` : `The energy is ${withUnit(energy, 'cal/cm²', 1)} at ${at}.`,
    measures: (base.measures || []).map(measure => ({ ...measure, label: 'Incident energy', item: '', ...(outside ? { value: null } : {}) })),
    worst: null,
    coverage: open.length ? { done: 0, total: 1, unit: 'places', missed: open.map((/** @type {string} */ reason) => ({ label: reason, reason: '' })), text: `${countOf(open.length, 'inputs')} ${open.length === 1 ? 'needs' : 'need'} attention before this can be used for a label.` } : null,
    meaning: [
      outside ? 'Change the voltage, current, gap or working distance, or use another method.' : `${energy <= 1.2 ? 'A second-degree burn on bare skin starts at about 1.2 cal/cm².' : energy > 40 ? 'Energized work is generally not permitted.' : `Whoever works there needs clothing and PPE rated at least ${withUnit(roundedUp(location.minimumArcRatingCalCm2), 'cal/cm²', 1)}.`}`,
      outside ? '' : `The arc flash boundary is ${withUnit(location.boundary / MM_PER_FOOT, 'ft', 1)}.${energy > 1.2 ? ' Everyone closer than that needs protection.' : ''}`,
      outside ? '' : faster.trim(),
    ].filter(Boolean).join(' '),
    next: [],
  };
}
