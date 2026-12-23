// @ts-check
/** What a quick arc flash says. The verdict is that of the project study, for one place. */
import { countOf, withUnit } from '../answerModel.mjs';
import { QUICK_IDS } from '../quickNetwork.mjs';
import { longestTimeFor } from '../quickArcFlash.mjs';
import { describeArcFlash, roundedUp } from './networkAnswers.mjs';

/** @typedef {import('../answerModel.mjs').AnswerInput} AnswerInput */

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
      outside ? 'Change the voltage, current, gap, enclosure width or working distance, or use another method.' : `${energy <= 1.2 ? 'A second-degree burn on bare skin starts at about 1.2 cal/cm².' : energy > 40 ? 'Energized work is generally not permitted.' : `Whoever works there needs clothing and PPE rated at least ${withUnit(roundedUp(location.minimumArcRatingCalCm2), 'cal/cm²', 1)}.`}`,
      outside ? '' : `The arc flash boundary is ${withUnit(location.boundary / MM_PER_FOOT, 'ft', 1)}.${energy > 1.2 ? ' Everyone closer than that needs protection.' : ''}`,
      outside ? '' : faster.trim(),
    ].filter(Boolean).join(' '),
    next: [],
  };
}
