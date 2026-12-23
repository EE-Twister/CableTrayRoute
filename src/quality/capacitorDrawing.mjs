/** The power triangle before and after: what the bank takes off the reactive power. */
import { h, label, line } from '../components/svgKit.mjs';
import { dimension, part } from '../components/sketchParts.mjs';
import { tidyNumber } from '../../analysis/answerModel.mjs';

export const title = 'Power triangle before and after';
export const fields = {
  power: { input: '#p-kw', label: 'Real power load', unit: 'kW' },
  now: { input: '#pf-existing', label: 'Existing power factor' },
  target: { input: '#pf-target', label: 'Target power factor' },
};

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const tangent = pf => Math.tan(Math.acos(clamp(pf, 0.01, 1)));

export function draw({ power, now, target }, { width }) {
  const base = 176;
  const left = 14;
  const [steep, flat] = [tangent(now.num(0.8)), tangent(target.num(0.95))];
  const right = clamp(left + 128 / Math.max(steep, flat, 0.05), left + 100, width - 128);
  // One scale for both, so the two slopes can be compared.
  const rise = Math.min((right - left), 128 / Math.max(steep, flat, 0.05));
  const [before, after] = [Math.min(128, rise * steep), Math.min(128, rise * flat)];
  const known = now.number > 0 && now.number <= 1 && target.number > 0 && target.number <= 1 && power.number > 0;
  const kvar = known ? power.number * (steep - flat) : null;
  const saved = kvar === null ? '? kvar' : kvar <= 0 ? 'none' : `${tidyNumber(kvar, kvar < 10 ? 1 : 0)} kvar`;
  const top = Math.min(base - before, base - after);
  return {
    height: 214,
    description: `${power.text} at a power factor of ${now.text}, to be raised to ${target.text}. The bank has to give ${saved}`,
    parts: [
      part('power', line(left, base, right, base, 'sk-line'), label((left + right) / 2, base + 20, power.text, { anchor: 'middle' })),
      line(right, base, right, top, 'sk-thin'),
      part('now', line(left, base, right, base - before, 'sk-line'), line(left, 14, left + 20, 14, 'sk-line'), label(left + 28, 18, `Now ${now.text}`)),
      part('target', line(left, base, right, base - after, 'sk-force-line'), line(left, 32, left + 20, 32, 'sk-force-line'), label(left + 28, 36, `Target ${target.text}`)),
      before - after > 0.5
        ? h('g', {}, dimension({ x1: right, y1: base - before, x2: right, y2: base - after, offset: 12, text: `Bank ${saved}` }))
        : label(right + 14, base - before + 4, known ? 'No bank needed' : `Bank ${saved}`),
    ],
  };
}
