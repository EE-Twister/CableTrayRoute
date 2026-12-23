// @ts-check
/**
 * One pair of bars per load combination, down and sideways, with the capacity of the support as a line across.
 * An SVG string that scales with its container, uses the theme's colors and says the same in its description.
 */
import { escapeText } from './resultViz.mjs';

const WIDTH = 720;
const LEFT = 92;
const RIGHT = 74;
const ROW = 44;
const TOP = 34;
const BAR = 13;

/** @param {number} value */
const show = value => (Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1));

/**
 * @param {ReadonlyArray<{ id: string, formula: string, applicable: boolean, verticalDemand_lbs_ft: number, lateralDemand_lbs_ft: number, governingVertical: boolean, governingLateral: boolean }>} combinations
 * @param {{ vertical?: number | null, lateral?: number | null, governing?: { down: string, side: string } }} [limits]
 */
export function combinationChartSvg(combinations, { vertical = null, lateral = null, governing } = {}) {
  const rows = combinations.filter(row => row.applicable);
  if (!rows.length) return '';
  const limits = [vertical, lateral].filter(value => Number.isFinite(value)).map(Number);
  const top = Math.max(1, ...limits, ...rows.flatMap(row => [Math.abs(row.verticalDemand_lbs_ft), row.lateralDemand_lbs_ft]));
  const scale = (WIDTH - LEFT - RIGHT) / (top * 1.06);
  const height = TOP + rows.length * ROW + 30;
  const x = (/** @type {number} */ value) => LEFT + Math.max(0, value) * scale;
  const bar = (/** @type {number} */ value, /** @type {number} */ y, /** @type {string} */ kind, /** @type {number | null} */ limit, /** @type {boolean} */ governs) => {
    const over = Number.isFinite(limit) && value > Number(limit);
    return `<rect class="combo-bar combo-bar--${kind}${over ? ' combo-bar--over' : ''}${governs ? ' combo-bar--governs' : ''}" x="${LEFT}" y="${y}" width="${Math.max(1, Math.max(0, value) * scale).toFixed(1)}" height="${BAR}" rx="2"></rect>`
      + `<text class="combo-value${governs ? ' combo-value--governs' : ''}" x="${(x(value) + 6).toFixed(1)}" y="${y + BAR - 2}">${show(value)}${over ? ' ✕ over' : ''}${governs ? ' governs' : ''}</text>`;
  };
  const drawn = rows.map((row, index) => {
    const y = TOP + index * ROW;
    const down = governing ? governing.down === row.id : row.governingVertical;
    const side = governing ? governing.side === row.id : row.governingLateral && row.lateralDemand_lbs_ft > 0;
    return `<g><text class="combo-id" x="${LEFT - 8}" y="${y + 17}" text-anchor="end">${escapeText(row.id)}</text>
      ${bar(row.verticalDemand_lbs_ft, y + 2, 'down', vertical, down)}${bar(row.lateralDemand_lbs_ft, y + 2 + BAR + 3, 'side', lateral, side)}</g>`;
  }).join('');
  const line = (/** @type {number | null} */ value, /** @type {string} */ kind, /** @type {string} */ text, /** @type {number} */ textY) => (Number.isFinite(value) ? `<g class="combo-limit combo-limit--${kind}">
      <line x1="${x(Number(value)).toFixed(1)}" x2="${x(Number(value)).toFixed(1)}" y1="${TOP - 4}" y2="${TOP + rows.length * ROW}"></line>
      <text x="${x(Number(value)).toFixed(1)}" y="${textY}" text-anchor="${x(Number(value)) > WIDTH - 180 ? 'end' : 'middle'}">${text} ${show(Number(value))}</text></g>` : '');
  const words = rows.map(row => `${row.id}: ${row.verticalDemand_lbs_ft} down, ${row.lateralDemand_lbs_ft} sideways`).join('. ');
  const base = TOP + rows.length * ROW + 18;
  return `<svg class="combo-chart" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-labelledby="combo-title combo-desc">
    <title id="combo-title">Load of each combination, in pounds per foot of tray</title>
    <desc id="combo-desc">${escapeText(words)}.${Number.isFinite(vertical) ? ` Capacity down ${vertical}.` : ''}${Number.isFinite(lateral) ? ` Capacity sideways ${lateral}.` : ''}</desc>
    <line class="combo-axis" x1="${LEFT}" x2="${LEFT}" y1="${TOP - 4}" y2="${TOP + rows.length * ROW}"></line>
    ${drawn}
    ${line(vertical, 'down', 'Capacity down', 11)}${line(lateral, 'side', 'Capacity sideways', Number.isFinite(vertical) ? 25 : 11)}
    <g class="combo-key"><rect class="combo-bar combo-bar--down" x="${LEFT}" y="${base - 9}" width="14" height="10"></rect><text x="${LEFT + 20}" y="${base}">Down (lb/ft)</text>
      <rect class="combo-bar combo-bar--side" x="${LEFT + 130}" y="${base - 9}" width="14" height="10"></rect><text x="${LEFT + 150}" y="${base}">Sideways (lb/ft)</text></g>
  </svg>`;
}
