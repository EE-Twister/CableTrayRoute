/** The trays of Clash Detection from above and from the side, with a numbered mark at each place where two are too close, and the section of a typed pair. */
import { CLASH_SEVERITY, trayLegs, trayName } from '../../analysis/clashDetect.mjs';
import { dimension, part, traySection } from '../components/sketchParts.mjs';
import { drawing, fitText, h, label, line, placeLabel, polygon, rect, textBox } from '../components/svgKit.mjs';
import { measured, tidyText } from '../structural/sketchFields.mjs';
import { formatMeasure } from '../units/unitLayer.mjs';

const R = 9;
/** More marks than this hide the trays. The table has them all. */
const MOST_MARKS = 24;
const feet = value => formatMeasure(value, 'ft', { digits: 0 });

/** One mark: a filled square for a clash and a ring for a small clearance, with its number. */
function markNode(x, y, number, hard) {
  const wide = R + (`${number}`.length - 1) * 3;
  return h('g', { 'data-clash': number },
    hard ? h('rect', { x: x - wide, y: y - R, width: 2 * wide, height: 2 * R, class: 'sk-clash' }) : h('rect', { x: x - wide, y: y - R, width: 2 * wide, height: 2 * R, rx: R, class: 'sk-body' }),
    label(x, y + 4, `${number}`, { anchor: 'middle', size: 12, bold: true, halo: number !== '' }));
}

/** Marks that would lie on each other step aside, with a line to their place. */
function placeMarks(clashes, toPoint, frame) {
  const taken = [];
  const steps = [[0, 0], ...[1, 2, 3, 4].flatMap(ring => [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [-1, 1], [1, 1], [-1, -1]].map(([dx, dy]) => [dx * ring * 24, dy * ring * 22]))];
  return clashes.map((clash, index) => {
    const [px, py] = toPoint(clash.at);
    const wide = R + (`${index + 1}`.length - 1) * 3 + 1;
    const inside = (x, y) => x - wide >= frame.x && x + wide <= frame.x + frame.width && y - R >= frame.y && y + R <= frame.y + frame.height;
    const free = steps.map(([dx, dy]) => [px + dx, py + dy]).find(([x, y]) => inside(x, y) && !taken.some(box => Math.abs(box.x - x) < box.wide + wide && Math.abs(box.y - y) < 2 * R + 1));
    const [x, y] = free || [Math.min(frame.x + frame.width - wide, Math.max(frame.x + wide, px)), Math.min(frame.y + frame.height - R, Math.max(frame.y + R, py))];
    if (free) taken.push({ x, y, wide });
    return free ? { box: { x: x - wide, y: y - R, width: 2 * wide, height: 2 * R }, lead: Math.hypot(x - px, y - py) > 4 ? line(px, py, x, y, 'sk-dim-line') : null, node: markNode(x, y, index + 1, clash.severity === CLASH_SEVERITY.HARD) } : null;
  }).filter(Boolean);
}

/**
 * @param {any[]} trays rows of the Raceway Schedule @param {any[]} clashes from detectClashes(), in the order of the table @param {{ width: number }} size
 * @returns {import('../components/svgKit.mjs').SvgNode | null} null without a tray that has a place
 */
