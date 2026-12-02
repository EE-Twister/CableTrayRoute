// SVG pieces render() adds around the components and connections: the
// background image underlay, the junction dots and the selection marquee.
// The shapes come from canvasRenderModel.mjs.

import { JUNCTION_DOT, backgroundUnderlaySpec, marqueeSpec } from './canvasRenderModel.mjs';

export const BACKGROUND_UNDERLAY_ID = 'bg-underlay';

/**
 * Replace the sheet's background image underlay. It goes just after the grid
 * background, or first in the drawing when there is none; applyDiagramZoom
 * positions it afterwards.
 *
 * @param {{ doc: Document, svgNS: string, svg: SVGSVGElement, image: Record<string, any> | null | undefined }} args
 */
export function renderBackgroundUnderlay({ doc, svgNS, svg, image }) {
  svg.querySelector(`#${BACKGROUND_UNDERLAY_ID}`)?.remove();
  const spec = backgroundUnderlaySpec(image);
  if (!spec) return null;
  const imgEl = doc.createElementNS(svgNS, 'image');
  imgEl.setAttribute('id', BACKGROUND_UNDERLAY_ID);
  imgEl.setAttribute('href', spec.href);
  imgEl.setAttribute('opacity', spec.opacity);
  imgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const gridBgEl = svg.querySelector('#grid-bg');
  if (gridBgEl) gridBgEl.after(imgEl);
  else svg.insertBefore(imgEl, svg.firstChild);
  return imgEl;
}

/**
 * Draw a dot where connections meet.
 *
 * @param {{ doc: Document, svgNS: string, surface: Element, points: { x: number, y: number, color?: string }[] }} args
 */
export function appendJunctionDots({ doc, svgNS, surface, points }) {
  points.forEach(point => {
    const dot = doc.createElementNS(svgNS, 'circle');
    dot.setAttribute('cx', String(point.x));
    dot.setAttribute('cy', String(point.y));
    dot.setAttribute('r', String(JUNCTION_DOT.radius));
    dot.setAttribute('fill', point.color || JUNCTION_DOT.color);
    dot.setAttribute('stroke', JUNCTION_DOT.stroke);
    dot.setAttribute('stroke-width', String(JUNCTION_DOT.strokeWidth));
    dot.classList.add('connection-junction');
    /** @type {SVGElement} */ (dot).style.pointerEvents = 'none';
    surface.appendChild(dot);
  });
}

/**
 * Draw the selection marquee while it is being dragged.
 *
 * @param {{ doc: Document, svgNS: string, surface: Element, marquee: Record<string, any> | null | undefined }} args
 */
export function appendSelectionMarquee({ doc, svgNS, surface, marquee }) {
  const spec = marqueeSpec(/** @type {any} */ (marquee));
  if (!spec) return null;
  const rect = doc.createElementNS(svgNS, 'rect');
  rect.setAttribute('x', String(spec.x));
  rect.setAttribute('y', String(spec.y));
  rect.setAttribute('width', String(spec.width));
  rect.setAttribute('height', String(spec.height));
  rect.setAttribute('fill', spec.fill);
  rect.setAttribute('stroke', spec.stroke);
  rect.setAttribute('stroke-width', '1');
  if (spec.dash) rect.setAttribute('stroke-dasharray', spec.dash);
  rect.classList.add('selection-marquee');
  /** @type {SVGElement} */ (rect).style.pointerEvents = 'none';
  surface.appendChild(rect);
  return rect;
}
