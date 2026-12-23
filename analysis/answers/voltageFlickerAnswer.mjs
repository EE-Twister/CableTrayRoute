// @ts-check
/** What the flicker study says: short and long-term flicker against their limits, and by how much a step must shrink or slow down. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';
import { HIGHEST_START_POWER_FACTOR } from '../motorStartStep.mjs';
import { allowedRatePerHour, allowedStepPercent, PLT_LIMIT, PST_LIMIT, PST_PASS_THRESHOLD } from '../voltageFlicker.mjs';

/** Motor starts with the power factor of a running motor, by name. @param {any} result @returns {string[]} */
const runningAsStart = result => (result.inputs?.loadSteps || [])
  .filter((/** @type {any} */ step) => step.type === 'Motor Start' && (step.powerFactor ?? result.inputs.loadPowerFactor ?? 0) > HIGHEST_START_POWER_FACTOR)
  .map((/** @type {any} */ step) => step.label || 'the motor');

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
  const running = runningAsStart(result);
  // A pass on the running power of a motor says nothing about its start.
  const unproven = running.length > 0 && !over && !overLong;
  return {
    ...(unproven ? { status: /** @type {'warn'} */ ('warn'), label: 'Check the motor start' } : {}),
    headline: unproven ? `Pst is ${tidyNumber(pst, 2)}, but ${running.length === 1 ? `the start of ${running[0]} was entered` : `${running.length} motor starts were entered`} with a running power factor.`
      : over ? `People will see the lights flicker. Pst is ${tidyNumber(pst, 2)}, and the limit is ${PST_LIMIT}.`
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
    notes: [running.length ? 'A motor that starts across the line draws about six times its running kVA at a power factor of 0.2 to 0.4. Enter that power and power factor on its row, or call the row Other if the load is only switched on.' : '', steps.length > 1 ? `${countOf(steps.length, 'steps')} are added together.` : ''],
    next: over || overLong || unproven ? [{ label: 'Change the load steps', action: 'steps' }] : [],
  };
}
