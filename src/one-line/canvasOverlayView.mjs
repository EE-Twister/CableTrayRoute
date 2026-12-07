// The overlays one-line render() draws over the finished diagram: protection
// zones, hazardous areas, de-energized shading, power-flow arrows, the
// minimap, the title block, the drag alignment guides and the grid snap
// indicator. Shapes and text come from canvasOverlayModel.mjs; oneline.js
// passes in the state and decides which overlays are on.
import {
  flowArrowSpecs,
  hazAreaOverlaySpecs,
  minimapComponentRects,
  minimapTransform,
  minimapViewportRect,
  protectionZoneOverlaySpecs,
  titleBlockRows
} from './canvasOverlayModel.mjs';

// Regions go before the first connection so they render beneath the cables.
function insertBeneathConnections(svg, element) {
  const firstConn = svg.querySelector('polyline');
  if (firstConn) firstConn.parentNode.insertBefore(element, firstConn);
  else svg.appendChild(element);
}

/**
 * Protection zones: a translucent region per zone, its name, and the
 * assignment dots of the zone being edited.
 *
 * @param {{ doc: Document, svgNS: string, svg: SVGSVGElement, zones: any[], components: any[], boundsFor: (component: any) => { left: number, top: number, right: number, bottom: number }, activeZoneId: string | null }} args
 */
export function renderProtectionZoneOverlays({ doc, svgNS, svg, zones, components, boundsFor, activeZoneId }) {
  svg.querySelectorAll('.protection-zone-overlay, .protection-zone-label').forEach(el => el.remove());
  protectionZoneOverlaySpecs(zones, components, { boundsFor, activeZoneId }).forEach(spec => {
    // Translucent zone rectangle — inserted before first connection so it renders beneath cables
    const rect = doc.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', spec.rect.x);
    rect.setAttribute('y', spec.rect.y);
    rect.setAttribute('width', spec.rect.width);
    rect.setAttribute('height', spec.rect.height);
    rect.setAttribute('fill', spec.color);
    rect.setAttribute('stroke', spec.color);
    rect.setAttribute('stroke-width', '1.5');
    rect.classList.add('protection-zone-overlay');
    insertBeneathConnections(svg, rect);

    // Zone name label above the rectangle
    const label = doc.createElementNS(svgNS, 'text');
    label.setAttribute('x', spec.label.x);
    label.setAttribute('y', spec.label.y);
    label.setAttribute('fill', spec.color);
    label.classList.add('protection-zone-label');
    label.textContent = spec.label.text;
    svg.appendChild(label);

    spec.dots.forEach(({ cx, cy }) => {
      const dot = doc.createElementNS(svgNS, 'circle');
      dot.setAttribute('cx', cx);
      dot.setAttribute('cy', cy);
      dot.setAttribute('r', '5');
      dot.setAttribute('fill', spec.color);
      dot.setAttribute('stroke', '#fff');
      dot.setAttribute('stroke-width', '1');
      dot.classList.add('protection-zone-overlay', 'zone-assign-dot');
      svg.appendChild(dot);
    });
  });
}

/**
 * Hazardous areas: a dashed region per area coloured by zone, its
 * designation, and a badge on each component of a failing area.
 *
 * @param {{ doc: Document, svgNS: string, svg: SVGSVGElement, hazStudy: any, components: any[], boundsFor: (component: any) => { left: number, top: number, right: number, bottom: number } }} args
 */
export function renderHazAreaOverlays({ doc, svgNS, svg, hazStudy, components, boundsFor }) {
  svg.querySelectorAll('.haz-area-overlay, .haz-area-label, .haz-area-badge').forEach(el => el.remove());
  hazAreaOverlaySpecs(hazStudy, components, boundsFor).forEach(spec => {
    const rect = doc.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', spec.rect.x);
    rect.setAttribute('y', spec.rect.y);
    rect.setAttribute('width', spec.rect.width);
    rect.setAttribute('height', spec.rect.height);
    rect.setAttribute('fill', spec.fill);
    rect.setAttribute('stroke', spec.stroke);
    rect.setAttribute('stroke-width', '1.5');
    rect.setAttribute('stroke-dasharray', '5,3');
    rect.classList.add('haz-area-overlay');
    insertBeneathConnections(svg, rect);

    // Designation label
    const label = doc.createElementNS(svgNS, 'text');
    label.setAttribute('x', spec.label.x);
    label.setAttribute('y', spec.label.y);
    label.setAttribute('fill', spec.stroke);
    label.setAttribute('font-size', '10');
    label.classList.add('haz-area-label');
    label.textContent = spec.label.text;
    svg.appendChild(label);

    spec.badges.forEach(({ cx, cy }) => {
      const badge = doc.createElementNS(svgNS, 'circle');
      badge.setAttribute('cx', cx);
      badge.setAttribute('cy', cy);
      badge.setAttribute('r', '5');
      badge.setAttribute('fill', '#dc3232');
      badge.setAttribute('stroke', '#fff');
      badge.setAttribute('stroke-width', '1');
      badge.classList.add('haz-area-badge');
      svg.appendChild(badge);
    });
  });
}

