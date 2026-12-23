// @ts-check
/**
 * How bright each spot of the room is: a map with its scale, and the light along the path against the two limits.
 * Both come from the study's grid, the calculated one or the estimate.
 */
import { darkestPoint, indexedToArray, NFPA_EGRESS_AVG_FC, NFPA_EGRESS_MIN_FC } from '../../analysis/lighting.mjs';
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { circle, drawing, h, label, line, rect, textWidth } from '../components/svgKit.mjs';

/** From which light a color starts, in footcandles. The first one is too dark, whatever the average is. */
export const LIGHT_BANDS = Object.freeze([
  { from: 0, className: 'light-band--dark', words: 'too dark' },
  { from: NFPA_EGRESS_MIN_FC, className: 'light-band--1', words: '' },
  { from: 0.5, className: 'light-band--2', words: '' },
  { from: NFPA_EGRESS_AVG_FC, className: 'light-band--3', words: '' },
  { from: 2, className: 'light-band--4', words: '' },
  { from: 5, className: 'light-band--5', words: '' },
]);
const bandOf = value => LIGHT_BANDS.reduce((found, band, index) => (value >= band.from ? index : found), 0);

/**
 * @typedef {{ grid: any, rows: number, cols: number, minFc: number, maxFc: number, avgFc: number }} LightGrid
 * @typedef {{ length: number, width: number, positions?: Array<{ x: number, y: number }>, planeZeroDeg?: number | null }} Room in feet; the last is where the 0° plane of the luminaires points, counterclockwise from the length
 * @typedef {{ light: (fc: number) => string, distance: (feet: number) => string }} Say writes a value in the chosen unit
 */

/** The room from above, colored by its light. @param {LightGrid} grid @param {Room} room @param {{ width: number, say: Say }} options */
export function lightMapNode(grid, room, { width, say }) {
  const values = indexedToArray(grid.grid);
  const scale = Math.min((width - 4) / room.length, 220 / room.width);
  const [w, height] = [Math.max(80, room.length * scale), Math.max(40, room.width * scale)];
  const x = 2;
  const top = 4;
  const [cellW, cellH] = [w / grid.cols, height / grid.rows];
  const cells = Array.from({ length: grid.rows }, (_, row) => {
    /** Neighbors of one color are one box, so that a large room stays a small drawing. @type {any[]} */
    const runs = [];
    for (let col = 0; col < grid.cols; col += 1) {
      const band = bandOf(values[row * grid.cols + col]);
      const last = runs[runs.length - 1];
      if (last?.band === band) last.count += 1; else runs.push({ band, col, count: 1 });
    }
    return runs.map(run => rect(x + run.col * cellW, top + height - (row + 1) * cellH, run.count * cellW + 0.4, cellH + 0.4, `light-band ${LIGHT_BANDS[run.band].className}`));
  });
  const dark = darkestPoint(grid, room.length, room.width);
  const [dx, dy] = dark ? [x + (dark.alongFt / room.length) * w, top + height - (dark.acrossFt / room.width) * height] : [0, 0];
  // The scale: a box and a text for each color, on as many lines as it takes.
  let [sx, sy] = [x, top + height + 40];
  const used = new Set(values.map(bandOf));
  const scaleKey = LIGHT_BANDS.map((band, index) => {
    if (!used.has(index)) return null;
    const next = LIGHT_BANDS[index + 1];
    const text = index === 0 ? `below ${say.light(band.from || LIGHT_BANDS[1].from)}, ${band.words}` : next ? `${say.light(band.from)} to ${say.light(next.from)}` : `${say.light(band.from)} and more`;
    const room2 = 18 + textWidth(text) + 16;
    if (sx + room2 > width && sx > x) { sx = x; sy += 22; }
    const node = h('g', {}, rect(sx, sy - 11, 14, 14, `light-band ${band.className} light-band--key`), label(sx + 19, sy, text));
    sx += room2;
    return node;
  });
  // The study's own rounded number, so that the map, the chart and the answer print the same.
  const words = dark ? `Darkest: ${say.light(grid.minFc)}` : '';
  const from = Math.min(Math.max(2, dx - textWidth(words) / 2), Math.max(2, width - textWidth(words) - 2));
  const turn = ((room.planeZeroDeg || 0) * Math.PI) / 180;
  const spots = (room.positions || []).map(spot => [x + (Math.min(room.length, Math.max(0, spot.x)) / room.length) * w, top + height - (Math.min(room.width, Math.max(0, spot.y)) / room.width) * height]);
  return drawing({ width, height: sy + 8, title: 'Light on the floor, from above', description: dark ? `The darkest spot gets ${say.light(grid.minFc)}, ${say.distance(dark.alongFt)} along and ${say.distance(dark.acrossFt)} across. The brightest gets ${say.light(grid.maxFc)}` : '', className: 'light-map' },
    cells, rect(x, top, w, height, 'light-map__edge'),
    spots.map(([px, py]) => circle(px, py, 3, 'sk-ink')),
    Number.isFinite(room.planeZeroDeg) ? spots.map(([px, py]) => line(px, py, px + 11 * Math.cos(turn), py - 11 * Math.sin(turn), 'light-map__edge')) : null,
    dark ? [circle(dx, dy, 6, 'light-map__dark'), line(dx, dy + 6, dx, top + height + 6, 'sk-line'), label(from, top + height + 19, words, { bold: true })] : null,
    scaleKey);
}

/**
 * The light along the length of the room, as a line chart of chartKit.mjs: the darkest spot across it, and its middle.
 * @param {LightGrid} grid @param {Room} room
 * @param {{ feet?: (value: number) => number, light?: (value: number) => number, distanceUnit?: string, lightUnit?: string }} [units] turns base values into shown ones
 * @returns {import('../components/chartKit.mjs').LineModel}
 */
export function lightAlongPath(grid, room, { feet = value => value, light = value => value, distanceUnit = 'ft', lightUnit = 'fc' } = {}) {
  const values = indexedToArray(grid.grid);
  // A log scale has no zero. Nothing is printed from this floor except the shape of the line.
  const shown = value => light(Math.max(value, 0.001));
  const columns = Array.from({ length: grid.cols }, (_, col) => {
    const across = Array.from({ length: grid.rows }, (_row, row) => values[row * grid.cols + col]);
    return { x: feet((col + 0.5) * (room.length / grid.cols)), low: Math.min(...across), middle: across[Math.floor(grid.rows / 2)] };
  });
  const darkest = columns.reduce((low, column) => (column.low < low.low ? column : low), columns[0]);
  const unit = value => `${tidyNumber(light(value))} ${lightUnit}`;
  return {
    type: 'line', title: 'Light along the path', x: { label: 'Along the room', unit: distanceUnit, min: 0, max: feet(room.length) }, y: { label: 'Light', unit: lightUnit, scale: 'log' },
    series: [{ name: 'Middle of the path', points: columns.map(column => [column.x, shown(column.middle)]) }, { name: 'Darkest spot across it', points: columns.map(column => [column.x, shown(column.low)]) }],
    limits: [{ value: light(NFPA_EGRESS_AVG_FC), label: `Average needed, ${unit(NFPA_EGRESS_AVG_FC)}` }, { value: light(NFPA_EGRESS_MIN_FC), label: `Least at any point, ${unit(NFPA_EGRESS_MIN_FC)}` }],
    points: [{ x: darkest.x, y: shown(darkest.low), label: `Darkest: ${unit(grid.minFc)}`, status: darkest.low < NFPA_EGRESS_MIN_FC ? 'fail' : 'pass' }],
    marker: { x: darkest.x },
  };
}
