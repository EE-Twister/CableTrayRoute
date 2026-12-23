// @ts-check
/** What the Motor Starting study says: the deepest voltage dip and the longest start, each against its criterion. */
import { countOf, numberOrNull, withUnit } from '../answerModel.mjs';
import { supplyUnconfirmed, unconfirmedWords } from '../motorStartCalc.mjs';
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
  const untimed = rows.filter(row => numberOrNull(row.accelTime) === null);
  // Values that came with the library symbol: they can fail a motor and never pass it.
  const unconfirmed = rows.filter(row => row.unconfirmed?.length);
  const full = rows.filter(row => numberOrNull(row.accelTime) !== null && !row.unconfirmed?.length);
  const failed = rows.filter(row => row.voltageSagPct > maxSag || row.accelTime > maxTime || row.reachedSpeed === false);
  const stalled = Boolean(slowest) && (slowest.reachedSpeed === false || (slowest.accelTime >= LONGEST_START_S && slowest.starterType !== 'vfd'));
  const volts = numberOrNull(deepest.volts);
  const left = [...(Array.isArray(study.notChecked) ? study.notChecked : []), ...untimed.map(row => ({ label: nameOf(row), reason: `needs its load torque for the time to reach speed${row.starterType === 'wye_delta' ? ' and the dip at the change to delta' : ''}` })),
    ...unconfirmed.map(row => ({ label: nameOf(row), reason: `nobody confirmed its ${unconfirmedWords(row.unconfirmed)}, which came with the library symbol` }))];
  const total = rows.length + (Array.isArray(study.notChecked) ? study.notChecked.length : 0);
  const time = !slowest ? '' : stalled ? `more than ${LONGEST_START_S} s` : withUnit(slowest.accelTime, 's', 1);
  const top = `The deepest voltage dip is ${withUnit(deepest.voltageSagPct, '%', 1)}, ${nameOf(deepest)} ${METHODS[deepest.starterType || deepest.type] || 'starting'}.`;
  return {
    headline: rows.length === 1
      ? `${nameOf(deepest)} pulls the voltage down by ${withUnit(deepest.voltageSagPct, '%', 1)}${slowest ? ` and takes ${time} to reach speed.` : '. Its time to reach speed is not worked out.'}`
      : `${failed.length ? `${countOf(failed.length, 'motors')} of ${rows.length} ${failed.length === 1 ? 'misses' : 'miss'} a criterion.` : untimed.length ? `No motor misses a criterion, but the time to reach speed is not worked out for ${countOf(untimed.length, 'motors')} of ${rows.length}.` : unconfirmed.length ? `No motor misses a criterion, but ${countOf(unconfirmed.length, 'motors')} of ${rows.length} ${unconfirmed.length === 1 ? 'rests' : 'rest'} on values that nobody confirmed.` : `All ${rows.length} motors meet both criteria.`} ${top}`,
    measures: [
      { label: 'Deepest voltage dip', value: deepest.voltageSagPct, unit: '%', digits: 1, max: maxSag, item: nameOf(deepest), ...(supplyUnconfirmed(deepest.unconfirmed) ? { note: `Nobody confirmed the ${unconfirmedWords(deepest.unconfirmed.filter(part => supplyUnconfirmed([part])))}.` } : deepest.checks?.voltageSag === null ? { note: 'In wye only. The change to delta is not checked.' } : {}) },
      { label: 'Longest time to reach speed', value: slowest ? slowest.accelTime : null, unit: 's', digits: 1, max: maxTime, ...(slowest ? { item: nameOf(slowest) } : { note: 'It needs the load torque.' }), ...(stalled ? { status: /** @type {'fail'} */ ('fail'), note: 'It does not reach speed in the 60 s this study looks at.' } : {}) },
    ],
    worst: failed.length ? { item: nameOf(failed[0].voltageSagPct > maxSag ? deepest : slowest), text: deepest.voltageSagPct > maxSag ? `${withUnit(deepest.voltageSagPct, '%', 1)} dip` : `${time} to reach speed` } : null,
    coverage: { done: full.length, total, unit: 'motors', missed: left, ...(untimed.length && !unconfirmed.length ? { text: `The dip was checked for ${countOf(rows.length, 'motors')} of ${total}, the time to reach speed for ${rows.length - untimed.length}.` } : {}) },
    meaning: `${volts ? `${nameOf(deepest)} gets about ${withUnit(volts * (1 - deepest.voltageSagPct / 100), 'V', 0)} of ${withUnit(volts, 'V', 0)} at the deepest point of its start. ` : ''}${deepest.voltageSagPct > maxSag ? 'Contactors on the same supply can drop out and lights can dim.' : stalled || slowest?.accelTime > maxTime ? 'A long start heats the motor and can trip its overload protection.' : unconfirmed.some(row => supplyUnconfirmed(row.unconfirmed)) ? '' : `The supply is stiff enough for these starts, one motor at a time.${untimed.length ? ' Enter the load torque to check the time as well.' : ''}`}${unconfirmed.length ? ' Enter the real values of the motors named above, or confirm the ones they have.' : ''}`.replace(/  +/g, ' '),
    next: [
      ...(failed.length ? [{ label: `Try another starter for ${nameOf(deepest.voltageSagPct > maxSag ? deepest : slowest)}`, action: 'starter' }] : []),
      { label: 'Check the voltage while it runs', href: 'loadFlow.html' },
    ],
  };
}
