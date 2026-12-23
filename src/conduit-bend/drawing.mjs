/**
 * One bend as an electrician marks it: the straight conduit with its marks on top, and the bent conduit below with the height it reaches.
 * Conduit Bend Schedule shows it for the bend being edited.
 */
import { bendGeometry } from '../../analysis/conduitBendSchedule.mjs';
import { dimension, groundLine, part } from '../components/sketchParts.mjs';
import { circle, fitText, h, label, line, path } from '../components/svgKit.mjs';
import { tidyText } from '../structural/sketchFields.mjs';
import { unitLabel } from '../units/unitLayer.mjs';

const inches = value => tidyText(value, 'in', { digits: 2 });

/** What the height of a bend is called, by its type. */
export const HEIGHT_NAMES = Object.freeze({ 90: 'Stub height', offset: 'Offset height', kick: 'Kick height', saddle: 'Height of the obstacle' });

/** "45° offset", with what it adds up to where that is another number. @param {{ type: string, degrees: number }} bend */
export function bendName({ type, degrees }) {
  if (type === '90') return '90° stub-up';
  if (type === 'offset') return `${degrees / 2}° offset (counts as ${degrees}°)`;
  if (type === 'kick') return `${degrees}° kick`;
  return `3-bend saddle (counts as ${degrees}°)`;
}

const PIPE_TOP = 58;
const FLOOR = 214;

/** The bent conduit as points in inches, x along the floor and y up, and which of them are marks. */
function shapeOf(bend, height, angle) {
  const radians = (angle * Math.PI) / 180;
  const lead = Math.max(height * 0.9, 4);
  if (bend.type === '90') return { points: [[0, height], [0, 0], [lead * 2.2, 0]], marks: [1] };
  if (bend.type === 'saddle') {
    // Center bend 45°, outer bends 22.5°.
    const away = height / Math.tan(Math.PI / 8);
    return { points: [[0, 0], [lead, 0], [lead + away, height], [lead + 2 * away, 0], [2 * lead + 2 * away, 0]], marks: [1, 2, 3], obstacle: lead + away };
  }
  const away = height / Math.tan(radians);
  const points = [[0, 0], [lead, 0], [lead + away, height]];
  return bend.type === 'offset' ? { points: [...points, [2 * lead + away, height]], marks: [1, 2] } : { points, marks: [1] };
}

const mark = (x, y, name, below = false) => h('g', {}, line(x, y - 9, x, y + 9, 'sk-force-line'), circle(x, y + (below ? 21 : -19), 9, 'sk-body'), label(x, y + (below ? 25 : -15), name, { anchor: 'middle', size: 12, bold: true }));

