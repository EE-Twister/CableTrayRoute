/** What voltage and frequency the DER must stay on through, with its own settings drawn on it: which one is too narrow? */
import { FREQUENCY_RIDE_THROUGH, VOLTAGE_RIDE_THROUGH } from '../../analysis/derInterconnect.mjs';
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { part } from '../components/sketchParts.mjs';
import { h, label, line, rect, textWidth } from '../components/svgKit.mjs';

export const title = 'What the unit must stay on through, and your settings';
export const fields = {
  category: { input: '#der-rt-category', label: 'Ride-through category' },
  vLow: { input: '#v-rt-lo', label: 'Lowest voltage', unit: 'pu' },
  vHigh: { input: '#v-rt-hi', label: 'Highest voltage', unit: 'pu' },
  frequency: { input: '#system-freq', label: 'System frequency' },
  fLow: { input: '#f-rt-lo', label: 'Lowest frequency', unit: 'Hz' },
  fHigh: { input: '#f-rt-hi', label: 'Highest frequency', unit: 'Hz' },
};

/** One window: the band that is needed, and the span of the settings above it. */
function row({ name, unit, y, width, needed, low, high, lowField, highField, from, to }) {
  const [left, right] = [20, width - 20];
  const at = value => left + ((Math.min(to, Math.max(from, value)) - from) / (to - from)) * (right - left);
  const text = value => tidyNumber(value, unit === 'Hz' ? 1 : 2);
  const narrow = [low.number !== null && low.number > needed.lo && [needed.lo, low.number], high.number !== null && high.number < needed.hi && [high.number, needed.hi]].filter(Boolean);
  const [lowX, highX] = [at(low.num(needed.lo)), at(high.num(needed.hi))];
  return {
    words: `${name}: needed ${text(needed.lo)} to ${text(needed.hi)} ${unit}, set ${low.text} to ${high.text}, ${narrow.length ? 'too narrow' : low.number === null || high.number === null ? 'not complete' : 'wide enough'}`,
    parts: [
      label(0, y, name, { bold: true }),
      narrow.length ? h('g', { class: 'viz-bar--fail' }, label(width, y, 'Too narrow', { anchor: 'end', bold: true })) : label(width, y, low.number === null || high.number === null ? '' : 'Wide enough', { anchor: 'end' }),
      rect(at(needed.lo), y + 52, at(needed.hi) - at(needed.lo), 20, 'sk-load'),
      narrow.map(([a, b]) => h('g', { class: 'viz-bar--fail' }, rect(at(a), y + 52, Math.max(3, at(b) - at(a)), 20, 'ck-band'))),
      label((at(needed.lo) + at(needed.hi)) / 2, y + 88, `Needed ${text(needed.lo)} to ${text(needed.hi)} ${unit}`, { anchor: 'middle' }),
      line(lowX, y + 40, highX, y + 40, 'sk-line'),
      part(lowField, line(lowX, y + 32, lowX, y + 76, 'sk-line'), label(Math.min(Math.max(lowX, 34), width / 2 - 36), y + 26, low.number === null ? '?' : text(low.number), { anchor: 'middle' })),
      part(highField, line(highX, y + 32, highX, y + 76, 'sk-line'), label(Math.max(Math.min(highX, width - 34), width / 2 + 36), y + 26, high.number === null ? '?' : text(high.number), { anchor: 'middle' })),
      // Between the two numbers, and left out when a wrong entry is long enough to reach it.
      [low, high].some(value => textWidth(value.number === null ? '?' : text(value.number)) > 30) ? null : label(width / 2, y + 26, 'yours', { anchor: 'middle', className: 'sk-text--muted' }),
    ],
  };
}

export function draw({ category, vLow, vHigh, frequency, fLow, fHigh }, { width }) {
  const volts = VOLTAGE_RIDE_THROUGH[category.value] || VOLTAGE_RIDE_THROUGH.I;
  const scale = frequency.num(60) / 60;
  const hertz = FREQUENCY_RIDE_THROUGH.I;
  const rows = [
    row({ name: 'Voltage', unit: 'pu', y: 14, width, needed: { lo: volts.v_lo, hi: volts.v_hi }, low: vLow, high: vHigh, lowField: 'vLow', highField: 'vHigh', from: 0.4, to: 1.3 }),
    row({ name: 'Frequency', unit: 'Hz', y: 134, width, needed: { lo: hertz.f_lo * scale, hi: hertz.f_hi * scale }, low: fLow, high: fHigh, lowField: 'fLow', highField: 'fHigh', from: 55 * scale, to: 64 * scale }),
  ];
  return { height: 234, description: rows.map(item => item.words).join('. '), parts: rows.map(item => item.parts) };
}
