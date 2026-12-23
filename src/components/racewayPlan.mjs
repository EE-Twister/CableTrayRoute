// @ts-check
/** The raceways of the schedule seen from above, from their own coordinates, with gaps and open ends marked. A click opens the row. */
import { withUnit } from '../../analysis/answerModel.mjs';
import { feet, gapText } from '../../analysis/racewayPlan.mjs';
import { boxesOverlap, boxInside, circle, drawing, fitText, h, label, line, path as curve, placeLabel, textBox } from './svgKit.mjs';

/** @typedef {ReturnType<typeof import('../../analysis/racewayPlan.mjs').buildRacewayPlan>} RacewayPlan */

const SMALL = 12;
const EDGE = 26;
const FOOT = 34;

/** A round length for the scale bar. @param {number} most */
function roundLength(most) {
  const power = 10 ** Math.floor(Math.log10(most));
  return [5, 2, 1].map(step => step * power).find(step => step <= most) || power;
}

/**
 * @param {RacewayPlan} plan
 * @param {{ width: number }} size
 */
export function racewayPlanNode(plan, { width }) {
  const points = plan.runs.flatMap(run => run.points);
  const [left, right] = [Math.min(...points.map(point => point[0])), Math.max(...points.map(point => point[0]))];
  const [low, high] = [Math.min(...points.map(point => point[1])), Math.max(...points.map(point => point[1]))];
  const spanX = right - left;
  const spanY = high - low;
  const most = Math.min(420, Math.max(220, width * 0.6));
  // One scale both ways, so that a right angle looks like one.
  const scale = Math.min((width - 2 * EDGE) / Math.max(spanX, 1e-6), (most - 2 * EDGE) / Math.max(spanY, 1e-6), 60);
  const height = Math.max(120, spanY * scale + 2 * EDGE) + FOOT;
  const padX = (width - spanX * scale) / 2;
  const padY = (height - FOOT - spanY * scale) / 2;
  /** Y grows to the north, so up on the plan. @param {number[]} point */
  const place = point => /** @type {[number, number]} */ ([Math.round((padX + (point[0] - left) * scale) * 10) / 10, Math.round((padY + (high - point[1]) * scale) * 10) / 10]);
  const frame = { x: 2, y: 2, width: width - 4, height: height - FOOT - 2 };
  /** @type {import('./svgKit.mjs').Box[]} */
  const taken = [];

  const breaks = plan.gaps.map(gap => ({ gap, from: place(gap.at), to: place(/** @type {any} */ (gap.target)) }));
  const onBreak = (x, y) => breaks.some(({ from, to }) => [0, 0.25, 0.5, 0.75, 1].some(t => Math.hypot(from[0] + (to[0] - from[0]) * t - x, from[1] + (to[1] - from[1]) * t - y) < 12));
  // The number stands beside its gap, at the first free place. Without one the list still has it.
  const marks = breaks.map(({ gap, from, to }, index) => {
    const [mx, my] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    const spot = [[0, -17], [0, 17], [17, 0], [-17, 0], [15, -15], [-15, 15], [15, 15], [-15, -15], [0, -36], [0, 36], [36, 0], [-36, 0]]
      .map(([dx, dy]) => [mx + dx, my + dy])
      .find(([x, y]) => {
        const box = { x: x - 10, y: y - 10, width: 20, height: 20 };
        return boxInside(box, frame) && !onBreak(x, y) && !taken.some(other => boxesOverlap(box, other));
      });
    if (spot) taken.push({ x: spot[0] - 10, y: spot[1] - 10, width: 20, height: 20 });
    return { index, gap, from, to, spot };
  });
  const drawn = plan.runs.map(run => run.points.map(place));
  const legs = drawn.flatMap(corners => corners.slice(1).map((corner, index) => [corners[index], corner]));
  // Keep a name off the raceways where there is room beside them.
  const onRun = box => legs.some(([[ax, ay], [bx, by]]) => {
    const steps = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / 6));
    return Array.from({ length: steps + 1 }, (_, step) => step / steps).some(t => {
      const [x, y] = [ax + (bx - ax) * t, ay + (by - ay) * t];
      return x > box.x - 3 && x < box.x + box.width + 3 && y > box.y - 3 && y < box.y + box.height + 3;
    });
  });
  const order = plan.runs.map((run, index) => index).sort((a, b) => plan.runs[b].length - plan.runs[a].length);
  /** @type {Map<number, any>} */
  const names = new Map();
  order.forEach(index => {
    const corners = drawn[index];
    const middle = Math.floor((corners.length - 1) / 2);
    const x = (corners[middle][0] + corners[middle + 1][0]) / 2;
    const y = (corners[middle][1] + corners[middle + 1][1]) / 2;
    const text = fitText(plan.runs[index].tag, Math.min(150, width / 2 - 12), SMALL, true);
    const half = textBox(0, 0, text, 'start', SMALL, true).width / 2;
    const kept = Math.max(half + 4, Math.min(width - half - 4, x));
    const places = [[kept, y - 9, 'middle'], [kept, y + 20, 'middle'], [x + 9, y + 4, 'start'], [x - 9, y + 4, 'end'], [kept, y - 25, 'middle'], [kept, y + 36, 'middle']]
      .map(([px, py, anchor]) => ({ x: Number(px), y: Number(py), anchor: /** @type {any} */ (anchor) }));
    names.set(index, placeLabel(text, places, taken, frame, { size: SMALL, bold: true, halo: true, title: plan.runs[index].tag }, onRun));
  });

  const bar = roundLength(Math.min((width * 0.35) / scale, 1e6));
  const barLength = bar * scale;
  const foot = height - 14;
  return drawing({ width, height, title: 'Plan of the raceways', description: `${plan.runs.length} drawn, ${plan.gaps.length} gaps, ${plan.open.length} open ends. North is up`, links: true, className: 'rw-plan' },
    plan.runs.map((run, index) => h('g', { class: `rw-run rw-run--${run.kind.toLowerCase()}`, 'data-plan-row': `${run.table}:${run.row}`, tabindex: '0', role: 'button', 'aria-label': `${run.tag}, ${run.kind.toLowerCase()}, ${feet(run.length)}. Go to its row` },
      h('title', {}, `${run.tag}, ${run.kind.toLowerCase()}, ${feet(run.length)}`),
      curve(`M${drawn[index].map(corner => corner.join(' ')).join('L')}`, 'rw-run__touch'),
      curve(`M${drawn[index].map(corner => corner.join(' ')).join('L')}`, 'rw-run__line'),
      drawn[index].length === 2 && Math.hypot(drawn[index][0][0] - drawn[index][1][0], drawn[index][0][1] - drawn[index][1][1]) < 3 ? circle(drawn[index][0][0], drawn[index][0][1], 7, 'rw-riser') : null)),
    plan.ends.filter(end => end.state !== 'gap').map(end => {
      const [x, y] = place(end.at);
      return circle(x, y, end.state === 'open' ? 4.5 : 3, end.state === 'open' ? 'rw-open' : 'rw-joint');
    }),
    marks.map(({ index, from, to, spot, gap }) => h('g', { class: 'rw-gap' }, h('title', {}, gapText(gap)),
      circle((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 6, 'rw-gap__ring'),
      line(from[0], from[1], to[0], to[1], 'rw-gap__line'),
      spot ? [circle(spot[0], spot[1], 9, 'rw-gap__disc'), label(spot[0], spot[1] + 4, String(index + 1), { anchor: 'middle', size: SMALL, bold: true })] : null)),
    [...names.values()].filter(Boolean),
    line(10, foot, 10 + barLength, foot, 'sk-line'),
    line(10, foot - 5, 10, foot + 5, 'sk-line'),
    line(10 + barLength, foot - 5, 10 + barLength, foot + 5, 'sk-line'),
    label(18 + barLength, foot + 4, withUnit(bar, 'ft'), { size: SMALL }),
    label(width - 8, foot + 4, 'N ↑', { size: SMALL, anchor: 'end', bold: true }));
}