export function clashViews(trays, clashes, { width }) {
  const runs = trays.map(tray => ({ name: trayName(tray), legs: trayLegs(tray) })).filter(run => run.legs.length);
  if (!runs.length) return null;
  const involved = new Set(clashes.flatMap(clash => [clash.trayA, clash.trayB]));
  const marked = clashes.slice(0, MOST_MARKS);
  /** From end to end of all trays, with half their width to each side in plan. */
  const range = axis => {
    const reach = runs.flatMap(run => run.legs.flatMap(leg => { const half = axis === 2 ? 0 : leg.width / 2; return [leg.start[axis] - half, leg.end[axis] - half, leg.start[axis] + half, leg.end[axis] + half]; }));
    return [Math.min(...reach), Math.max(...reach)];
  };
  const [[x0, x1], [y0, y1], [z0, z1]] = [range(0), range(1), range(2)];
  const deepest = Math.max(...runs.flatMap(run => run.legs.map(leg => leg.depth)));
  const [padX, room] = [26, width - 52];

  // ---- From above. North is up when the project counts Y to the north. ----
  const planTop = 44;
  const span = Math.max(x1 - x0, 1);
  const scale = Math.min(room / span, 300 / Math.max(y1 - y0, 1));
  const planHigh = Math.max(60, (y1 - y0) * scale);
  const planLeft = padX + (room - (x1 - x0) * scale) / 2;
  const planY = y => planTop + (planHigh + (y1 - y0) * scale) / 2 - (y - y0) * scale;
  const above = ([x, y]) => [planLeft + (x - x0) * scale, planY(y)];
  const strip = (leg, name) => {
    const [[ax, ay], [bx, by]] = [above(leg.start), above(leg.end)];
    const long = Math.hypot(bx - ax, by - ay);
    const half = Math.max(1.5, leg.width * scale / 2);
    if (long < 1) return rect(ax - half, ay - half, 2 * half, 2 * half, involved.has(name) ? 'sk-load sk-outline' : 'sk-metal');
    const [nx, ny] = [-(by - ay) / long * half, (bx - ax) / long * half];
    return polygon([[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]], involved.has(name) ? 'sk-load sk-outline' : 'sk-metal');
  };
  const planFrame = { x: 0, y: planTop - 18, width, height: planHigh + 36 };
  const planMarks = placeMarks(marked, above, planFrame);

  // ---- From the side, along the longer way. Heights get a scale of their own, or a small gap would not show. ----
  const along = x1 - x0 >= y1 - y0 ? 0 : 1;
  const [a0, a1] = along === 0 ? [x0, x1] : [y0, y1];
  const sideTop = planTop + planHigh + 78;
  const sideHigh = 110;
  const sideScale = room / Math.max(a1 - a0, 1);
  const heightScale = Math.min(sideHigh / Math.max(z1 + deepest - z0, 1), 60);
  const sideFloor = sideTop + sideHigh;
  const side = point => [padX + (point[along] - a0) * sideScale, sideFloor - (point[2] - z0) * heightScale];
  const beam = (leg, name) => {
    const [[ax, ay], [bx, by]] = [side(leg.start), side(leg.end)];
    const deep = Math.max(3, leg.depth * heightScale);
    const className = involved.has(name) ? 'sk-load sk-outline' : 'sk-metal';
    if (Math.abs(bx - ax) < 2) { const half = Math.max(2, leg.width * sideScale / 2); return rect(ax - half, Math.min(ay, by) - deep, 2 * half, Math.abs(by - ay) + deep, className); }
    return polygon([[ax, ay], [bx, by], [bx, by - deep], [ax, ay - deep]], className);
  };
  const sideFrame = { x: 0, y: sideTop - 20, width, height: sideHigh + 34 };
  const sideMarks = placeMarks(marked, side, sideFrame);

  /** Names beside their trays, those in a clash first, as far as there is room. */
  const names = (toPoint, frame, marks) => {
    const taken = marks.map(mark => mark.box);
    return [...runs].sort((a, b) => Number(involved.has(b.name)) - Number(involved.has(a.name))).slice(0, 40).map(run => {
      const leg = run.legs.reduce((longest, item) => (item.length > longest.length ? item : longest));
      const [mx, my] = toPoint([0, 1, 2].map(axis => (leg.start[axis] + leg.end[axis]) / 2));
      const spots = [[8, -8], [8, 18], [-8, -8], [-8, 18], [8, 34], [8, -24]].map(([dx, dy]) => ({ x: mx + dx, y: my + dy, anchor: /** @type {'start' | 'end'} */ (dx > 0 ? 'start' : 'end') }));
      return placeLabel(run.name, spots, taken, frame, { size: 12, halo: true, bold: involved.has(run.name) });
    });
  };
  const [hard, soft] = [clashes.some(clash => clash.severity === CLASH_SEVERITY.HARD), clashes.some(clash => clash.severity !== CLASH_SEVERITY.HARD)];
  const keys = [hard ? { hard: true, text: 'Trays run into each other' } : null, soft ? { hard: false, text: 'Less than your clearance' } : null].filter(Boolean);
  const more = clashes.length > marked.length ? `The ${marked.length} worst of ${clashes.length} places have a number.` : '';
  const keyTop = sideFloor + 34;
  const wayText = `${along === 0 ? 'X' : 'Y'} ${feet(a0)} to ${feet(a1)}, heights ${feet(z0)} to ${feet(z1)}`;
  return drawing({
    width, height: keyTop + keys.length * 24 + (more ? 20 : 0) + 4, title: 'The trays from above and from the side',
    description: `${runs.length} tray${runs.length === 1 ? '' : 's'}${clashes.length ? `, ${clashes.length} numbered place${clashes.length === 1 ? '' : 's'}: ${clashes.slice(0, 8).map((clash, index) => `${index + 1} ${clash.trayA} and ${clash.trayB}`).join('; ')}` : ', none too close'}`,
  },
  label(0, 14, 'From above', { bold: true }),
  runs.map(run => run.legs.map(leg => strip(leg, run.name))),
  names(above, planFrame, planMarks), planMarks.map(mark => mark.lead), planMarks.map(mark => mark.node),
  scaleBar(width, scale, 14),
  label(0, sideTop - 42, 'From the side', { bold: true }),
  label(0, sideTop - 26, fitText(`${wayText}. Heights drawn larger.`, width, 12), { size: 12, className: 'sk-text--muted' }),
  runs.map(run => run.legs.map(leg => beam(leg, run.name))),
  names(side, { ...sideFrame, y: sideTop - 18 }, sideMarks), sideMarks.map(mark => mark.lead), sideMarks.map(mark => mark.node),
  keys.map((key, index) => h('g', {}, markNode(12, keyTop + 10 + index * 24, '', key.hard), label(30, keyTop + 14 + index * 24, fitText(key.text, width - 32)))),
  more ? label(0, keyTop + keys.length * 24 + 14, fitText(more, width), { className: 'sk-text--muted' }) : null);
}

