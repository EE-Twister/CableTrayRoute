/** The plan of Tray Hardware BOM: each tray with its supports as bars across it, and a letter where a fitting goes. Every part is counted below. */
import { drawing, fitText, h, label, line, placeLabel, polygon, rect, textWidth } from '../components/svgKit.mjs';
import { countOf } from '../../analysis/answerModel.mjs';
import { trayLegs, trayName } from '../../analysis/clashDetect.mjs';
import { MARK_R, markHalfWidth, nameSpots, placeMarks, scaleBar, stripBox } from '../structural/planMarks.mjs';

const LETTERS = { elbow: 'E', tee: 'T', cross: 'X', reducer: 'R', splice_plate: 'S' };
const NAMES = { elbow: ['elbows', 'elbow'], tee: ['tees', 'tee'], cross: ['crosses', 'cross'], reducer: ['reducers', 'reducer'], splice_plate: ['splices between trays', 'splice between trays'] };
const letterOf = type => LETTERS[type] || 'J';
/** More marks than this hide the trays. */
const MOST_MARKS = 60;

const markNode = (x, y, letter) => h('g', { 'data-fitting': letter }, rect(x - MARK_R, y - MARK_R, 2 * MARK_R, 2 * MARK_R, 'sk-body', { rx: 4 }), label(x, y + 4, letter, { anchor: 'middle', size: 12, bold: true }));

/** The supports stand as far apart as the list spaces them: from end to end in equal spans. */
function supportPoints(legs, count) {
  const total = legs.reduce((sum, leg) => sum + leg.length, 0);
  return Array.from({ length: count }, (_, index) => {
    let left = total * index / Math.max(1, count - 1);
    const leg = legs.find((item, at) => { if (left <= item.length + 1e-9 || at === legs.length - 1) return true; left -= item.length; return false; });
    const share = Math.min(1, left / leg.length);
    return { point: leg.start.map((value, axis) => value + (leg.end[axis] - value) * share), leg };
  });
}

/**
 * @param {any[]} trays @param {any} bom from buildTrayHardwareBOM() or buildTypedRunBOM() @param {{ width: number, typed?: boolean }} options
 * @returns {import('../components/svgKit.mjs').SvgNode | null} null without a tray that has a place
 */