/**
 * Operating state: marks each component outside the energized set as
 * de-energized and, when `shade` is on, covers it with a shading rectangle.
 * `energized` null means the overlay is off.
 *
 * @param {{ doc: Document, svgNS: string, svg: SVGSVGElement, components: any[], energized: Set<string> | null, shade: boolean, escapeHtml: (value: unknown) => string, defaultSize: { width: number, height: number } }} args
 */
export function renderDeEnergizedOverlays({ doc, svgNS, svg, components, energized, shade, escapeHtml, defaultSize }) {
  // Remove previous de-energized overlays
  svg.querySelectorAll('.de-energized-overlay').forEach(el => el.remove());
  if (!energized) return;
  components.forEach(c => {
    const g = svg.querySelector(`g.component[data-id="${escapeHtml(c.id)}"]`);
    if (!g) return;
    if (!energized.has(c.id)) {
      g.classList.add('de-energized');
      if (!shade) return;
      const w = c.width || defaultSize.width;
      const h = c.height || defaultSize.height;
      const overlay = doc.createElementNS(svgNS, 'rect');
      overlay.setAttribute('x', c.x);
      overlay.setAttribute('y', c.y);
      overlay.setAttribute('width', w);
      overlay.setAttribute('height', h);
      overlay.classList.add('de-energized-overlay');
      g.appendChild(overlay);
    } else {
      g.classList.remove('de-energized');
    }
  });
}

/**
 * Power flow: an arrow moving along each connection with a load-flow result
 * while `active`.
 *
 * @param {{ doc: Document, svgNS: string, svg: SVGSVGElement, active: boolean, components: any[], portPosition: (component: any, portIndex: number) => { x: number, y: number } | null | undefined }} args
 */
export function renderFlowArrows({ doc, svgNS, svg, active, components, portPosition }) {
  svg.querySelectorAll('.flow-arrow').forEach(el => el.remove());
  if (!active) return;
  flowArrowSpecs(components, portPosition).forEach(({ pathD, dur }) => {
    // Arrow head
    const arrow = doc.createElementNS(svgNS, 'path');
    arrow.setAttribute('d', 'M-4,-3 L4,0 L-4,3 Z');
    arrow.classList.add('flow-arrow');
    const animPath = doc.createElementNS(svgNS, 'path');
    animPath.setAttribute('d', pathD);
    animPath.setAttribute('fill', 'none');
    animPath.setAttribute('stroke', 'none');
    const motion = doc.createElementNS(svgNS, 'animateMotion');
    motion.setAttribute('dur', `${dur}s`);
    motion.setAttribute('repeatCount', 'indefinite');
    motion.setAttribute('rotate', 'auto');
    const mpathEl = doc.createElementNS(svgNS, 'mpath');
    // Inline path instead of href for compatibility
    motion.setAttribute('path', pathD);
    arrow.appendChild(motion);
    svg.appendChild(arrow);
  });
}

/**
 * The minimap: a grey rectangle per component and the canvas viewport
 * outline. Hidden while `visible` is off.
 *
 * @param {{ doc: Document, svgNS: string, visible: boolean, components: any[], boundsFor: (component: any) => { left: number, top: number, right: number, bottom: number }, defaultSize: { width: number, height: number }, zoom: number, viewport: { minX: number, minY: number } }} args
 */
export function renderMinimap({ doc, svgNS, visible, components, boundsFor, defaultSize, zoom, viewport }) {
  const container = doc.getElementById('minimap-container');
  const minimapSvg = doc.getElementById('minimap-svg');
  if (!container || !minimapSvg) return;
  if (!visible) { container.classList.add('hidden'); return; }
  container.classList.remove('hidden');
  minimapSvg.innerHTML = '';
  const transform = minimapTransform(components, boundsFor);
  if (!transform) return;
  // Draw simplified component rects
  minimapComponentRects(components, transform, defaultSize).forEach(box => {
    const rect = doc.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', box.x);
    rect.setAttribute('y', box.y);
    rect.setAttribute('width', box.width);
    rect.setAttribute('height', box.height);
    rect.setAttribute('fill', '#888');
    rect.setAttribute('rx', '1');
    minimapSvg.appendChild(rect);
  });
  // Draw viewport rectangle
  const editor = doc.querySelector('.oneline-canvas-scroll');
  if (editor) {
    const box = minimapViewportRect(editor, zoom, viewport, transform);
    const vpRect = doc.createElementNS(svgNS, 'rect');
    vpRect.setAttribute('x', box.x);
    vpRect.setAttribute('y', box.y);
    vpRect.setAttribute('width', box.width);
    vpRect.setAttribute('height', box.height);
    vpRect.classList.add('minimap-viewport');
    minimapSvg.appendChild(vpRect);
  }
}

