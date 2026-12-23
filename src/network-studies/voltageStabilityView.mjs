// @ts-check
/** The two curves of Voltage Stability, and the network as it is entered on that page. */
import { tidyNumber } from '../../analysis/answerModel.mjs';

/** Range A of ANSI C84.1 for the service voltage. */
export const RANGE_A_LOW = 0.95;
const MOST_LINES = 4;
const NAMES = { slack: 'utility', PV: 'generator', PQ: 'motor' };

/** kW for a plant, MW for a grid. @param {number} mostMW */
export const loadUnit = mostMW => (mostMW < 10 ? { unit: 'kW', times: 1000 } : { unit: 'MW', times: 1 });

/** 1, 2 or 5 with zeros, not below `value`. @param {number} value */
export function roundUp(value) {
  const decade = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 5, 10].find(step => step * decade >= value * (1 - 1e-9)) || 10) * decade;
}

/** A reactive power range that suits the load, in kvar. @param {number} totalKw */
export function reactiveRange(totalKw) {
  const most = totalKw > 0 ? roundUp(totalKw) : 100;
  return { min: -most, max: most, step: most / 20 };
}

/** Room under the lowest line, so that a limit is never the edge of the chart. @param {number[]} values @param {number} limit */
const floorUnder = (values, limit) => Math.floor((Math.min(limit, ...values.filter(Number.isFinite)) - 0.01) * 50) / 50;

/**
 * Load against voltage: the buses that end lowest, today's load, the limits and the room between.
 * @param {any} result @param {(id: string) => string} [nameOf]
 * @returns {import('../components/chartKit.mjs').LineModel | null}
 */
export function loadCurve(result, nameOf = String) {
  const points = (result?.pvCurve?.points || []).filter(point => point.converged);
  if (points.length < 2) return null;
  const slack = new Set((result.inputs?.buses || []).filter(bus => String(bus.type).toLowerCase() === 'slack').map(bus => bus.id));
  const last = points[points.length - 1];
  const buses = last.buses.filter(bus => !slack.has(bus.id)).sort((a, b) => a.Vm - b.Vm).slice(0, MOST_LINES).map(bus => bus.id);
  const { unit, times } = loadUnit(last.totalLoadMW);
  const limit = result.pvCurve.minVoltagePu ?? 0.9;
  const today = points[0].totalLoadMW * times;
  const room = result.summary?.voltageLimitedMarginMW;
  const end = Number.isFinite(room) ? today + room * times : last.totalLoadMW * times;
  const series = buses.map(id => ({ name: nameOf(id), points: points.map(point => /** @type {[number, number]} */ ([point.totalLoadMW * times, point.buses.find(bus => bus.id === id)?.Vm ?? NaN])) }));
  return {
    type: 'line', title: 'Voltage as the load grows', x: { label: 'Total load', unit }, y: { label: 'Voltage', unit: 'pu', digits: 3, min: floorUnder(series.flatMap(item => item.points.map(point => point[1])), limit) }, series,
    limits: [
      { value: today, axis: 'x', label: 'Today' }, { value: limit, label: `Lowest accepted ${tidyNumber(limit, 2)}` },
      ...(Math.abs(limit - RANGE_A_LOW) > 0.004 ? [{ value: RANGE_A_LOW, label: `${RANGE_A_LOW}, ANSI C84.1 Range A` }] : []),
    ],
    bands: end > today ? [{ from: today, to: end, axis: 'x', status: 'pass', label: 'Room left' }] : [],
    marker: { x: today, label: 'Load' },
  };
}

/** Reactive power against voltage at one bus. @param {any} result @param {(id: string) => string} [nameOf] @returns {import('../components/chartKit.mjs').LineModel | null} */
export function reactiveCurve(result, nameOf = String) {
  const points = (result?.qvCurve?.points || []).filter(point => point.converged);
  if (points.length < 2) return null;
  const { unit, times } = loadUnit(Math.max(...points.map(point => Math.abs(point.qInjMvar))));
  const limit = result.pvCurve?.minVoltagePu ?? 0.9;
  return {
    type: 'line', title: `Voltage at ${nameOf(result.summary?.targetBusId)} as reactive power is added`, x: { label: 'Reactive power added there', unit: unit === 'kW' ? 'kvar' : 'Mvar' }, y: { label: 'Voltage', unit: 'pu', digits: 3, min: floorUnder(points.map(point => point.voltage), limit) },
    series: [{ name: nameOf(result.summary?.targetBusId), points: points.map(point => [point.qInjMvar * times, point.voltage]) }],
    limits: [{ value: limit, label: `Lowest accepted ${tidyNumber(limit, 2)}` }, ...(points[0].qInjMvar < 0 && points[points.length - 1].qInjMvar > 0 ? [{ value: 0, axis: /** @type {const} */ ('x'), label: 'Today' }] : [])],
    marker: { x: 0, label: 'Reactive power added' },
  };
}

/** The buses and branches as typed. @param {any[]} buses @param {any} [profile] voltages at today's load, by bus @returns {import('./networkPicture.mjs').NetworkPicture} */
export function enteredPicture(buses, profile = null) {
  return {
    title: 'The network you entered', roots: buses.filter(bus => String(bus.type).toLowerCase() === 'slack').map(bus => bus.id),
    nodes: buses.map(bus => ({
      id: bus.id, name: bus.id || '?', kind: NAMES[bus.type] || 'bus',
      text: [bus.type === 'slack' ? `${bus.baseKV || '?'} kV` : `${tidyNumber(bus.Pd || 0)} kW`, bus.Pg > 0 ? `${tidyNumber(bus.Pg)} kW made` : '', profile?.[bus.id] ? `${profile[bus.id].toFixed(3)} pu` : ''].filter(Boolean).join(', '),
    })),
    links: buses.flatMap(bus => (bus.connections || []).map((branch, index) => ({ id: `${bus.id}-${index}`, from: bus.id, to: branch.target, text: `${tidyNumber(branch.r)} + j${tidyNumber(branch.x)} Ω` }))),
  };
}
