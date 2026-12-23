/** The section of the tray that the configurator would take, to scale, with the share of it that the cables fill and the load it carries. */
import { configure } from '../../analysis/productConfig.mjs';
import { arrow, dimension, part } from '../components/sketchParts.mjs';
import { fitText, h, label, line, path, rect } from '../components/svgKit.mjs';
import { measured, tidyText } from '../structural/sketchFields.mjs';

const inches = value => tidyText(value, 'in', { digits: 1 });
const attempt = calculate => { try { return calculate(); } catch { return null; } };

/** The result for the fields as they stand, or null while one is missing. */
export function resultOf(values) {
  if (![values.weight, values.span, values.area, values.fill].every(value => value.number > 0)) return null;
  return attempt(() => configure({
    cableWeightLbFt: values.weight.number, spanFt: values.span.number, totalCableCsaIn2: values.area.number, depthIn: values.depth.num(4), fillFraction: values.fill.number / 100,
    environment: values.environment.value, application: values.application.value, trayType: values.type.value || '',
  }));
}

export const productSketch = {
  title: 'Section of the tray',
  fields: {
    weight: measured('#cable-weight', 'Weight of the cables', 'lb/ft'),
    span: measured('#span', 'Support span', 'ft'),
    area: measured('#cable-csa', 'Area of the cables', 'in2', { digits: 2 }),
    fill: { input: '#fill-pct', label: 'Share to fill', unit: '%' },
    depth: measured('#depth', 'Depth', 'in'),
    type: { input: '#tray-type', label: 'Tray type', optional: true },
    environment: { input: '#environment', label: 'Environment' },
    application: { input: '#application', label: 'Cables' },
  },
  draw(values, { width }) {
    const result = resultOf(values);
    const geometry = result?.geometry;
    const wide = geometry?.widthIn > 0 ? geometry.widthIn : 36;
    const deep = values.depth.num(4);
    const [left, right, top] = [14, 84, 78];
    const scale = Math.min((width - left - right) / Math.max(wide, 12), 130 / deep);
    const [w, d] = [wide * scale, deep * scale];
    const share = values.area.number > 0 ? Math.min(1, values.area.number / (wide * deep)) : 0;
    const limit = values.fill.num(50) / 100;
    const limitY = top + d * (1 - limit);
    const solid = ['solidBottom', 'ventilated'].includes(result?.trayType.primary.key);
    const known = geometry && !geometry.widthInsufficient;
    return {
      height: top + d + 78,
      description: known ? `${result.trayType.primary.label}, ${inches(wide)} wide, filled to ${Math.round(share * 100)}% of its section. Class ${result.loadClass.id}` : 'The width shows when the weight, the span and the area are in',
      parts: [
        part('type', label(0, 14, fitText(known ? result.trayType.primary.label : 'The tray to take', width, 13, true), { bold: true })),
        part('weight', arrow({ x1: left + w / 2, y1: 40, x2: left + w / 2, y2: top + d * (1 - share) - 4 }),
          label(left + w / 2 + 14, 44, fitText(`${values.weight.text} of cable`, width - left - w / 2 - 16), { halo: true })),
        part('area', rect(left, top + d * (1 - share), w, d * share, 'sk-load')),
        path(`M${left - 8} ${top} H${left} V${top + d} H${left + w} V${top} H${left + w + 8}`, 'sk-rail'),
        solid ? null : [0.2, 0.4, 0.6, 0.8].map(at => line(left + w * at, top + d - 3, left + w * at, top + d + 3, 'sk-line')),
        part('fill', h('line', { x1: left, x2: left + w, y1: limitY, y2: limitY, class: 'sk-line', 'stroke-dasharray': '5 4' })),
        dimension({ x1: left, x2: left + w, y1: top + d, y2: top + d, offset: 24, text: known ? inches(wide) : '?' }),
        dimension({ field: 'depth', x1: left + w, x2: left + w, y1: top, y2: top + d, offset: 18, text: fitText(values.depth.text, right - 28) }),
        part('span', label(0, top + d + 50, fitText(`Supports every ${values.span.text}`, width))),
        label(0, top + d + 68, fitText(`Dashed: ${values.fill.text} of the section, your limit for planning`, width), { className: 'sk-text--muted' }),
      ],
    };
  },
};