export const bendSketch = {
  title: 'How to mark the conduit',
  /** @param {(selector: string) => any} find an input of the chosen bend or of its run */
  fields: find => ({
    type: { get input() { return find('.bend-type'); }, label: 'Bend type' },
    height: { get input() { return find('.bend-dim'); }, get label() { return HEIGHT_NAMES[find('.bend-type')?.value] || 'Height'; }, unit: () => unitLabel('in'), text: inches, min: 0 },
    angle: { get input() { return find('.bend-angle'); }, label: 'Angle' },
    size: { get input() { return find('.run-trade-size'); }, label: 'Trade size' },
    conduitType: { get input() { return find('.run-conduit-type'); }, label: 'Conduit' },
  }),
  draw({ type, height, angle, size, conduitType }, { width }) {
    const kind = `${type.value || 'offset'}`;
    const known = height.number !== null && height.number > 0;
    const bend = bendGeometry(kind, known ? height.number : 6, { angle: angle.number ?? 45, tradeSize: size.number ?? 1, conduitType: conduitType?.value === 'rigid' ? 'rigid' : 'emt' });
    const words = value => (known ? inches(value) : '?');
    const noMark = bend.noTakeUp ? 'There is no take-up for this conduit' : kind === '90' && bend.markSpacing <= 0 ? 'The stub is too short for this bender' : '';
    // The straight conduit. Its marks stand at fixed places: the distances are in the words.
    const [left, right] = [6, width - 6];
    const at = share => left + (right - left) * share;
    const places = kind === '90' ? [at(0.42)] : kind === 'offset' ? [at(0.3), at(0.72)] : kind === 'saddle' ? [at(0.16), at(0.5), at(0.84)] : [at(0.4)];
    const spacing = (x1, x2, text) => dimension({ x1, x2, y1: PIPE_TOP + 8, y2: PIPE_TOP + 8, offset: 26, text: fitText(text, Math.abs(x2 - x1) - 4) });
    const between = {
      90: () => (noMark ? label(left, PIPE_TOP + 34, fitText(noMark, width - 12), { bold: true }) : spacing(left, places[0], words(bend.markSpacing))),
      offset: () => spacing(places[0], places[1], words(bend.markSpacing)),
      kick: () => spacing(places[0], right, words(bend.markSpacing)),
      saddle: () => [spacing(places[0], places[1], words(bend.markSpacing)), spacing(places[1], places[2], words(bend.markSpacing))],
    }[kind];

    // The bent conduit, to scale.
    const shape = shapeOf(bend, known ? height.number : 6, bend.type === 'offset' ? bend.degrees / 2 : bend.degrees);
    const [long, tall] = [Math.max(...shape.points.map(([x]) => x)), Math.max(...shape.points.map(([, y]) => y))];
    const room = 96;
    const scale = Math.min((width - 130) / long, (FLOOR - 118 - 8) / tall, room / tall);
    const startX = 12 + (kind === '90' ? 84 : 0);
    const point = ([x, y]) => [startX + x * scale, FLOOR - 6 - y * scale];
    const drawn = shape.points.map(point);
    const [topX, topY] = kind === '90' ? drawn[0] : kind === 'offset' ? drawn[3] : drawn[2];
    const d = drawn.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const heightText = fitText(known ? height.text : height.state === 'missing' ? '?' : height.text, 76);
    const markNames = shape.marks.map((_, index) => `${index + 1}`);
    const shrink = { 90: bend.noTakeUp ? 'Use the chart of your bender' : `Take-up ${inches(bend.shrink)}`, offset: `Shrinks ${words(bend.shrink)}`, kick: 'No shrink', saddle: `Shrinks ${words(bend.shrink)}` }[kind];
    return {
      height: FLOOR + 34,
      description: known ? `${bendName(bend)}. ${noMark ? (bend.noTakeUp ? noMark : 'The stub is shorter than the take-up') : kind === '90' ? `Mark ${words(bend.markSpacing)} from the end` : `Marks ${words(bend.markSpacing)} apart`}. ${shrink}` : 'The marks show when the height is in',
      parts: [
        part('type', label(0, 14, fitText(kind === '90' ? '90° stub-up: mark' : `${bendName(bend)}: ${kind === 'kick' ? 'mark' : 'marks'}`, width, 13, true), { bold: true })),
        part('size', path(`M${left} ${PIPE_TOP} H${right}`, 'sk-conduit'), path(`M${left} ${PIPE_TOP} H${right}`, 'sk-conduit-inside')),
        noMark ? null : places.map((x, index) => mark(x, PIPE_TOP, `${index + 1}`)),
        between(),
        groundLine({ x1: 0, x2: width, y: FLOOR }),
        shape.obstacle ? h('g', {}, circle(startX + shape.obstacle * scale, FLOOR - (height.num(6) > 0 ? tall : 6) * scale * 0.42, Math.max(3, tall * scale * 0.36), 'sk-metal')) : null,
        part('angle', path(d, 'sk-conduit'), path(d, 'sk-conduit-inside')),
        shape.marks.map((index, order) => h('g', {}, circle(drawn[index][0], drawn[index][1], 5, 'sk-body'), label(drawn[index][0] + (kind === '90' ? 14 : 0), drawn[index][1] - 12, markNames[order], { anchor: 'middle', size: 12, bold: true, halo: true }))),
        kind === '90'
          ? dimension({ field: 'height', x1: topX, y1: topY, x2: topX, y2: FLOOR, offset: -16, text: heightText })
          : dimension({ field: 'height', x1: topX, y1: topY, x2: topX, y2: FLOOR, offset: kind === 'saddle' ? drawn[4][0] - topX + 14 : 14, text: heightText }),
        label(0, FLOOR + 28, fitText(shrink, width), {}),
      ],
    };
  },
};