export function takeoffPlan(trays, bom, { width, typed = false }) {
  const supportsOf = new Map(bom.supports.map(row => [row.tray_id, row]));
  const runs = trays.map(tray => ({ name: trayName(tray), legs: trayLegs(tray), support: supportsOf.get(tray.tray_id) })).filter(run => run.legs.length && run.support);
  if (!runs.length) return null;
  const range = axis => {
    const reach = runs.flatMap(run => run.legs.flatMap(leg => [leg.start[axis] - leg.width / 2, leg.end[axis] + leg.width / 2, leg.end[axis] - leg.width / 2, leg.start[axis] + leg.width / 2]));
    return [Math.min(...reach), Math.max(...reach)];
  };
  const [[x0, x1], [y0, y1]] = [range(0), range(1)];
  const top = 44;
  const [pad, room] = [26, width - 52];
  const scale = Math.min(room / Math.max(x1 - x0, 1), 320 / Math.max(y1 - y0, 1));
  const high = Math.max(56, (y1 - y0) * scale);
  const left = pad + (room - (x1 - x0) * scale) / 2;
  const base = top + (high + (y1 - y0) * scale) / 2;
  const toPoint = ([x, y]) => [left + (x - x0) * scale, base - (y - y0) * scale];
  const frame = { x: 0, y: top - 20, width, height: high + 42 };

  const strips = [];
  const bars = [];
  const [barBoxes, stripBoxes] = [[], []];
  const bar = (x1, y1, x2, y2) => { bars.push(line(x1, y1, x2, y2, 'sk-brace')); barBoxes.push({ x: Math.min(x1, x2) - 2, y: Math.min(y1, y2) - 2, width: Math.abs(x2 - x1) + 4, height: Math.abs(y2 - y1) + 4 }); };
  const manySupports = bom.supports.reduce((sum, row) => sum + row.bracket_qty, 0) > 400;
  for (const run of runs) {
    for (const leg of run.legs) {
      const [[ax, ay], [bx, by]] = [toPoint(leg.start), toPoint(leg.end)];
      const long = Math.hypot(bx - ax, by - ay);
      const half = Math.max(2.5, leg.width * scale / 2);
      if (long < 1) { strips.push(rect(ax - half, ay - half, 2 * half, 2 * half, 'sk-metal sk-outline')); continue; }
      const [nx, ny] = [-(by - ay) / long * half, (bx - ax) / long * half];
      strips.push(polygon([[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]], 'sk-metal sk-outline'));
      stripBoxes.push(...stripBox([ax, ay], [bx, by], half));
    }
    if (manySupports) continue;
    for (const { point, leg } of supportPoints(run.legs, run.support.bracket_qty)) {
      const [px, py] = toPoint(point);
      const [dx, dy] = [(leg.end[0] - leg.start[0]) * scale, -(leg.end[1] - leg.start[1]) * scale];
      const long = Math.hypot(dx, dy);
      const reach = Math.max(2.5, leg.width * scale / 2) + 5;
      // Supports of a riser lie under each other here.
      if (long < 1) bar(px - reach, py, px + reach, py);
      else bar(px - dy / long * reach, py + dx / long * reach, px + dy / long * reach, py - dx / long * reach);
    }
  }
  const placed = bom.fittings.filter(fitting => Array.isArray(fitting.at)).slice(0, MOST_MARKS);
  const marks = placeMarks(placed, fitting => ({ at: toPoint(fitting.at), text: 'E' }), frame, (x, y, fitting) => markNode(x, y, letterOf(fitting.type)), barBoxes);
  const taken = [...marks.map(mark => mark.box), ...barBoxes, ...stripBoxes];
  const names = [...runs].sort((a, b) => b.support.length_ft - a.support.length_ft).slice(0, 40).map(run => {
    const leg = run.legs.reduce((longest, item) => (item.length > longest.length ? item : longest));
    return placeLabel(run.name, nameSpots(toPoint, leg, Math.max(2.5, leg.width * scale / 2)), taken, frame, { size: 12, halo: true });
  });

  // ---- The key, with how many of each. ----
  const count = type => bom.fittings.filter(item => item.type === type).reduce((sum, item) => sum + (item.qty ?? 1), 0);
  const kinds = [...new Set(bom.fittings.map(item => item.type))];
  const brackets = bom.supports.reduce((sum, row) => sum + row.bracket_qty, 0);
  const entries = [
    { mark: (x, y) => line(x, y - 9, x, y + 9, 'sk-brace'), text: countOf(brackets, 'supports') },
    ...kinds.map(type => ({ mark: (x, y) => markNode(x, y, letterOf(type)), text: NAMES[type] ? countOf(count(type), ...NAMES[type]) : countOf(count(type), 'other junctions') })),
  ];
  let [kx, ky] = [0, top + high + 46];
  const keys = entries.map(entry => {
    const wide = 34 + textWidth(entry.text) + 16;
    if (kx && kx + wide > width) { kx = 0; ky += 26; }
    const node = h('g', {}, entry.mark(kx + markHalfWidth('E') + 3, ky - 4), label(kx + 28, ky, fitText(entry.text, width - 30)));
    kx += wide;
    return node;
  });
  const lines = [
    typed && bom.fittings.length ? 'The runs have no route, so their fittings are only counted.' : '',
    marks.length < bom.fittings.filter(fitting => Array.isArray(fitting.at)).length ? 'Not every fitting has room for its letter. The list has them all.' : '',
    manySupports ? 'There are too many supports to draw.' : '',
  ].filter(Boolean);
  return drawing({
    width, height: ky + 12 + lines.length * 20, title: 'Where the parts go, seen from above',
    description: `${countOf(runs.length, 'trays')} with ${entries.map(entry => entry.text).join(', ')}`,
  },
  label(0, 14, typed ? 'The runs you typed' : 'From above', { bold: true }), scaleBar(width, scale, 14),
  strips, bars, names, marks.map(mark => mark.lead), marks.map(mark => mark.node), keys,
  lines.map((text, index) => label(0, ky + 22 + index * 20, fitText(text, width, 12), { size: 12, className: 'sk-text--muted' })));
}
