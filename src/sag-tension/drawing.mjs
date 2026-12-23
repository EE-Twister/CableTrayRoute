/** What Sag-Tension draws: the longest span with the conductor cold, hot and under ice, its lowest point and the ground, and the sag against temperature. */
import { CONDUCTOR_LIBRARY, NESC_DISTRICTS, runSagTension } from '../../analysis/sagTension.mjs';
import { dimension, groundLine, part } from '../components/sketchParts.mjs';
import { fitText, h, label, line, rect } from '../components/svgKit.mjs';
import { measured } from '../structural/sketchFields.mjs';
import { formatMeasure, measure } from '../units/unitLayer.mjs';

/** The spans typed in one box, in feet. @param {string} text */
export const readSpans = text => `${text ?? ''}`.split(/[,\s]+/).map(Number).filter(value => Number.isFinite(value) && value > 0);

/** What is wrong with the spans as typed, or ''. One that can't be read would be left out of the ruling span. @param {string} text */
export function spansProblem(text) {
  const parts = `${text ?? ''}`.split(/[,\s]+/).filter(Boolean);
  const wrong = parts.findIndex(part => !(Number(part) > 0 && Number.isFinite(Number(part))));
  if (wrong >= 0) return `Span ${wrong + 1} must be a number above 0. Separate the spans with commas.`;
  // "1,200" is read as two spans, 1 and 200.
  const short = parts.findIndex(part => Number(part) < 10);
  return short >= 0 ? `Span ${short + 1} is less than 10 ft. Write a long span without a comma, such as 1200.` : '';
}

/** The conductor of the list, or the one typed in. @param {{ index: any, custom: Record<string, any> }} chosen */
export function conductorOf({ index, custom }) {
  if (index !== 'custom') return CONDUCTOR_LIBRARY[Number(index) || 0];
  return { name: 'Custom conductor', ...(custom.kind ? { kind: custom.kind } : {}), diameter: custom.diameter, area: custom.area, weight: custom.weight, uts: custom.uts, e: custom.e === null ? null : custom.e * 1e6, alpha: custom.alpha === null ? null : custom.alpha * 1e-6 };
}

const attempt = calculate => { try { return calculate(); } catch { return null; } };
const feet = (value, digits = 1) => formatMeasure(value, 'ft', { digits });
const degrees = value => formatMeasure(value, 'degF', { digits: 0 });
const optional = value => (value?.number ?? null);

const isCustom = () => globalThis.document?.getElementById('conductor')?.value === 'custom';
const custom = (input, text, base, options) => ({ ...(base ? measured(input, text, base, options) : { input, label: text }), get optional() { return !isCustom(); } });

/** The study for the fields as they stand, or null while they don't make a line. */
export function lineOf(values) {
  const spans = readSpans(values.spans.raw);
  if (!spans.length) return null;
  const [min, max] = [values.cold.num(0), values.hot.num(120)];
  return attempt(() => runSagTension({
    conductor: conductorOf({ index: values.conductor.value, custom: { kind: values.kind?.value, diameter: optional(values.diameter), area: optional(values.area), weight: optional(values.weight), uts: optional(values.uts), e: optional(values.e), alpha: optional(values.alpha) } }),
    spans, district: values.district.value, designTensionPct: values.tension.num(50),
    // Two rows are enough here: the coldest and the hottest.
    stringingTemps: { min, max, step: Math.max(max - min, 1) }, maxOperatingTempF: optional(values.service), attachmentHeightFt: optional(values.height), requiredClearanceFt: optional(values.clearance), makerFinalSagFt: optional(values.makerSag),
  }));
}

/** @param {string} key which conductor, for its line style */
const LINES = { cold: { class: 'sk-line' }, hot: { class: 'sk-force-line' }, loaded: { class: 'sk-line', 'stroke-dasharray': '6 4' } };
const words = state => ({ cold: `Cold, ${degrees(state.tempF)}`, hot: `Hot, ${degrees(state.tempF)}`, loaded: state.label.replace(' district', '') }[state.key]);

