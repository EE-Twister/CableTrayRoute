/** The bus duct on its hangers, with a cut through the bars, drawn from the page's inputs. */
import { dimension, part } from '../components/sketchParts.mjs';
import { at, fitText, label, line, rect } from '../components/svgKit.mjs';
import { measured } from './sketchFields.mjs';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export const busDuctSketch = {
  title: 'Bus duct on its supports',
  fields: {
    length: measured('#length-ft', 'Run length', 'ft'),
    span: measured('#span-ft', 'Installed support span', 'ft'),
    spacing: measured('#spacing-in', 'Conductor spacing', 'in'),
    runs: { input: '#stacked-runs', label: 'Stacked busway runs' },
    material: { input: '#material', label: 'Conductor material' },
    current: { input: '#current-a', label: 'Load current', unit: 'A' },
    fault: { input: '#fault-ka', label: 'Available fault current', unit: 'kA', optional: true },
  },
  draw({ length, span, spacing, runs, material, current, fault }, { width }) {
    const [left, right] = [14, width - 14];
    const count = Math.round(clamp(runs.num(1), 1, 4));
    const depth = 20;
    const top = 62;
    const hangers = [left + (right - left) * 0.22, left + (right - left) * 0.68];
    const bottom = top + count * (depth + 6);
    // The cut stands below the side view: three bars, further apart when the spacing is larger.
    const gap = clamp(spacing.num(6) * 7, 34, Math.min(80, width * 0.22));
    const cut = bottom + 92;
    const middle = clamp(gap + 36, 80, width / 2);
    return {
      height: cut + 66,
      description: `Bus duct ${length.text} long, hung every ${span.text}, with bars ${spacing.text} apart, carrying ${current.text}`,
      parts: [
        line(left, 16, right, 16, 'sk-line'),
        part('span', hangers.map(x => [line(x, 16, x, bottom + 2, 'sk-line'), rect(x - 12, bottom, 24, 5, 'sk-metal')])),
        part('runs', Array.from({ length: count }, (_, index) => rect(left, top + index * (depth + 6), right - left, depth, 'sk-metal'))),
        dimension({ field: 'span', x1: hangers[0], y1: top, x2: hangers[1], y2: top, offset: -16, text: span.text }),
        dimension({ field: 'length', x1: left, y1: bottom + 8, x2: right, y2: bottom + 8, offset: 26, text: length.text }),
        at(0, 0,
          part('spacing', [-1, 0, 1].map(side => rect(middle + side * gap - 5, cut, 10, 40, /^Al/i.test(material.value ?? '') ? 'sk-aluminum' : 'sk-copper'))),
          dimension({ field: 'spacing', x1: middle, y1: cut, x2: middle + gap, y2: cut, offset: -10, text: spacing.text })),
        part('material', label(middle - gap - 5, cut + 58, /^Al/i.test(material.value ?? '') ? 'Aluminum bars' : 'Copper bars')),
        part('current', label(middle + gap + 24, cut + 12, fitText(current.text, width - middle - gap - 28, undefined, true), { bold: true })),
        fault.text ? part('fault', label(middle + gap + 24, cut + 32, fitText(`fault ${fault.text}`, width - middle - gap - 28))) : null,
      ],
    };
  },
};
