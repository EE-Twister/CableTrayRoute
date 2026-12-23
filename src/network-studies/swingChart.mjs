// @ts-check
/** The rotor angle over time, from a new result or a saved one. */
import { simulateSwingEquation } from '../../analysis/transientStability.mjs';

const POINTS = 400;
const DEG = 180 / Math.PI;

/** @param {any} list @returns {number[]} an array, whatever a store made of it */
const listOf = list => (Array.isArray(list) || ArrayBuffer.isView(list) ? Array.from(/** @type {any} */ (list)) : list && typeof list === 'object' ? Object.values(list) : []).map(Number);

/** The swing with at most a few hundred points in plain lists. @param {any} simulation from simulateSwingEquation() */
export function savedSwing(simulation) {
  const step = Math.max(1, Math.ceil(simulation.time.length / POINTS));
  const thin = list => listOf(list).filter((_, index, all) => index % step === 0 || index === all.length - 1).map(value => Number(value.toPrecision(7)));
  return { ...simulation, time: thin(simulation.time), delta: thin(simulation.delta), omega: thin(simulation.omega) };
}

/** @param {any} result @returns {import('../components/chartKit.mjs').LineModel | null} */
export function angleChart(result) {
  let { time, delta } = result.simulation || {};
  [time, delta] = [listOf(time), listOf(delta)];
  if (time.length < 2 || time.length !== delta.length || ![...time, ...delta].every(Number.isFinite)) {
    try {
      const swing = savedSwing(simulateSwingEquation({ ...result.inputs, delta0: result.delta0 ?? Math.asin(result.inputs.Pm / result.inputs.Pmax_pre), t_fault: 0 }));
      [time, delta] = [swing.time, swing.delta];
    } catch {
      return null;
    }
  }
  const limit = result.equalArea?.feasible ? Number(result.equalArea.deltaMax_deg) : 180;
  /** @type {Array<[number, number]>} */
  const points = [];
  // Once it is out of step the angle runs away, which says nothing more.
  for (let index = 0; index < time.length; index += 1) {
    points.push([time[index], delta[index] * DEG]);
    if (Math.abs(delta[index] * DEG) > Math.max(200, limit * 1.3)) break;
  }
  return {
    type: 'line', title: 'Rotor angle after the fault', x: { label: 'Time', unit: 's' }, y: { label: 'Rotor angle', unit: '°', digits: 0 },
    series: [{ name: 'Rotor angle', points }],
    limits: [{ value: limit, label: `Limit ${Math.round(limit)}°` }, { value: Number(result.inputs.t_clear), axis: 'x', label: 'Fault cleared' }],
    marker: { x: Number(result.inputs.t_clear), label: 'Time' },
  };
}
