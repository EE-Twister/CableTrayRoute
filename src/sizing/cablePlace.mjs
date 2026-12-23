/**
 * Cables where they lie, cut through: in soil, in a buried conduit, in a tray or in free air. Used by the sketches of
 * the cable rating pages. Sizes are for reading, not to scale, except where a page works out its own scale.
 */
import { conductorRow, dimension, ground, groundLine, part, trefoil, traySection } from '../components/sketchParts.mjs';
import { circle, label, line, textWidth } from '../components/svgKit.mjs';

const SHOWN = 5;
export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** A group of cables around (cx, cy), at most five of them, and how many more there are. @param {{ cx: number, cy: number, room: number, count: number, arrangement?: string, cores?: number, conduit?: boolean, field?: string }} options */
export function cableGroup({ cx, cy, room, count, arrangement = 'flat', cores = 3, conduit = false, field = 'count' }) {
  const shown = clamp(Math.round(count), 1, SHOWN);
  const more = Math.round(count) - shown;
  if (arrangement === 'trefoil' && shown >= 3) {
    const r = clamp(room / 8, 7, 12);
    return part(field, conduit ? circle(cx, cy, r * 2.7, 'sk-body') : null, trefoil({ cx, cy, r }),
      count > 3 ? label(cx, cy + r * 2.7 + 16, `${Math.round(count)} cables`, { anchor: 'middle', halo: true }) : null);
  }
  const words = more > 0 ? 54 : 0;
  const gapShare = arrangement === 'flat' ? 1 : 0;
  const r = clamp((room - words) / (shown * 2 + (shown - 1) * 2 * gapShare + (conduit ? 1 : 0)), 5, 13);
  const pitch = 2 * r * (1 + gapShare);
  const half = ((shown - 1) * pitch) / 2 + r;
  return part(field,
    conduit ? Array.from({ length: shown }, (_, index) => circle(cx + (index - (shown - 1) / 2) * pitch, cy, r + (gapShare ? Math.min(5, r * 0.4) : 0), 'sk-body')) : null,
    conductorRow({ cx, cy, r: conduit ? r * 0.72 : r, count: shown, gap: pitch - 2 * (conduit ? r * 0.72 : r), conductors: cores }),
    // A count too long to stand beside the cables stands below them.
    more > 0 ? (textWidth(`+ ${more}`) > words - 8 ? label(cx, cy + r + 16, `${Math.round(count)} cables`, { anchor: 'middle', halo: true }) : label(cx + half + 8, cy + 5, `+ ${more}`, { halo: true })) : null);
}

/** Soil from (x, y) down, with cables in it and their depth. @param {any} options */
export function buried({ x, y, width, height, depthText, depthField, cablesY, group, soil, warmth }) {
  return [
    ground({ x, y, width, height }),
    groundLine({ x1: x, x2: x + width, y }),
    dimension({ field: depthField, x1: x + 26, y1: y, x2: x + 26, y2: cablesY, offset: -12, text: depthText, side: 'right' }),
    group,
    soil && part(soil.field, label(x + width - 6, y + height - 8, soil.text, { anchor: 'end', halo: true })),
    warmth && part(warmth.field, label(x + width - 6, y + 24, warmth.text, { anchor: 'end', halo: true })),
  ];
}

/** A tray with cables, or cables on a cleat in free air. @param {any} options */
export function inAir({ x, y, width, tray, group, warmth }) {
  return [
    tray ? traySection({ x: x + 18, y: y + 38, width: width - 36, depth: 46 }) : line(x + 18, y + 84, x + width - 18, y + 84, 'sk-rail'),
    group,
    warmth && part(warmth.field, label(x + width - 6, y + 16, warmth.text, { anchor: 'end' })),
  ];
}
