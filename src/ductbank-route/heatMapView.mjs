// Solved temperatures painted over the ductbank cross-section: colours on one canvas, the scale, hottest point
// and conduit temperatures on another above it.
import { DRAWING_SCALE, conduitInnerRadius } from './crossSectionModel.mjs';
import { finiteNumber } from './thermalPrimitives.js';
import { drawingTemperature } from './unitDisplay.mjs';

/** The colours from cold to hot. */
export const HEAT_COLORS = [
  [68, 1, 84], [71, 44, 122], [59, 81, 139], [44, 113, 142], [33, 144, 141],
  [39, 173, 129], [92, 200, 99], [170, 220, 50], [253, 231, 37]
];

const HEAT_ALPHA = 160;

/**
 * Red, green and blue for a fraction from cold (0) to hot (1).
 * @param {number} fraction
 */
export function heatColor(fraction) {
  const position = Math.min(Math.max(fraction, 0), 1) * (HEAT_COLORS.length - 1);
  const index = Math.floor(position);
  const low = HEAT_COLORS[index];
  const high = HEAT_COLORS[Math.min(index + 1, HEAT_COLORS.length - 1)];
  return low.map((channel, i) => Math.round(channel + (high[i] - channel) * (position - index)));
}

/** @param {number} celsius */
function fahrenheit(celsius) {
  return celsius * 9 / 5 + 32;
}

/**
 * The coldest and hottest cells of the part of the grid that is below grade.
 * @param {number[][]} grid °C, spread evenly over the drawing
 * @param {{ ambient: number, width: number, height: number, startY: number }} options
 */
export function heatRange(grid, { ambient, width, height, startY }) {
  const cellX = width / grid[0].length;
  const cellY = height / grid.length;
  let minT = Infinity;
  let maxT = -Infinity;
  let maxX = 0;
  let maxY = 0;
  grid.forEach((row, j) => {
    const centerY = (j + 0.5) * cellY;
    if (centerY < startY) return;
    for (let i = 0; i < grid[0].length; i += 1) {
      const t = finiteNumber(row?.[i], ambient);
      if (t > maxT) {
        maxT = t;
        maxX = i * cellX + cellX / 2;
        maxY = centerY;
      }
      if (t < minT) minT = t;
    }
  });
  if (Number.isFinite(maxT) && Number.isFinite(minT)) return { minT, maxT, maxX, maxY };
  const t = finiteNumber(ambient, 20);
  return { minT: t, maxT: t, maxX: width / 2, maxY: Math.max(startY, height / 2) };
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {HTMLCanvasElement} overlay
 * @param {{ grid: number[][], ambient: number, width: number, height: number, startY: number }} options
 *   `startY` is the grade line, above which nothing is painted
 * @returns the painted pixels and the coldest and hottest temperatures, or null when there is no grid
 */
export function paintHeatMap(canvas, overlay, { grid, ambient, width, height, startY }) {
  const rows = Array.isArray(grid) ? grid.length : 0;
  const cols = rows ? (grid[0]?.length || 0) : 0;
  if (!rows || !cols) return null;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  const range = heatRange(grid, { ambient, width, height, startY });
  const { minT, maxT } = range;
  const cellX = width / cols;
  const cellY = height / rows;
  for (let j = 0; j < rows; j += 1) {
    const yStart = Math.max(Math.floor(j * cellY), Math.ceil(startY));
    const yEnd = Math.min(height, Math.ceil((j + 1) * cellY));
    for (let i = 0; i < cols; i += 1) {
      const [r, g, b] = heatColor((finiteNumber(grid[j]?.[i], ambient) - minT) / (maxT - minT || 1));
      const xEnd = Math.min(width, Math.ceil((i + 1) * cellX));
      for (let y = yStart; y < yEnd; y += 1) {
        for (let x = Math.floor(i * cellX); x < xEnd; x += 1) {
          const offset = (y * width + x) * 4;
          image.data[offset] = r;
          image.data[offset + 1] = g;
          image.data[offset + 2] = b;
          image.data[offset + 3] = HEAT_ALPHA;
        }
      }
    }
  }
  ctx.clearRect(0, 0, width, height);
  ctx.putImageData(image, 0, 0);
  paintScaleAndHottestPoint(overlay.getContext('2d'), range, width, height);
  return { image, minT, maxT };
}

function paintScaleAndHottestPoint(ctx, { minT, maxT, maxX, maxY }, width, height) {
  const barHeight = 80;
  const barWidth = 12;
  const barX = width - barWidth - 10;
  const barY = 10;
  ctx.clearRect(0, 0, width, height);
  for (let y = 0; y < barHeight; y += 1) {
    ctx.fillStyle = `rgb(${heatColor(1 - y / (barHeight - 1)).join(',')})`;
    ctx.fillRect(barX, barY + y, barWidth, 1);
  }
  ctx.fillStyle = 'black';
  ctx.font = '10px sans-serif';
  ctx.fillText(drawingTemperature(fahrenheit(maxT), 0), barX - 4, barY + 8);
  ctx.fillText(drawingTemperature(fahrenheit(minT), 0), barX - 4, barY + barHeight - 2);
  paintDot(ctx, maxX, maxY, 5, 'yellow', 'red');
  paintLabel(ctx, drawingTemperature(fahrenheit(maxT)), maxX + 8, maxY - 8);
}

/**
 * A conduit's temperature at its centre, with a warning sign when it is over its rating.
 * @param {HTMLCanvasElement} overlay
 * @param {import('./crossSectionModel.mjs').DrawnConduit} conduit
 * @param {{ context: { originX: number, ductTopY: number }, temp: number, over: boolean }} options
 */
export function markConduitTemperature(overlay, conduit, { context, temp, over }) {
  const ctx = overlay.getContext('2d');
  const radius = conduitInnerRadius(conduit);
  const x = (conduit.x + radius) * DRAWING_SCALE + context.originX;
  const y = (conduit.y + radius) * DRAWING_SCALE + context.ductTopY;
  paintDot(ctx, x, y, 4, over ? 'red' : 'yellow', 'black');
  paintLabel(ctx, `${drawingTemperature(fahrenheit(temp))}${over ? ' ⚠' : ''}`, x + 6, y + 4);
}

function paintDot(ctx, x, y, radius, fill, stroke) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function paintLabel(ctx, text, x, y) {
  ctx.font = '12px sans-serif';
  ctx.fillStyle = 'black';
  ctx.fillText(text, x, y);
}
