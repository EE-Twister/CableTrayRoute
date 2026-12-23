// @ts-check
/** The room from above and from the side, with its luminaires where they are entered or evenly spaced. */
import { generateDefaultFixtureLayout, MAX_LIGHTING_FIXTURE_LAYOUT_COUNT } from '../../analysis/lighting.mjs';
import { dimension, groundLine, part } from '../components/sketchParts.mjs';
import { circle, h, label, line, polygon, rect, textWidth } from '../components/svgKit.mjs';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
/** Above this the numbers in the luminaires would run into each other. */
const MOST_NUMBERS = 24;

/** The luminaires as the study places them. @param {number} length @param {number} width @param {number} count @param {Array<{ x: number, y: number }>} entered */
export function placedLuminaires(length, width, count, entered = []) {
  if (entered.length) return { positions: entered.slice(0, MAX_LIGHTING_FIXTURE_LAYOUT_COUNT), even: false };
  return { positions: generateDefaultFixtureLayout(length, width, clamp(Math.floor(count) || 1, 1, MAX_LIGHTING_FIXTURE_LAYOUT_COUNT)).positions, even: true };
}

/** A dimension with the name of the height over its number. */
const height = (field, name, options) => {
  const { x1, y1, y2, offset } = options;
  const side = offset < 0 ? -1 : 1;
  return part(field, dimension(options), label(x1 + offset + side * 7, (y1 + y2) / 2 - 11, name, { anchor: side < 0 ? 'end' : 'start', className: 'sk-text--muted' }));
};

/**
 * @param {{ positions?: () => Array<{ x: number, y: number }> }} [options] what is entered by hand
 * @returns {import('../components/inputSketch.mjs').SketchDraw}
 */
export const drawLightingRoom = ({ positions = () => [] } = {}) => (values, { width }) => {
  const [length, across] = [clamp(values.length.num(60), 0.1, 1e6), clamp(values.width.num(10), 0.1, 1e6)];
  const [left, right] = [66, 76];
  const room = width - left - right;
  const scale = Math.min(room / length, 150 / across);
  const [planW, planH] = [clamp(length * scale, 60, room), clamp(across * scale, 26, 150)];
  const x = left + (room - planW) / 2;
  const top = 26;
  const { positions: placed, even } = placedLuminaires(length, across, values.count.num(1), positions());
  const spots = placed.map(({ x: along, y: side }) => ({ along, side, outside: along < 0 || along > length || side < 0 || side > across, px: x + (clamp(along, 0, length) / length) * planW, py: top + planH - (clamp(side, 0, across) / across) * planH }));
  const columns = new Set(spots.map(spot => Math.round(spot.px))).size;
  const rows = new Set(spots.map(spot => Math.round(spot.py))).size;
  const numbered = even && spots.length <= MOST_NUMBERS && planW / (columns + 1) > 22 && planH / (rows + 1) > 12;
  const plan = [
    label(x, 14, 'From above', { bold: true }),
    rect(x, top, planW, planH, 'sk-body'),
    part('count', spots.map((spot, index) => h('g', {},
      circle(spot.px, spot.py, numbered ? 9 : 4, spot.outside ? 'sk-force-head' : numbered ? 'sk-soft' : 'sk-ink'),
      numbered ? label(spot.px, spot.py + 4, String(index + 1), { anchor: 'middle', size: 11 }) : null))),
    dimension({ field: 'length', x1: x, y1: top + planH, x2: x + planW, y2: top + planH, offset: 24, text: values.length.text }),
    dimension({ field: 'width', x1: x, y1: top, x2: x, y2: top + planH, offset: -10, text: values.width.text }),
  ];

  const sideTop = top + planH + 70;
  const heights = { ceiling: Math.max(0, values.ceiling.num(9)), mounting: Math.max(0, values.mounting.num(9)), plane: Math.max(0, values.plane.num(0)) };
  const most = Math.max(1, heights.ceiling, heights.mounting, heights.plane);
  const floor = sideTop + 90;
  const at = value => floor - (value / most) * 90;
  const across1 = spots.filter((spot, index) => spots.findIndex(other => Math.abs(other.px - spot.px) < 1) === index).slice(0, 60);
  const plane = at(heights.plane);
  const lamp = at(heights.mounting);
  const reach = clamp(planW / (across1.length + 1), 6, 60);
  const said = heights.plane > 0 ? `Light is checked ${values.plane.text} up` : 'Light is checked at the floor';
  const side = [
    label(x, sideTop - 14, 'From the side', { bold: true }),
    plane > lamp ? across1.map(spot => polygon([[spot.px, lamp], [clamp(spot.px - reach, x, x + planW), plane], [clamp(spot.px + reach, x, x + planW), plane]], 'sk-soft')) : null,
    line(x, at(heights.ceiling), x + planW, at(heights.ceiling), 'sk-line'),
    part('count', across1.map(spot => rect(spot.px - 6, lamp, 12, 5, 'sk-ink'))),
    groundLine({ x1: x, x2: x + planW, y: floor }),
    part('plane', heights.plane > 0 ? line(x, plane, x + planW, plane, 'sk-dim-line') : null, label(clamp(x + planW / 2 - textWidth(said) / 2, 2, width - textWidth(said) - 2), floor + 34, said)),
    height('ceiling', 'Ceiling', { x1: x, y1: at(heights.ceiling), x2: x, y2: floor, offset: -10, text: values.ceiling.text }),
    height('mounting', 'Mounted', { x1: x + planW, y1: lamp, x2: x + planW, y2: floor, offset: 10, text: values.mounting.text }),
  ];
  return {
    height: floor + 42,
    description: `A room of ${values.length.text} by ${values.width.text} with ${spots.length} ${even ? 'evenly spaced ' : ''}luminaires at ${values.mounting.text}. ${said}`,
    parts: [plan, side],
  };
};
