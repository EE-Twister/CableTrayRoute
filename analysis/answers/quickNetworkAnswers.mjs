// @ts-check
/** What the quick network says. The verdicts are those of the project studies, for one place. */
import { pairWithUnit, tidyNumber, withUnit } from '../answerModel.mjs';
import { enteredInterruptingRatingKA } from '../equipmentRatings.mjs';
import { interruptingDuty } from '../interruptingDuty.mjs';
import { QUICK_IDS, governingPart, impedanceShares } from '../quickNetwork.mjs';
import { nextStandardAicKa } from '../../src/components/resultViz.mjs';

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
  const [faultText, ratingText] = pairWithUnit(bus.threePhaseKA, ratingKA, 'kA', 1);
  const top = `The fault current at the equipment is ${faultText}.`;
  const higher = dutyKA > bus.threePhaseKA + 0.05 ? ` The rating has to cover ${pairWithUnit(dutyKA, ratingKA, 'kA', 1)[0]}, which counts the highest fault type and the X/R the rating was tested at.` : '';
  return {
    ...(ratingKA === null ? { status: /** @type {'info'} */ ('info') } : unsure ? { status: /** @type {'na'} */ ('na'), label: 'Rating not checked' } : {}),
    headline: ratingKA === null ? top : enough ? (unsure ? `${top} The rating needs a review.` : `${top} The rating of ${ratingText} covers it.`) : `${top} The rating of ${ratingText} is too low.`,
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
