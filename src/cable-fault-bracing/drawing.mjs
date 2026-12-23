/** What Cable Fault Bracing draws: the cables with the force between them, the cleats along the run, and the strength needed against the distance between cleats. */
import { calcCableFaultBracing, FLAT_OUTER_FORCE_RATIO } from '../../analysis/cableFaultBracing.mjs';
import { longestCleatSpacingMm } from '../../analysis/cableFaultBracingAnswer.mjs';
import { arrow, dimension, part } from '../components/sketchParts.mjs';
import { circle, fitText, h, label, line, rect } from '../components/svgKit.mjs';
import { measured, tidyText } from '../structural/sketchFields.mjs';
import { trayViewsLayout } from '../structural/trayViews.mjs';
import { formatMeasure, measure } from '../units/unitLayer.mjs';

const attempt = calculate => { try { return calculate(); } catch { return null; } };
const checked = id => Boolean(globalThis.document?.getElementById(id)?.checked);
const force = value => formatMeasure(value, 'N/m', { digits: 0 });

/** The result of the fields as they stand, or null while one is missing. @param {Record<string, any>} values */
export function bracingOf(values) {
  const spacing = values.fromDiameter?.value === true ? values.diameter : values.spacing;
  if (!(values.current.number > 0) || values.xr.number === null || !(spacing.number > 0) || !(values.interval.number > 0)) return null;
  return attempt(() => calcCableFaultBracing({
    faultCurrent_kA: values.current.number, xrRatio: values.xr.number, systemType: values.system.value, arrangement: values.arrangement.value,
    spacing_mm: spacing.number, cleatSpacing_mm: values.interval.number, safetyFactor: values.factor.num(2.5),
  }));
}

const TITLE = { size: 12, bold: true, className: 'sk-text--muted' };

/** The cables cut through, pushed apart. */
function crossSection(box, values, result) {
  const touching = values.fromDiameter?.value === true;
  const spacing = touching ? values.diameter : values.spacing;
  const single = values.system.value !== 'three-phase';
  const flat = !single && values.arrangement.value === 'flat';
  const r = 24;
  const pitch = touching ? 2 * r : 2 * r + Math.min(16, Math.max(0, spacing.num(50) / 14));
  const cx = box.x + box.width / 2;
  const cy = box.y + 108;
  const outer = result ? force(result.forcePerMeter_Nm * (flat ? FLAT_OUTER_FORCE_RATIO : 1)) : '';
  const full = result ? force(result.forcePerMeter_Nm) : '';
  const cable = (x, y, name) => h('g', {}, circle(x, y, r, 'sk-body'), circle(x, y, r * 0.58, 'sk-copper'), label(x, y + 5, name, { anchor: 'middle', bold: true, halo: true }));
  const heading = label(box.x, box.y + 12, 'The cables, cut through', TITLE);
  if (single || flat) {
    const places = single ? [-0.5, 0.5] : [-1, 0, 1];
    const names = single ? ['+', '−'] : ['A', 'B', 'C'];
    const [left, right] = [cx + places[0] * pitch - r, cx + places[places.length - 1] * pitch + r];
    return h('g', {}, heading,
      part(single ? 'system' : 'arrangement', places.map((place, index) => cable(cx + place * pitch, cy, names[index]))),
      part('current', arrow({ x1: left - 6, y1: cy, x2: left - 40, y2: cy }), arrow({ x1: right + 6, y1: cy, x2: right + 40, y2: cy }),
        outer ? [label(left - 6, cy - 16, fitText(outer, left - 6 - box.x), { anchor: 'end', halo: true }), label(right + 6, cy - 16, fitText(outer, box.x + box.width - right - 6), { halo: true })] : null,
        flat && full ? label(cx, cy - r - 12, `${full} in the middle`, { anchor: 'middle', halo: true }) : null),
      dimension({ field: spacing.key, x1: cx + places[0] * pitch, y1: cy, x2: cx + places[1] * pitch, y2: cy, offset: r + 26, text: '' }),
      part(spacing.key, label(cx, cy + r + 46, fitText(`${spacing.text} between centers`, box.width), { anchor: 'middle' })));
  }
  const height = (pitch * Math.sqrt(3)) / 2;
  const [top, bottom] = [cy - height * 0.6, cy + height * 0.4];
  return h('g', {}, heading,
    part('arrangement', cable(cx, top, 'A'), cable(cx - pitch / 2, bottom, 'B'), cable(cx + pitch / 2, bottom, 'C')),
    part('current',
      arrow({ x1: cx, y1: top - r - 4, x2: cx, y2: top - r - 30 }),
      arrow({ x1: cx - pitch / 2 - 21, y1: bottom + 12, x2: cx - pitch / 2 - 44, y2: bottom + 25 }),
      arrow({ x1: cx + pitch / 2 + 21, y1: bottom + 12, x2: cx + pitch / 2 + 44, y2: bottom + 25 }),
      full ? label(cx + 10, top - r - 16, fitText(`${full} on each`, box.x + box.width - cx - 12), { halo: true }) : null),
    dimension({ field: spacing.key, x1: cx - pitch / 2, y1: bottom, x2: cx + pitch / 2, y2: bottom, offset: r + 14, text: '' }),
    part(spacing.key, label(cx, bottom + r + 36, fitText(`${spacing.text} between centers`, box.width), { anchor: 'middle' })));
}

