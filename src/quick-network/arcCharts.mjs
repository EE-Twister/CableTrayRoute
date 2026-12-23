// @ts-check
/** Energy against clearing time for one place, for the chart of both the quick and the project arc flash. */
import { energyAgainstTime } from '../../analysis/quickArcFlash.mjs';

const TIMES = [0.01, 0.02, 0.03, 0.05, 0.08, 0.1, 0.15, 0.2, 0.3, 0.5, 0.8, 1, 1.5, 2, 3];

/**
 * @param {any} location one place of an arc flash result
 * @param {{ name?: string }} [options]
 * @returns {any} a chart model of chartKit.mjs, or null when the result can't be followed
 */
export function energyTimeChart(location, { name = 'Incident energy' } = {}) {
  const now = Number(location?.clearingTime);
  if (!(now > 0) || !(location?.incidentEnergy > 0)) return null;
  const times = [...new Set([...TIMES, now, ...(now > 3 ? [now * 1.5] : [])])].sort((a, b) => a - b);
  const curve = energyAgainstTime(location, times);
  if (!curve.length) return null;
  // Several devices that open one after another don't follow one curve, so today's point would lie beside it.
  const here = curve.find(point => point.time === now);
  if (!here || Math.abs(here.energy - location.incidentEnergy) > Math.max(0.01, location.incidentEnergy * 0.02)) return null;
  const status = location.incidentEnergy > 40 ? 'fail' : location.incidentEnergy > 1.2 ? 'warn' : 'pass';
  return {
    type: 'line', title: 'Energy against clearing time',
    x: { label: 'Clearing time', unit: 's', scale: 'log' }, y: { label: 'Incident energy', unit: 'cal/cm²', scale: 'log' },
    series: [{ name, points: curve.map(point => [point.time, point.energy]) }],
    limits: [{ value: 40, label: '40 cal/cm²', name: '40 cal/cm²' }, { value: 1.2, label: '1.2 cal/cm²: burn' }],
    points: [{ x: now, y: location.incidentEnergy, label: 'Now', status }],
    marker: { x: now },
  };
}