/** A bar of a round length at the top right. */
function scaleBar(width, scale, y) {
  const length = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter(value => value * scale <= Math.min(140, width * 0.3)).at(-1);
  if (!length) return null;
  const long = length * scale;
  const words = feet(length);
  const right = width - 4;
  const box = textBox(right - long - 8, y, words, 'end', 12);
  return box.x < 90 ? null : h('g', {}, line(right - long, y - 4, right, y - 4, 'sk-line'), line(right - long, y - 8, right - long, y, 'sk-line'), line(right, y - 8, right, y, 'sk-line'), label(right - long - 8, y, words, { anchor: 'end', size: 12 }));
}

// ------------------------------------------------------------------ two typed trays

/** The two typed trays as rows of the schedule: A runs along X, B beside it or across it. @param {(key: string) => number | null} read inches, and feet for nothing */
export function typedPair(read) {
  const crossing = read('crossing');
  const row = (id, width, depth, bottom, y) => ({ tray_id: id, inside_width: width, tray_depth: depth, start_z: bottom / 12, end_z: bottom / 12, start_x: 0, end_x: 20, start_y: y, end_y: y });
  const a = row('Tray A', read('widthA'), read('depthA'), read('bottomA'), 0);
  const b = row('Tray B', read('widthB'), read('depthB'), read('bottomB'), crossing ? 0 : read('apart') / 12);
  return [a, crossing ? { ...b, start_x: 10, end_x: 10, start_y: -10, end_y: 10 } : b];
}

