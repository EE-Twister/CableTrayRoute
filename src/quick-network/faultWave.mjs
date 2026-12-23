// @ts-check
/** What the four currents of IEC 60909 are: the fault current over time, with each one marked on it. */
import { tidyNumber, withUnit } from '../../analysis/answerModel.mjs';

/** @param {any} result @returns {number | null} R/X behind the peak factor, from κ = 1.02 + 0.98 e^(-3 R/X) */
function resistanceShare(result) {
  const rest = (Number(result?.kappa) - 1.02) / 0.98;
  return rest > 0 && rest < 1 ? -Math.log(rest) / 3 : rest >= 1 ? 0 : null;
}

/**
 * The current after a fault that starts as the voltage passes zero: i(t) = √2 I″k (sin(ω t - φ) + sin φ e^(-ω t R/X)),
 * with tan φ = X/R. Its first peak is ip to within a few percent; the point shows the ip of the study.
 * @param {any} result one location of an IEC run
 * @param {{ freqHz?: number, minTimeDelayS?: number }} [options]
 * @returns {import('../components/chartKit.mjs').ChartModel | null}
 */
export function faultWaveChart(result, { freqHz = 50, minTimeDelayS = 0.05 } = {}) {
  const [initial, peak, breaking] = [result?.threePhaseKA, result?.ip, result?.Ib].map(Number);
  const share = resistanceShare(result);
  if (!(initial > 0) || !(peak > 0) || !(breaking > 0) || share === null) return null;
  const cycle = 1000 / freqHz;
  const end = Math.max(4 * cycle, minTimeDelayS * 1000 + cycle);
  const steps = Math.round((end / cycle) * 24);
  const angle = Math.atan2(1, share);
  const at = (/** @type {number} */ ms) => Math.SQRT2 * initial * (Math.sin((2 * Math.PI * ms) / cycle - angle) + Math.sin(angle) * Math.exp((-2 * Math.PI * ms * share) / cycle));
  const wave = Array.from({ length: steps + 1 }, (_, index) => /** @type {[number, number]} */ ([(index * end) / steps, at((index * end) / steps)]));
  const highest = wave.reduce((most, point) => (point[1] > most[1] ? point : most));
  const delay = minTimeDelayS * 1000;
  return {
    type: 'line', title: 'The fault current over time',
    x: { label: 'Time after the fault', unit: 'ms', min: 0, max: end }, y: { label: 'Current', unit: 'kA' },
    series: [
      { name: 'Current', points: wave },
      { name: 'Its RMS value', points: breaking < initial * 0.995 ? [[0, initial], [delay, breaking]] : [[0, initial], [end, initial]] },
    ],
    points: [{ x: highest[0], y: peak, label: `Peak ${tidyNumber(peak, 1)}` }, { x: delay, y: breaking, label: `Ib ${tidyNumber(breaking, 1)}` }],
  };
}

/** Each current with what to compare it with. @param {any} result @param {{ faultDurationS?: number, minTimeDelayS?: number }} [options] @returns {Array<{ name: string, value: string, use: string }>} */
export function iecCurrentsExplained(result, { faultDurationS = 1, minTimeDelayS = 0.05 } = {}) {
  const kA = (/** @type {any} */ value) => (Number.isFinite(value) ? withUnit(value, 'kA', 2) : '–');
  return [
    { name: 'Initial, I″k3', value: kA(result.threePhaseKA), use: 'The RMS current in the first moment. The other three follow from it.' },
    { name: 'Peak, ip', value: kA(result.ip), use: 'The highest instant. Busbars have to withstand it and switches have to close on it.' },
    { name: 'Breaking, Ib', value: kA(result.Ib), use: `What a breaker has to interrupt ${tidyNumber(minTimeDelayS, 3)} s after the fault.` },
    { name: 'Thermal, Ith', value: kA(result.Ith), use: `The steady current that heats as much over ${tidyNumber(faultDurationS, 2)} s. Compare it with the short-time rating.` },
  ];
}