export const lineSketch = {
  title: 'The longest span',
  fields: {
    // The drawing shows the longest. The ruling span needs them all, and reads them from what was typed.
    spans: { ...measured('#spans', 'Spans', 'ft', { digits: 0 }), read: element => { const list = readSpans(element?.value); return list.length ? Math.max(...list) : ''; } },
    conductor: { input: '#conductor', label: 'Conductor' },
    weight: custom('#custom-weight', 'Conductor weight', 'lbf/ft', { digits: 3 }),
    diameter: custom('#custom-diameter', 'Conductor diameter', 'in', { digits: 3 }),
    area: custom('#custom-area', 'Conductor area', 'in2', { digits: 4 }),
    uts: custom('#custom-uts', 'Rated strength', 'lbf', { digits: 0 }),
    e: custom('#custom-e', 'Modulus of elasticity', ''),
    alpha: custom('#custom-alpha', 'Thermal expansion', ''),
    kind: { input: '#custom-kind', label: 'What the conductor is made of', optional: true },
    district: { input: '#district', label: 'Loading district' },
    tension: { input: '#design-pct', label: 'Design tension', unit: '%' },
    cold: measured('#temp-min', 'Lowest temperature', 'degF', { digits: 0 }),
    hot: measured('#temp-max', 'Highest installation temperature', 'degF', { digits: 0 }),
    service: measured('#temp-operating', 'Highest temperature in service', 'degF', { digits: 0, optional: true }),
    height: measured('#attachment-height', 'Height of the attachments', 'ft', { optional: true }),
    clearance: measured('#required-clearance', 'Clearance needed', 'ft', { optional: true }),
    makerSag: measured('#maker-sag', 'Final sag', 'ft', { optional: true }),
  },
  draw(values, { width }) {
    const result = lineOf(values);
    const states = result?.sagStates || [];
    const keyHeight = 18 * 3 + 8;
    const top = keyHeight + 22;
    const room = 150;
    const ground = top + room;
    const [left, right] = [62, width - 16];
    const height = optional(values.height);
    const most = Math.max(...states.map(state => state.sagFt), 0.001);
    // Heights are drawn larger than lengths, or the sag of a real line would not show.
    const deepest = Math.max(height ?? 0, most * 1.35, optional(values.clearance) ?? 0);
    const down = feetDown => (feetDown / deepest) * room;
    const attach = height === null ? top : ground - down(height);
    const middle = (left + right) / 2;
    const curve = state => { const sag = Math.min(down(state.sagFt), room * 1.1); return h('path', { d: `M${left} ${attach} Q${middle} ${attach + 2 * sag} ${right} ${attach}`, fill: 'none', ...LINES[state.key] }); };
    const largest = result?.maximumSag;
    const needed = optional(values.clearance);
    const lineY = needed === null ? null : ground - down(needed);
    const parts = [
      states.length ? states.map((state, index) => h('g', {},
        h('path', { d: `M2 ${10 + index * 18} h26`, fill: 'none', ...LINES[state.key] }),
        label(36, 14 + index * 18, fitText(`${words(state)}: ${feet(state.sagFt)} of sag`, width - 44, 13, state.key === largest?.key), { bold: state.key === largest?.key })))
        : label(0, 14, fitText('The sag shows when every value is in', width)),
      groundLine({ x1: 0, x2: width, y: ground }),
      [left, right].map(x => rect(x - 3, attach - 8, 6, ground - attach + 8, 'sk-metal')),
      states.map(curve),
      height !== null ? dimension({ field: 'height', x1: left, y1: attach, x2: left, y2: ground, offset: -10, text: '' }) : null,
      height !== null ? part('height', label(left - 16, Math.min((attach + ground) / 2 + 4, ground - 7), fitText(values.height.text, left - 16), { anchor: 'end' })) : null,
      part('spans', line(left, attach - 14, right, attach - 14, 'sk-dim-line'), label(middle, attach - 20, fitText(values.spans.text, right - left), { anchor: 'middle', halo: true })),
      lineY === null || lineY < attach ? null : part('clearance', h('line', { x1: left, x2: right, y1: lineY, y2: lineY, class: 'sk-line', 'stroke-dasharray': '2 4' }),
        label(right - 8, Math.min(lineY + 16, ground - 4), fitText(`Must stay above ${values.clearance.text}`, right - left - 20), { anchor: 'end', halo: true })),
    ];
    const low = height !== null && largest ? height - largest.sagFt : null;
    const later = result?.longTerm?.clearanceFt;
    return {
      height: ground + 14, parts,
      description: `Span of ${values.spans.text}${largest ? `. The largest sag is ${feet(largest.sagFt)}, ${words(largest)}` : ''}${low === null ? '' : `. The lowest point is ${feet(low)} above ground after the design load${Number.isFinite(later) ? `, and ${feet(later)} ${result.longTerm.from === 'maker' ? 'with the final sag entered' : 'after years of creep'}` : ''}`}`,
    };
  },
};

/** Sag of the bare conductor against temperature, with the loaded sag as a line across. @param {any} result */
export function sagChart(result) {
  const length = value => measure(value, 'ft').value;
  const temperature = value => measure(value, 'degF').value;
  const table = result.stringingTable || [];
  const share = result.longestSpanFt ? (result.longestSpanFt / result.rulingSpan) ** 2 : 1;
  const service = result.sagStates?.find(state => state.key === 'hot');
  const points = table.map(row => [temperature(row.tempF), length(row.sagFt * share)]);
  if (service && !table.some(row => row.tempF >= service.tempF)) points.push([temperature(service.tempF), length(service.sagFt)]);
  return {
    type: 'line', title: 'Sag of the longest span against temperature',
    x: { label: 'Conductor temperature', unit: measure(1, 'degF').label }, y: { label: 'Sag', unit: measure(1, 'ft').label, min: 0 },
    series: [{ name: 'Bare conductor', points, dots: points.length <= 24 }],
    limits: [{ value: length(result.designSagFt * share), label: `Under ${NESC_DISTRICTS[result.inputs?.district]?.iceIn > 0 ? 'ice and wind' : 'wind'}: ${feet(result.designSagFt * share)}` }],
    marker: { x: points[points.length - 1][0] },
  };
}