/**
 * The drawing title block in the canvas corner, created on first use.
 *
 * @param {{ doc: Document, show: boolean, fields: Record<string, any>, escapeHtml: (value: unknown) => string }} args
 */
export function renderTitleBlock({ doc, show, fields, escapeHtml }) {
  let overlay = doc.getElementById('title-block-overlay');
  if (!show) {
    if (overlay) overlay.style.display = 'none';
    return;
  }
  if (!overlay) {
    overlay = doc.createElement('div');
    overlay.id = 'title-block-overlay';
    const canvasScroll = doc.querySelector('.oneline-canvas-scroll');
    if (canvasScroll) canvasScroll.appendChild(overlay);
  }
  overlay.style.display = 'block';
  const rows = titleBlockRows(fields);
  overlay.innerHTML = `<table class="title-block-table" aria-label="Drawing title block">
    ${rows.map(([k, v]) => `<tr><td class="tb-key">${escapeHtml(k)}</td><td class="tb-val">${escapeHtml(v)}</td></tr>`).join('')}
  </table>`;
}

/**
 * The alignment guides and distance readout while a component is dragged.
 * They sit outside the render layer, so each call replaces the previous
 * guides, and null removes them.
 *
 * @param {{ doc: Document, svgNS: string, svg: SVGSVGElement, guides: { vertical?: any, horizontal?: any, readout?: any } | null }} args
 */
export function renderAlignmentGuides({ doc, svgNS, svg, guides: dragSnapGuides }) {
  svg.querySelectorAll('.alignment-snap-guides').forEach(el => el.remove());
  if (!dragSnapGuides) return;
  const guides = doc.createElementNS(svgNS, 'g');
  guides.classList.add('alignment-snap-guides');
  guides.style.pointerEvents = 'none';
  if (dragSnapGuides.vertical) {
    const line = doc.createElementNS(svgNS, 'line');
    line.classList.add('alignment-snap-guide', 'alignment-snap-guide-vertical');
    line.setAttribute('x1', dragSnapGuides.vertical.value);
    line.setAttribute('x2', dragSnapGuides.vertical.value);
    line.setAttribute('y1', dragSnapGuides.vertical.min);
    line.setAttribute('y2', dragSnapGuides.vertical.max);
    guides.appendChild(line);
  }
  if (dragSnapGuides.horizontal) {
    const line = doc.createElementNS(svgNS, 'line');
    line.classList.add('alignment-snap-guide', 'alignment-snap-guide-horizontal');
    line.setAttribute('x1', dragSnapGuides.horizontal.min);
    line.setAttribute('x2', dragSnapGuides.horizontal.max);
    line.setAttribute('y1', dragSnapGuides.horizontal.value);
    line.setAttribute('y2', dragSnapGuides.horizontal.value);
    guides.appendChild(line);
  }
  const readout = dragSnapGuides.readout;
  if (readout) {
    const label = doc.createElementNS(svgNS, 'text');
    label.classList.add('alignment-snap-readout');
    label.setAttribute('x', readout.x + 12);
    label.setAttribute('y', readout.y - 12);
    label.textContent = `ΔX ${Math.round(readout.dx)}  ΔY ${Math.round(readout.dy)}`;
    guides.appendChild(label);
  }
  svg.appendChild(guides);
}

/**
 * A brief dot where a placed component snapped to the grid. The dot is kept
 * and faded out 200 ms after each flash.
 *
 * @param {{ doc: Document, svgNS: string }} deps
 * @returns {(x: number, y: number, gridSize: number) => void}
 */
export function createSnapIndicator({ doc, svgNS }) {
  let snapIndicatorTimeout = null;
  return function flashSnapIndicator(x, y, gridSize) {
    const svg = doc.getElementById('diagram');
    let indicator = doc.getElementById('snap-indicator');
    if (!indicator) {
      indicator = doc.createElementNS(svgNS, 'circle');
      indicator.id = 'snap-indicator';
      svg.appendChild(indicator);
    }
    indicator.setAttribute('r', Math.max(2, gridSize / 4));
    indicator.setAttribute('cx', x);
    indicator.setAttribute('cy', y);
    indicator.style.opacity = '1';
    clearTimeout(snapIndicatorTimeout);
    snapIndicatorTimeout = setTimeout(() => {
      indicator.style.opacity = '0';
    }, 200);
  };
}