const height = (input, text) => measured(input, text, 'in');
export const pairSketch = {
  title: 'Two trays seen from the end',
  fields: {
    widthA: height('#width-a', 'Width of A'), depthA: height('#depth-a', 'Depth of A'), bottomA: height('#bottom-a', 'Height of A'),
    widthB: height('#width-b', 'Width of B'), depthB: height('#depth-b', 'Depth of B'), bottomB: height('#bottom-b', 'Height of B'),
    crossing: { input: '#pair-crossing', label: 'Crossing' },
    apart: { ...height('#pair-apart', 'Center to center'), get optional() { return globalThis.document?.getElementById('pair-crossing')?.checked === true; } },
  },
  draw(values, { width }) {
    const inches = (key, fallback) => values[key].num(fallback);
    const crossing = values.crossing.value === true;
    const a = { x: 0, w: Math.max(1, inches('widthA', 24)), d: Math.max(1, inches('depthA', 4)), z: inches('bottomA', 0) };
    const b = { x: crossing ? 0 : inches('apart', 30), w: Math.max(1, inches('widthB', 24)), d: Math.max(1, inches('depthB', 4)), z: inches('bottomB', 0) };
    // Seen across tray A. A crossing tray shows its side, over the whole picture.
    const wide = crossing ? Math.max(a.w * 2.2, 40) : b.x + (a.w + b.w) / 2;
    const [low, high] = [Math.min(a.z, b.z), Math.max(a.z + a.d, b.z + b.d)];
    const [left, right, top, room] = [66, 66, 34, 150];
    const scale = Math.min((width - left - right) / wide, room / Math.max(high - low, 1));
    const bottom = top + room;
    const start = crossing ? left + (width - left - right) / 2 : left + (width - left - right - wide * scale) / 2 + a.w * scale / 2;
    const place = tray => ({ x: start + (tray.x - tray.w / 2) * scale, y: bottom - (tray.z + tray.d - low) * scale, width: tray.w * scale, depth: Math.max(3, tray.d * scale) });
    const [pa, pb] = [place(a), place(b)];
    // The gap in the air between them, level or upright.
    const level = crossing ? -1 : b.x - (a.w + b.w) / 2;
    const upright = Math.max(b.z - a.z - a.d, a.z - b.z - b.d);
    const upper = a.z > b.z ? pa : pb;
    const lower = a.z > b.z ? pb : pa;
    const middle = crossing ? start : (Math.max(pa.x, pb.x) + Math.min(pa.x + pa.width, pb.x + pb.width)) / 2;
    const gap = level >= 0 && upright < 0
      ? dimension({ x1: pa.x + pa.width, x2: pb.x, y1: bottom, y2: bottom, offset: 24, text: tidyText(level, 'in', { digits: 2 }) })
      : upright >= 0 && level < 0 ? dimension({ x1: middle, x2: middle, y1: upper.y + upper.depth, y2: lower.y, text: tidyText(upright, 'in', { digits: 2 }) }) : null;
    return {
      height: bottom + 62,
      description: `Tray A ${values.widthA.text} wide, tray B ${values.widthB.text} wide, ${crossing ? 'crossing' : `${values.apart.text} center to center`}`,
      parts: [
        crossing
          ? part('widthB', rect(left - 20, pb.y, width - left - right + 40, pb.depth, 'sk-metal'))
          : part('widthB', traySection({ x: pb.x, y: pb.y, width: pb.width, depth: pb.depth })),
        part('widthA', traySection({ x: pa.x, y: pa.y, width: pa.width, depth: pa.depth })),
        part('bottomA', label(0, 14, fitText(`A: ${values.widthA.text} x ${values.depthA.text}, at ${values.bottomA.text}`, width / 2 - 6, 12), { size: 12 })),
        part('bottomB', label(width, 14, fitText(`B: ${values.widthB.text} x ${values.depthB.text}, at ${values.bottomB.text}`, width / 2 - 6, 12), { size: 12, anchor: 'end' })),
        // The letters stand in the trays, beside where a height would be measured.
        label(crossing ? pa.x + 8 : pa.x + pa.width / 4, pa.y + pa.depth - 5, 'A', { bold: true, halo: true }),
        label(crossing ? left - 12 : pb.x + pb.width / 4, pb.y + pb.depth - 5, 'B', { bold: true, halo: true }),
        gap,
        crossing ? null : part('apart', label(0, bottom + 56, fitText(`Center to center ${values.apart.text}`, width))),
        crossing ? label(0, bottom + 56, fitText('Tray B crosses over or under tray A', width)) : null,
      ],
    };
  },
};
