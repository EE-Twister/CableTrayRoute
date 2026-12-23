// @ts-check
/** What the flicker study says: short and long-term flicker against their limits, and by how much a step must shrink or slow down. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';
import { allowedRatePerHour, allowedStepPercent, PLT_LIMIT, PST_LIMIT, PST_PASS_THRESHOLD } from '../voltageFlicker.mjs';

/** @param {any} result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeVoltageFlicker(result) {
  const steps = Array.isArray(result?.loadStepResults) ? result.loadStepResults : [];
  const worst = steps.reduce((/** @type {any} */ most, /** @type {any} */ step) => (Number(step.pst) > Number(most?.pst ?? -1) ? step : most), null);
  // Results saved before the steps were added together only hold the worst one.
  const pst = numberOrNull(result?.combinedPst) ?? numberOrNull(result?.worstPst);
  if (!worst || pst === null) return null;
  const plt = numberOrNull(result.plt);
  const over = pst > PST_LIMIT;
  const overLong = plt !== null && plt > PLT_LIMIT;
  const name = worst.label && worst.label !== 'Load Step' ? worst.label : 'the largest step';
  const allowed = allowedStepPercent(worst.repetitionsPerHour, over ? PST_LIMIT : PST_PASS_THRESHOLD);
  const rate = allowedRatePerHour(worst.deltaVPercent);
  const smaller = worst.deltaVPercent > 0 ? (worst.loadKw * allowed) / worst.deltaVPercent : null;
  const measured = result.pltSource === 'measured';
  return {
    headline: over ? `People will see the lights flicker. Pst is ${tidyNumber(pst, 2)}, and the limit is ${PST_LIMIT}.`
      : overLong ? `Short-term flicker is within its limit at ${tidyNumber(pst, 2)}. Long-term flicker is not: ${tidyNumber(plt, 2)}, limit ${PLT_LIMIT}.`
        : pst > PST_PASS_THRESHOLD ? `Flicker is under the limit but above the planning level of ${PST_PASS_THRESHOLD}. Pst is ${tidyNumber(pst, 2)}.`
          : plt !== null && plt > PLT_LIMIT * PST_PASS_THRESHOLD ? `Short-term flicker is low at ${tidyNumber(pst, 2)}, but long-term flicker is close to its limit of ${PLT_LIMIT}, at ${tidyNumber(plt, 2)}.`
          : `Flicker is not a problem here. Pst is ${tidyNumber(pst, 2)}, and the limit is ${PST_LIMIT}.`,
    measures: [
      { label: steps.length > 1 ? 'Short-term flicker (Pst), all steps together' : 'Short-term flicker (Pst)', value: pst, digits: 2, max: PST_LIMIT },
      {
        label: 'Long-term flicker (Plt)', value: plt, digits: 2, max: PLT_LIMIT,
        note: measured ? 'From the measured series.' : 'Estimated, as if the short-term value lasted two hours.',
      },
    ],
    worst: { item: name, text: `a change of ${withUnit(worst.deltaVPercent, '%', 2)}, ${tidyNumber(worst.repetitionsPerHour)} times an hour, Pst ${tidyNumber(worst.pst, 2)}` },
    meaning: over
      ? `${name[0].toUpperCase()}${name.slice(1)} alone would meet the limit with a step of ${withUnit(smaller, 'kW', 0)} or less at the same rate${rate ? `, or at ${tidyNumber(rate, rate < 10 ? 1 : 0)} times an hour with the same step` : '. Fewer starts don’t help, because even one is too much'}.`
      : `At its rate ${name} could change the voltage by up to ${withUnit(allowedStepPercent(worst.repetitionsPerHour), '%', 2)} before the short-term limit is reached.`,
    notes: [steps.length > 1 ? `${countOf(steps.length, 'steps')} are added together.` : ''],
    next: over || overLong ? [{ label: 'Change the load steps', action: 'steps' }] : [],
  };
}
