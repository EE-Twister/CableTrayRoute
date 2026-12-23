// @ts-check
/**
 * The colors of the Ground Grid map and the scale that explains them. Both go by the voltage as a share of its limit, for
 * the check that is shown: touch or step. So a red square and a pointer past the limit always say the same.
 */
import { h, label, line, rect } from '../components/svgKit.mjs';

/** Color by share of the limit: green well below it, yellow at half, orange near it, red from the limit on. */
const STOPS = [[0, 145], [0.5, 48], [0.85, 24], [1, 0]];

/** @param {number} share voltage over limit */
export function shareHue(share) {
  const at = Math.min(1, Math.max(0, share));
  const next = Math.max(1, STOPS.findIndex(([from]) => at <= from));
  const [[a, hueA], [b, hueB]] = [STOPS[next - 1], STOPS[next]];
  return Math.round(hueA + ((at - a) / (b - a)) * (hueB - hueA));
}

/**
 * The check the map shows: the one chosen, or the one closer to its limit.
 * @param {any} result @param {string} chosen 'governing', 'touch' or 'step'
 * @returns {{ kind: 'touch' | 'step', name: string, value: number, limit: number, share: number }}
 */
export function shownCheck(result, chosen = 'governing') {
  const touch = { kind: /** @type {const} */ ('touch'), name: 'Touch voltage', value: result.Em, limit: result.Etouch, share: result.Em / Math.max(result.Etouch, 1) };
  const step = { kind: /** @type {const} */ ('step'), name: 'Step voltage', value: result.Es, limit: result.Estep, share: result.Es / Math.max(result.Estep, 1) };
  if (chosen === 'touch') return touch;
  if (chosen === 'step') return step;
  return step.share > touch.share ? step : touch;
}

/** The scale, with (x, y) its top left corner. 82 high. @param {ReturnType<typeof shownCheck>} check @param {{ x: number, y: number, width: number }} place */
export function voltageScaleNode(check, { x, y, width }) {
  const [left, barWidth, barY] = [x + 14, width - 28, y + 38];
  const most = Math.max(check.limit, check.value) * 1.15;
  const at = volts => left + Math.min(1, volts / most) * barWidth;
  const steps = 48;
  return h('g', { class: 'grid-step-scale' },
    rect(x, y, width, 82, 'grid-step-scale-box', { rx: 8 }),
    label(left, y + 20, `${check.name}, share of its limit`, { size: 13, bold: true, className: 'grid-step-scale-title' }),
    Array.from({ length: steps }, (_, index) => rect(left + (index * barWidth) / steps, barY, barWidth / steps + 0.5, 12, '', { fill: `hsl(${shareHue(((index + 0.5) / steps) * (most / check.limit))}, 72%, 48%)` })),
    line(at(check.limit), barY - 5, at(check.limit), barY + 17, 'grid-step-scale-limit-line'),
    h('polygon', { points: `${at(check.value)},${barY - 1} ${at(check.value) - 5},${barY - 9} ${at(check.value) + 5},${barY - 9}`, class: 'grid-step-scale-marker' }),
    label(left, barY + 34, `▾ Here: ${check.value.toFixed(0)} V, ${Math.round(check.share * 100)}%`, { size: 13, className: 'grid-step-scale-limit' }),
    label(left + barWidth, barY + 34, `| Limit: ${check.limit.toFixed(0)} V`, { size: 13, anchor: 'end', className: 'grid-step-scale-limit' }));
}
