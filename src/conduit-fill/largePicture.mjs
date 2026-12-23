/** The conduit at 160 px to the inch on white paper, with the tag and diameter of each cable, for Expand Image. It is copied and printed, so its colors are its own. */
import { escapeHtml } from '../htmlSafety.mjs';
import { packCables } from './drawing.mjs';

const SCALE = 160;
const MARGIN = 10;

/** The largest type that fits a tag in its circle. */
const typeSize = (tag, r) => Math.max(16, Math.min(r * SCALE, (2 * r * SCALE * 0.8) / (Math.max(1, tag.length) * 0.6)));

/** @param {import('../../analysis/conduitFillCheck.mjs').ConduitCheck} check */
export function largePictureSvg(check) {
  const R = check.insideDiameterIn / 2;
  const size = 2 * R * SCALE + MARGIN * 2;
  const center = MARGIN + R * SCALE;
  const cables = packCables(check.cables, R).map(cable => {
    const [cx, cy, r] = [center + cable.x * SCALE, center + cable.y * SCALE, cable.r * SCALE];
    const type = typeSize(cable.tag, cable.r);
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="lightblue" stroke="black" stroke-width="1"/>
      <text x="${cx}" y="${cy}" font-size="${type.toFixed(1)}" text-anchor="middle" dominant-baseline="middle">${escapeHtml(cable.tag)}</text>
      <text x="${cx}" y="${cy + type * 0.9}" font-size="${Math.max(8, type * 0.8).toFixed(1)}" text-anchor="middle" dominant-baseline="hanging">${cable.odIn.toFixed(2)}"</text>`;
  }).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
    <circle cx="${center}" cy="${center}" r="${R * SCALE}" fill="none" stroke="black" stroke-width="2"/>
    <text x="${center}" y="${center - R * SCALE + 20}" font-size="20" text-anchor="middle">ID: ${check.insideDiameterIn.toFixed(2)}"</text>${cables}</svg>`;
}
