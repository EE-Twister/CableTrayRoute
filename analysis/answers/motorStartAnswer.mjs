// @ts-check
/** What the Motor Starting study says: the deepest voltage dip and the longest start, each against its criterion. */
import { countOf, numberOrNull, withUnit } from '../answerModel.mjs';
import { LONGEST_START_S } from '../motorStartProfile.mjs';

/** @template T @param {T[]} rows @param {(row: T) => number | null} sizeOf @returns {T | null} */
const largest = (rows, sizeOf) => rows.reduce((/** @type {T | null} */ best, row) => ((sizeOf(row) ?? -Infinity) > (best ? sizeOf(best) ?? -Infinity : -Infinity) ? row : best), null);
const nameOf = row => String(row?.label || row?.id || 'the motor');
const METHODS = { dol: 'started direct on line', vfd: 'on its drive', soft_starter: 'on its soft starter', wye_delta: 'started in wye', autotransformer: 'on its autotransformer' };

/** @param {any} study a saved motorStart result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeMotorStart(study) {
  /** @type {any[]} */
  const rows = (Array.isArray(study?.results) ? study.results : []).filter(row => numberOrNull(row?.voltageSagPct) !== null);
  if (!rows.length) return null;
  const maxSag = numberOrNull(study.criteria?.maxVoltageSagPct) ?? 15;
  const maxTime = numberOrNull(study.criteria?.maxAccelerationTimeSec) ?? 10;
  const deepest = /** @type {any} */ (largest(rows, row => numberOrNull(row.voltageSagPct)));
  const slowest = /** @type {any} */ (largest(rows, row => numberOrNull(row.accelTime)));
  const failed = rows.filter(row => row.voltageSagPct > maxSag || row.accelTime > maxTime);
  const stalled = slowest.accelTime >= LONGEST_START_S;
  const volts = numberOrNull(deepest.volts);
  const left = Array.isArray(study.notChecked) ? study.notChecked : [];
  const time = stalled ? `more than ${LONGEST_START_S} s` : withUnit(slowest.accelTime, 's', 1);
  const top = `The deepest voltage dip is ${withUnit(deepest.voltageSagPct, '%', 1)}, ${nameOf(deepest)} ${METHODS[deepest.starterType || deepest.type] || 'starting'}.`;
  return {
    headline: rows.length === 1
      ? `${nameOf(deepest)} pulls the voltage down by ${withUnit(deepest.voltageSagPct, '%', 1)} and takes ${time} to reach speed.`
      : `${failed.length ? `${countOf(failed.length, 'motors')} of ${rows.length} ${failed.length === 1 ? 'misses' : 'miss'} a criterion.` : `All ${rows.length} motors meet both criteria.`} ${top}`,
    measures: [
      { label: 'Deepest voltage dip', value: deepest.voltageSagPct, unit: '%', digits: 1, max: maxSag, item: nameOf(deepest) },
      { label: 'Longest time to reach speed', value: slowest.accelTime, unit: 's', digits: 1, max: maxTime, item: nameOf(slowest), ...(stalled ? { note: 'It does not reach speed in the 60 s this study looks at.' } : {}) },
    ],
    worst: failed.length ? { item: nameOf(failed[0].voltageSagPct > maxSag ? deepest : slowest), text: deepest.voltageSagPct > maxSag ? `${withUnit(deepest.voltageSagPct, '%', 1)} dip` : `${time} to reach speed` } : null,
    coverage: { done: rows.length, total: rows.length + left.length, unit: 'motors', missed: left },
    meaning: `${volts ? `${nameOf(deepest)} gets about ${withUnit(volts * (1 - deepest.voltageSagPct / 100), 'V', 0)} of ${withUnit(volts, 'V', 0)} at the first moment of its start. ` : ''}${deepest.voltageSagPct > maxSag ? 'Contactors on the same supply can drop out and lights can dim.' : slowest.accelTime > maxTime ? 'A long start heats the motor and can trip its overload protection.' : 'The supply is stiff enough for these starts, one motor at a time.'}`,
    next: [
      ...(failed.length ? [{ label: `Try another starter for ${nameOf(deepest.voltageSagPct > maxSag ? deepest : slowest)}`, action: 'starter' }] : []),
      { label: 'Check the voltage while it runs', href: 'loadFlow.html' },
    ],
  };
}
