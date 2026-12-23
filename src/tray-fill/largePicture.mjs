/**
 * The tray at 160 px to the inch on white paper, with the tag, size, diameter and weight written in each cable, for Expand. It is copied
 * and printed, so its colors are its own.
 */
import { escapeHtml } from '../htmlSafety.mjs';
import { expandedCableLabel } from './expandedCableLabel.mjs';

const SCALE = 160;
const FONT = 'font-family="Arial,sans-serif"';

/** @param {any[]} layouts from layOutTray() @param {{ trayName: string, over: boolean }} options */
export function largeTraySvg(layouts, { trayName, over }) {
  const color = over ? '#ff6666' : '#66ccff';
  let height = trayName ? 24 : 0;
  const places = layouts.map(layout => {
    const place = { header: height, top: height + 24 };
    height += 24 + layout.compDepth * SCALE + 8;
    return place;
  });
  height -= 8;
  const width = Math.max(...layouts.map(layout => layout.compWidth)) * SCALE;
  const disc = (cable, x, y) => {
    const r = cable.OD / 2 * SCALE;
    return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r.toFixed(2)}" fill="${color}" stroke="#0066aa" stroke-width="2"/>${expandedCableLabel(cable, { x, y, r })}`;
  };
  const compartments = layouts.map((layout, index) => {
    const { header, top } = places[index];
    const [wide, high, middle, rule] = [layout.compWidth * SCALE, layout.compDepth * SCALE, layout.compWidth * SCALE / 2, header + 14];
    const boundary = layout.barrierX * SCALE;
    const name = layout.comp.label || `Compartment ${layout.comp.id}`;
    const cables = layout.placed.map(cable => {
      const [x, y] = [cable.x * SCALE, top + (layout.compDepth - cable.y) * SCALE];
      if (!cable.members) return disc(cable, x, y);
      return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(cable.r * SCALE).toFixed(2)}" fill="none" stroke="#0066aa" stroke-width="2" stroke-dasharray="8 4"/>${
        cable.members.map((member, order) => disc(member, x + cable.offsets[order].x * SCALE, y - cable.offsets[order].y * SCALE)).join('')}`;
    }).join('');
    return `<path d="M0 ${rule} H${wide} M0 ${rule - 6} V${rule + 6} M${wide} ${rule - 6} V${rule + 6}" stroke="#000" stroke-width="2"/>
      <text x="${middle.toFixed(2)}" y="${rule - 5}" font-size="14px" text-anchor="middle" ${FONT}>${escapeHtml(name)}</text>
      <text x="${middle.toFixed(2)}" y="${rule + 11}" font-size="14px" text-anchor="middle" ${FONT}>${layout.compWidth.toFixed(1)}" × ${layout.compDepth.toFixed(1)}"</text>
      <rect x="0" y="${top}" width="${wide.toFixed(2)}" height="${high.toFixed(2)}" fill="none" stroke="#333" stroke-width="4"/>
      ${layout.largeCount > 0 && layout.smallCount > 0 ? `<line x1="${boundary.toFixed(2)}" y1="${top}" x2="${boundary.toFixed(2)}" y2="${(top + high).toFixed(2)}" stroke="#aa3300" stroke-width="4" stroke-dasharray="12 6"/>
      <text x="${(boundary + 10).toFixed(2)}" y="${(top + 22).toFixed(2)}" font-size="13px" font-weight="700" fill="#aa3300" ${FONT}>DOTTED LINE - STACKING BOUNDARY</text>` : ''}${cables}`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width.toFixed(0)}" height="${height.toFixed(0)}" style="background:#f9f9f9;border:1px solid #333;">
    ${trayName ? `<text x="${(width / 2).toFixed(2)}" y="16.80" font-size="20px" text-anchor="middle" fill="#000" ${FONT}>${escapeHtml(trayName)}</text>` : ''}${compartments}</svg>`;
}
