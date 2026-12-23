/** Impedance against harmonic order, with a band around each order that the loads make and each resonance named. Used by Frequency Scan and Harmonics. */
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { judgeResonance, orderName, RESONANCE_DANGER } from '../../analysis/resonanceRisk.mjs';

const RISK_STATUS = { danger: 'fail', caution: 'warn', low: 'pass', safe: 'pass' };

/** "9.2, clear of 7 and 11" @param {number} order @param {readonly number[]} present */
export function placeInWords(order, present) {
  const { risk, nearest } = judgeResonance(order, present);
  const at = tidyNumber(order, 1);
  if (risk === 'unjudged') return at;
  if (risk === 'danger') return `${at}, on the ${orderName(nearest)}`;
  if (risk === 'caution') return `${at}, near the ${orderName(nearest)}`;
  const below = present.filter(item => item < order).pop();
  const above = present.find(item => item > order);
  return `${at}, clear of ${[below, above].filter(Boolean).join(' and ')}`;
}

/**
 * @param {{ points: Array<{ order: number, z: number }>, resonances: Array<{ order: number, z: number, parallel: boolean, risk: string }>, present: readonly number[], unit: string }} scan
 *   A resonance between two scanned points is put on the curve, so that its peak isn't cut off.
 */
export function resonanceModel({ points, resonances, present, unit }) {
  const curve = [...points, ...resonances].filter(point => point.order > 0 && point.z > 0).map(point => [point.order, point.z]).sort((a, b) => a[0] - b[0]);
  const [from, to] = [curve[0]?.[0] ?? 1, curve.at(-1)?.[0] ?? 25];
  const peaks = resonances.filter(point => point.parallel && point.z > 0);
  const worst = [...peaks].sort((a, b) => (judgeResonance(a.order, present).distance ?? 0) - (judgeResonance(b.order, present).distance ?? 0))[0];
  return {
    type: 'line', title: 'Impedance against harmonic order', height: 320,
    description: 'A peak is a parallel resonance. Harmonic current of that order is amplified.',
    x: { label: 'Harmonic order', min: from, max: to }, y: { label: 'Impedance', unit, scale: 'log' },
    series: [{ name: 'Impedance at the bus', points: curve }],
    bands: present.filter(order => order >= from && order <= to).map(order => ({ axis: 'x', from: order - RESONANCE_DANGER, to: order + RESONANCE_DANGER, label: String(order), status: 'fail' })),
    points: peaks.map(peak => ({ x: peak.order, y: peak.z, label: placeInWords(peak.order, present), status: RISK_STATUS[judgeResonance(peak.order, present).risk] || 'na' })),
    ...(worst ? { marker: { x: worst.order } } : {}),
  };
}
