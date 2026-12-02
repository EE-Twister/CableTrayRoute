// Draws the arc flash label badges (a white label with a coloured signal
// banner and four result lines) above each component that has an arc flash
// result. The text is in arcFlashBadgeModel.mjs; oneline.js supplies the
// components, results, bounds and provenance and decides when to call it.

import { arcFlashBadgeContent, arcFlashBadgeTitle } from './arcFlashBadgeModel.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const FONT = 'Helvetica, Arial, sans-serif';

export const ARC_FLASH_BADGE = Object.freeze({
  className: 'af-label-badge',
  width: 124,
  bannerHeight: 18,
  bodyHeight: 52,
  gap: 4
});

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {Record<string, string | number>} attributes
 * @param {string} [text]
 */
function svgElement(doc, tag, attributes, text) {
  const el = doc.createElementNS(SVG_NS, tag);
  Object.entries(attributes).forEach(([name, value]) => el.setAttribute(name, String(value)));
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * @param {Document} doc
 * @param {number} y
 * @param {string} text
 * @param {number} fontSize
 */
function bodyLine(doc, y, text, fontSize) {
  return svgElement(doc, 'text', { x: 4, y, 'font-size': fontSize, fill: '#000', 'font-family': FONT }, text);
}

/**
 * @param {Document} doc
 * @param {{ left: number, right: number, top: number }} bounds
 * @param {ReturnType<typeof arcFlashBadgeContent>} content
 * @param {string} title
 */
function badge(doc, bounds, content, title) {
  const { width, bannerHeight, bodyHeight, gap } = ARC_FLASH_BADGE;
  const height = bannerHeight + bodyHeight;
  const cx = (bounds.left + bounds.right) / 2;
  const g = svgElement(doc, 'g', {
    class: ARC_FLASH_BADGE.className,
    transform: `translate(${cx - width / 2},${bounds.top - height - gap})`,
    'pointer-events': 'none'
  });
  g.append(
    svgElement(doc, 'rect', { x: 0, y: 0, width, height, fill: '#fff', stroke: '#000', 'stroke-width': 1 }),
    svgElement(doc, 'rect', { x: 0, y: 0, width, height: bannerHeight, fill: content.bannerColor }),
    svgElement(doc, 'text', {
      x: width / 2, y: bannerHeight - 4, 'text-anchor': 'middle', 'font-size': 11,
      'font-weight': 'bold', fill: '#fff', 'font-family': FONT
    }, content.signalWord),
    bodyLine(doc, bannerHeight + 11, content.ppeText, 9),
    bodyLine(doc, bannerHeight + 23, content.ieText, 9),
    bodyLine(doc, bannerHeight + 34, content.boundaryText, 9),
    bodyLine(doc, bannerHeight + 45, content.timingText, 8),
    svgElement(doc, 'title', {}, title)
  );
  return g;
}

/**
 * Replace the badges in svg with one per component that has a finite
 * incident energy in results.
 *
 * @param {{
 *   doc: Document,
 *   svg: Element,
 *   components: readonly { id: string }[],
 *   results: Record<string, any>,
 *   boundsFor: (component: any) => { left: number, right: number, top: number },
 *   isPlausible: (result: any) => boolean,
 *   provenance: { status: string, approval: string, scenario: string }
 * }} args
 */
export function renderArcFlashBadges({ doc, svg, components, results, boundsFor, isPlausible, provenance }) {
  const title = arcFlashBadgeTitle(provenance);
  svg.querySelectorAll(`.${ARC_FLASH_BADGE.className}`).forEach(el => el.remove());
  components.forEach(component => {
    const result = results[component.id];
    if (!result || !Number.isFinite(result.incidentEnergy)) return;
    svg.appendChild(badge(doc, boundsFor(component), arcFlashBadgeContent(result, isPlausible(result)), title));
  });
}
