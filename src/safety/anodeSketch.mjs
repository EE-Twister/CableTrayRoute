// @ts-check
/** The pipe or tank and its anodes, from above and as a cut through the ground. It shows which length is which, and is not to scale. */
import { dimension, groundLine, part } from '../components/sketchParts.mjs';
import { circle, fitText, h, label, line, rect } from '../components/svgKit.mjs';

const clamp = (/** @type {number} */ value, /** @type {number} */ low, /** @type {number} */ high) => Math.min(high, Math.max(low, value));

/**
 * @param {{ asset: () => string, rowLength: (feet: number) => string }} options `asset` is 'pipe', 'tank' or 'other'; `rowLength` writes a length in the chosen unit
 * @returns {import('../components/inputSketch.mjs').SketchDraw}
 */
export const drawAnodes = ({ asset, rowLength }) => (values, { width }) => {
  const isPipe = asset() === 'pipe';
  const count = Math.round(clamp(values.count.num(1), 1, 1e6));
  const shown = Math.min(count, width < 420 ? 3 : 5);
  const [left, right] = [14, width - 14];
  const pipeTop = isPipe ? 58 : 34;
  const pipeHeight = isPipe ? 20 : 34;
  const row = pipeTop + pipeHeight + 56;
  const gap = Math.min(110, (right - left - 130) / Math.max(1, shown - 1));
  const first = left + 34;
  const at = (/** @type {number} */ index) => first + index * gap;
  const last = at(shown - 1);
  const name = isPipe ? 'Pipe' : asset() === 'tank' ? 'Tank' : 'Structure';
  const reach = values.spacing.num(0) * (count - 1);
  const summary = count > shown ? `${count} anodes, ${shown} drawn. Row: ${rowLength(reach)}` : count > 1 ? `${count} anodes. Row: ${rowLength(reach)}` : 'One anode';

  const plan = [
    label(left, 14, 'From above', { bold: true }),
    isPipe && values.length ? dimension({ field: 'length', x1: left, y1: pipeTop, x2: right, y2: pipeTop, offset: -10, text: values.length.text }) : null,
    part('structure', rect(left, pipeTop, right - left, pipeHeight, 'sk-body', { rx: isPipe ? 3 : 10 }), label((left + right) / 2, pipeTop + pipeHeight / 2 + 4, name, { anchor: 'middle' })),
    part('count', Array.from({ length: shown }, (_, index) => h('g', {}, line(at(index), row, at(index), pipeTop + pipeHeight, 'sk-thin'), circle(at(index), row, 7, 'sk-ink')))),
    shown > 1 ? dimension({ field: 'spacing', x1: at(0), y1: row + 7, x2: at(1), y2: row + 7, offset: 18, text: values.spacing.text }) : null,
    dimension({ field: 'distance', x1: last, y1: pipeTop + pipeHeight, x2: last, y2: row, offset: 16, text: values.distance.text }),
    label(left, row + 62, fitText(summary, width - left * 2)),
  ];

  const top = row + 90;
  const grade = top + 26;
  const deep = grade + 78;
  const [pipeX, anodeX] = [left + 78, left + 78 + clamp(width * 0.26, 74, 150)];
  const cut = [
    label(left, top, 'Cut through the ground', { bold: true }),
    groundLine({ x1: left, x2: right, y: grade }),
    part('od', isPipe ? circle(pipeX, deep - 20, 17, 'sk-body') : rect(pipeX - 26, deep - 42, 40, 42, 'sk-body')),
    isPipe && values.od ? dimension({ field: 'od', x1: pipeX - 17, y1: deep - 37, x2: pipeX - 17, y2: deep - 3, offset: -8, text: values.od.text }) : null,
    part('count', rect(anodeX - 5, deep - 28, 10, 28, 'sk-ink')),
    dimension({ field: 'depth', x1: anodeX + 5, y1: grade, x2: anodeX + 5, y2: deep, offset: 14, text: values.depth.text }),
    dimension({ field: 'distance', x1: pipeX, y1: deep + 4, x2: anodeX, y2: deep + 4, offset: 14, text: values.distance.text }),
  ];
  return {
    height: deep + 46,
    description: `${name} with ${count} ${count === 1 ? 'anode' : 'anodes'}, ${values.spacing.text} apart, ${values.distance.text} from it and ${values.depth.text} deep. Not to scale`,
    parts: [plan, cut],
  };
};
