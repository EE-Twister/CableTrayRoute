/** The plan of Substation Layout: every item to scale with its clearance, its tag and its voltage row, the fence with its size, and the outline of the ground grid. */
import { boxesOverlap, drawing, fitText, h, label, line, placeLabel, rect, textBox, textWidth } from '../components/svgKit.mjs';
import { dimension } from '../components/sketchParts.mjs';
import { scaleBar } from '../structural/planMarks.mjs';
import { tidyText } from '../structural/sketchFields.mjs';

const feet = value => tidyText(Math.round(value), 'ft', { digits: 0 });
const kv = value => (value > 0 ? (value < 1 ? `${Number((value * 1000).toFixed(0))} V` : `${Number(value.toFixed(2))} kV`) : 'No voltage');

/**
 * @param {any} layout from runSubstationLayout() @param {{ width: number }} size
 * @returns {import('../components/svgKit.mjs').SvgNode | null} null for a yard without equipment
 */
export function yardPlan(layout, { width }) {
  if (!layout.footprints?.length) return null;
  const grid = layout.groundGridPolygon;
  const [minX, maxX] = [Math.min(...grid.map(p => p.x)), Math.max(...grid.map(p => p.x))];
  const [minY, maxY] = [Math.min(...grid.map(p => p.y)), Math.max(...grid.map(p => p.y))];
  // Room for the sizes of the fence above and to the left.
  const [left, top] = [78, 72];
  // Whichever of width and height is tighter sets the scale, so that nothing is cut off.
  const scale = Math.min((width - left - 6) / (maxX - minX), 620 / (maxY - minY));
  const [wide, high] = [(maxX - minX) * scale, (maxY - minY) * scale];
  const x0 = left + (width - left - 6 - wide) / 2;
  const x = value => x0 + (value - minX) * scale;
  const y = value => top + (value - minY) * scale;
  const { fence } = layout;
  const box = item => ({ x: x(item.x), y: y(item.y), width: item.w * scale, height: item.h * scale });
  const clearanceOf = item => ({ x: x(item.envX), y: y(item.envY), width: item.envW * scale, height: item.envH * scale });
  const bodies = layout.footprints.map(box);
  const frame = { x: x(fence.x) + 2, y: y(fence.y) + 2, width: fence.width * scale - 4, height: fence.height * scale - 4 };

  // ---- Voltages first: a row without its voltage can't be read. ----
  const taken = [...bodies];
  const rowNames = (layout.lanes || []).map(lane => {
    const [laneX, laneY, laneHigh] = [x(layout.boundingBox.minX), y(lane.y), lane.height * scale];
    return placeLabel(kv(lane.voltageKv), [[0, -6], [0, laneHigh + 15], [lane.width * scale / 2, -6], [lane.width * scale / 2, laneHigh + 15]].map(([dx, dy]) => ({ x: laneX + dx, y: laneY + dy, anchor: /** @type {'start'} */ ('start') })), taken, frame, { size: 12, bold: true, halo: true });
  });
  let hidden = 0;
  const tags = layout.footprints.map((item, index) => {
    const body = bodies[index];
    const inside = textWidth(item.tag, 12) + 6 <= body.width && body.height >= 17;
    if (inside) return label(body.x + body.width / 2, body.y + body.height / 2 + 4, item.tag, { anchor: 'middle', size: 12 });
    const [midX, right, under] = [body.x + body.width / 2, body.x + body.width + 4, body.y + body.height];
    const spots = [{ x: midX, y: under + 13, anchor: 'middle' }, { x: midX, y: body.y - 4, anchor: 'middle' }, { x: right, y: body.y + body.height / 2 + 4, anchor: 'start' }, { x: body.x - 4, y: body.y + body.height / 2 + 4, anchor: 'end' }, { x: midX, y: under + 26, anchor: 'middle' }, { x: midX, y: body.y - 17, anchor: 'middle' }];
    const node = placeLabel(item.tag, spots, taken, frame, { size: 12, halo: true });
    if (!node) hidden += 1;
    return node;
  });

  const lowest = top + high;
  const keys = [['sk-metal sk-outline', 'Equipment'], ['yard-clearance', 'Clearance'], ['yard-fence', 'Fence'], ['yard-grid', 'Ground grid outline']];
  let [kx, ky] = [0, lowest + 30];
  const key = keys.map(([className, text]) => {
    const long = 32 + textWidth(text) + 16;
    if (kx && kx + long > width) { kx = 0; ky += 22; }
    const node = h('g', {}, rect(kx + 2, ky - 12, 22, 14, className), label(kx + 32, ky, text));
    kx += long;
    return node;
  });
  const note = hidden ? `${hidden} tag${hidden === 1 ? ' has' : 's have'} no room here. The table lists every item.` : '';
  const fenceBox = { x: x(fence.x), y: y(fence.y), width: fence.width * scale, height: fence.height * scale };
  return drawing({
    width, height: ky + (note ? 28 : 10), title: 'The yard from above',
    description: `${layout.footprints.length} items inside a fence of ${feet(fence.width)} by ${feet(fence.height)}. ${(layout.lanes || []).map(lane => `${kv(lane.voltageKv)}: ${layout.footprints.filter(item => item.voltageKv === lane.voltageKv).map(item => item.tag).join(', ')}`).join('. ')}`,
  },
  label(0, 14, 'From above', { bold: true }), scaleBar(width, scale, 14),
  rect(x(minX), y(minY), wide, high, 'yard-grid'),
  rect(fenceBox.x, fenceBox.y, fenceBox.width, fenceBox.height, 'yard-fence'),
  layout.footprints.map((item, index) => h('g', { 'data-item': item.tag }, rect(clearanceOf(item).x, clearanceOf(item).y, clearanceOf(item).width, clearanceOf(item).height, 'yard-clearance'), rect(bodies[index].x, bodies[index].y, bodies[index].width, bodies[index].height, 'sk-metal sk-outline'))),
  dimension({ x1: fenceBox.x, y1: top - 14, x2: fenceBox.x + fenceBox.width, y2: top - 14, text: feet(fence.width) }),
  dimension({ x1: x(minX) - 10, y1: fenceBox.y, x2: x(minX) - 10, y2: fenceBox.y + fenceBox.height, text: feet(fence.height), side: 'left' }),
  rowNames, tags, key,
  note ? label(0, ky + 22, fitText(note, width, 12), { size: 12, className: 'sk-text--muted' }) : null);
}