/** The run from its side, held by cleats. */
function cleatedRun(box, values, result) {
  const y = box.y + 92;
  const [from, to] = [box.x + 24, box.x + box.width - 24];
  const middle = (from + to) / 2;
  const cleat = x => h('g', {}, rect(x - 6, y - 8, 12, 30, 'sk-metal'), line(x - 14, y + 22, x + 14, y + 22, 'sk-line'));
  const need = result ? formatMeasure(result.requiredStrength_kN, 'kN', { digits: 1, other: 'lbf' }) : '';
  return h('g', {}, label(box.x, box.y + 12, 'The run, from its side', TITLE),
    line(box.x + 2, y + 7, box.x + box.width - 2, y + 7, 'sk-cable'),
    [from, middle, to].map(cleat),
    part('rating', label(box.x, box.y + 34, fitText(values.rating.number ? `Cleats rated ${values.rating.text}` : 'No cleat rating entered', box.width))),
    need ? label(box.x, box.y + 52, fitText(`Each needs ${need}`, box.width, undefined, true), { bold: true }) : null,
    dimension({ field: 'interval', x1: from, y1: y + 22, x2: middle, y2: y + 22, offset: 30, text: fitText(values.interval.text, middle - from - 6) }),
    part('factor', label(box.x, y + 84, fitText(`Safety factor ${values.factor.text}`, box.width))));
}

export const bracingSketch = {
  title: 'Cables and cleats in a fault',
  fields: {
    current: { input: '#faultCurrent', label: 'Fault current', unit: 'kA' },
    xr: { input: '#xrRatio', label: 'X/R' },
    system: { input: '#systemType', label: 'System' },
    arrangement: { input: '#arrangement', label: 'Arrangement', choice: true },
    fromDiameter: { input: '#spacingFromOD', label: 'Cables touch' },
    spacing: { ...measured('#spacing', 'Distance between centers', 'mm'), get optional() { return checked('spacingFromOD') || checked('modeSchedule'); } },
    diameter: { ...measured('#cableOD', 'Cable diameter', 'mm'), get optional() { return !checked('spacingFromOD') || checked('modeSchedule'); } },
    interval: measured('#cleatSpacing', 'Distance between cleats', 'mm', { digits: 1 }),
    factor: { input: '#safetyFactor', label: 'Safety factor' },
    rating: { ...measured('#cleatRating', 'Cleat rating', 'kN', { optional: true }), text: value => tidyText(value, 'kN', { other: 'lbf', digits: 1 }) },
  },
  draw(values, { width }) {
    const result = bracingOf(values);
    const views = trayViewsLayout(width, [
      { height: 206, draw: box => crossSection(box, values, result) },
      { height: 206, draw: box => cleatedRun(box, values, result) },
    ]);
    return {
      ...views,
      description: result ? `The cables are pushed apart with ${force(result.forcePerMeter_Nm)}. Cleats every ${values.interval.text} each need ${formatMeasure(result.requiredStrength_kN, 'kN', { digits: 1, other: 'lbf' })}` : 'Cables held by cleats',
    };
  },
};

/**
 * The strength a cleat needs against the distance between cleats, with the rating as a line across.
 * @param {any} result @param {{ cleatSpacing_mm: number, rating_kN: number | null }} given
 */
export function strengthChart(result, { cleatSpacing_mm, rating_kN }) {
  const length = value => measure(value, 'mm').value;
  const strength = value => measure(value, 'kN', { other: 'lbf' }).value;
  const unit = { x: measure(1, 'mm').label, y: measure(1, 'kN', { other: 'lbf' }).label };
  const need = mm => (result.forcePerMeter_Nm * result.safetyFactor * mm) / 1e6;
  const reach = rating_kN ? longestCleatSpacingMm(result, rating_kN) : NaN;
  const end = Math.min(Math.max(cleatSpacing_mm * 1.6, Number.isFinite(reach) ? reach * 1.15 : 0), cleatSpacing_mm * 4);
  const weak = rating_kN !== null && need(cleatSpacing_mm) > rating_kN;
  return {
    type: 'line', title: 'How far apart can the cleats stand?',
    x: { label: 'Distance between cleats', unit: unit.x, min: 0 }, y: { label: 'Strength needed', unit: unit.y, min: 0 },
    series: [{ name: 'Strength needed', points: [[0, 0], [length(end), strength(need(end))]] }],
    limits: rating_kN ? [{ value: strength(rating_kN), label: `Cleat ${formatMeasure(rating_kN, 'kN', { digits: 1, other: 'lbf' })}` }] : [],
    points: [{ x: length(cleatSpacing_mm), y: strength(need(cleatSpacing_mm)), label: `Planned: ${formatMeasure(Number(need(cleatSpacing_mm).toFixed(2)), 'kN', { digits: 1, other: 'lbf' })}`, status: weak ? 'fail' : rating_kN ? 'pass' : 'info' }],
    marker: { x: length(cleatSpacing_mm) },
  };
}
