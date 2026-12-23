// @ts-check
import { escapeHtml } from '../htmlSafety.mjs';

/**
 * The lines written inside a cable in Tray Fill's Expand view: tag, type, size,
 * diameter and weight, centered on the cable, as SVG markup. The tag and type
 * come from the schedule or an imported file, so they are escaped.
 * @param {{ tag?: unknown, cableType?: unknown, count?: unknown, size?: unknown, OD: number, weight?: number | null }} cable
 * @param {{ x: number, y: number, r: number }} circle center and radius, in pixels
 * @returns {string}
 */
export function expandedCableLabel(cable, { x, y, r }) {
  const fontSize = Math.min(r * 0.15, 20);
  const lineHeight = fontSize * 1.1;
  const lines = [
    `${cable.tag}`,
    `${cable.cableType}`,
    [cable.count ? `${cable.count}C` : '', cable.size || ''].join(' ').trim() || 'No size',
    `OD:${cable.OD.toFixed(2)}″`,
    ...(Number(cable.weight) > 0 ? [`${Number(cable.weight).toFixed(2)}lb/ft`] : [])
  ];
  const top = y - (lines.length * lineHeight) / 2 + lineHeight / 2;
  return lines.map((line, index) => (
    `<text x="${x.toFixed(2)}" y="${(top + index * lineHeight).toFixed(2)}" font-size="${fontSize}px" text-anchor="middle" fill="#000" font-family="Arial,sans-serif" pointer-events="none">${escapeHtml(line)}</text>`
  )).join('');
}
