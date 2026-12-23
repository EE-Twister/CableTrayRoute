// @ts-check
/** What the generator dispatch says: can the fleet carry the demand, and what does the cheapest split cost. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

/** MW with enough digits for a plant of a few MW as well as for a grid. @param {number} size the largest value beside it */
export const mwDigits = size => (size < 10 ? 3 : size < 100 ? 2 : 1);
const money = (value, digits = 0) => `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

/** @param {any} study a saved optimalPowerFlow result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeDispatch(study) {
  /** @type {any[]} */
  const units = Array.isArray(study?.dispatch) ? study.dispatch : [];
  const required = numberOrNull(study?.requiredGenMW);
  if (!units.length || required === null) return null;
  const most = units.reduce((sum, unit) => sum + unit.pmax, 0);
  const least = units.reduce((sum, unit) => sum + unit.pmin, 0);
  const digits = mwDigits(most);
  const mw = value => withUnit(value, 'MW', digits);
  const fleet = units.length === 1 ? units[0].name : `The ${countOf(units.length, 'generators')}`;
  const range = { label: 'Demand with losses, against what the fleet can give', value: Number(required.toFixed(6)), unit: 'MW', digits, max: Number(most.toFixed(6)), min: Number(least.toFixed(6)), limitName: 'fleet' };
  if (study.feasible === false) {
    const short = required > most;
    return {
      status: 'fail',
      headline: short ? `${fleet} can’t carry the demand. ${mw(required - most)} is not served.` : `${fleet} can’t run this low. ${mw(least - required)} is more than the demand.`,
      measures: [range],
      meaning: short ? 'Add a generator, or shed load.' : 'Take a generator off, or find more load. Each one has a smallest output that it can run at.',
      notes: ['Only fuel cost and the limits of each generator are looked at. Lines, voltage and start-up are not.'],
    };
  }
  const largest = units.reduce((high, unit) => (unit.pmax > high.pmax ? unit : high), units[0]);
  const without = most - largest.pmax;
  const saving = numberOrNull(study.savingsPerHr) ?? 0;
  const full = units.filter(unit => unit.atLimit === 'max' && unit.pmax > unit.pmin);
  return {
    headline: `${fleet} ${units.length === 1 ? 'carries' : 'carry'} ${mw(required)} for ${money(study.totalCostPerHr, study.totalCostPerHr < 100 ? 2 : 0)} an hour, the lowest cost.`,
    measures: [
      range,
      { label: 'Cost of one more MW for an hour', value: study.systemLambda, unit: '$/MWh', digits: 2 },
      { label: 'Saved against an equal share of each range', value: saving, unit: '$/h', digits: saving < 100 ? 2 : 0 },
    ],
    worst: null,
    meaning: `${units.length > 1 ? without >= required ? `If ${largest.name}, the largest, trips, the others can still carry it all.` : `If ${largest.name}, the largest, trips, the others can give ${mw(without)}, so ${mw(required - without)} has to go off.` : 'With one generator there is nothing to fall back on.'}${full.length ? ` ${full.map(unit => unit.name).join(' and ')} ${full.length === 1 ? 'runs' : 'run'} at the maximum.` : ''}`,
    next: [{ label: 'Check voltages and cables in Load Flow', href: 'loadFlow.html' }],
    notes: ['Only fuel cost and the limits of each generator are looked at. Lines, voltage and start-up are not.', ...(study.lossesMW > 0 ? [`${mw(study.lossesMW)} of it is losses, as a flat ${tidyNumber(study.inputs?.lossPercent ?? 0, 1)}% of the demand.`] : [])],
  };
}
