// @ts-check
// The overlays one-line render() draws over the finished diagram, as data:
// protection-zone regions, hazardous-area regions, power-flow arrows, the
// minimap and the title block. canvasOverlayView.mjs draws them; oneline.js
// decides which ones are switched on.
import { computeProtectionZoneBounds } from './protectionZones.mjs';

/**
 * @typedef {{ left: number, top: number, right: number, bottom: number }} Bounds
 * @typedef {(component: any) => Bounds} BoundsFor
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ cx: number, cy: number }} Dot
 */

/**
 * Each visible protection zone that has components: its region, its name
 * above the region and, while components are being assigned to it, a dot on
 * each of its components.
 *
 * @param {any[]} zones
 * @param {any[]} components
 * @param {{ boundsFor: BoundsFor, activeZoneId: string | null }} options
 * @returns {{ color: string, rect: Rect, label: { x: number, y: number, text: string }, dots: Dot[] }[]}
 */
export function protectionZoneOverlaySpecs(zones, components, { boundsFor, activeZoneId }) {
  /** @type {{ color: string, rect: Rect, label: { x: number, y: number, text: string }, dots: Dot[] }[]} */
  const specs = [];
  zones.forEach(zone => {
    if (!zone.visible || !zone.componentIds?.length) return;
    const bounds = computeProtectionZoneBounds(zone, components, { boundsFor });
    if (!bounds) return;
    const { x: rx, y: ry, width: rw, height: rh } = bounds;
    /** @type {Dot[]} */
    const dots = [];
    // In assignment mode: a small coloured dot on each assigned component
    if (activeZoneId === zone.id) {
      zone.componentIds.forEach(id => {
        const comp = components.find(c => c.id === id);
        if (!comp) return;
        const b = boundsFor(comp);
        dots.push({ cx: b.right - 4, cy: b.top + 4 });
      });
    }
    specs.push({
      color: zone.color,
      rect: { x: rx, y: ry, width: rw, height: rh },
      label: { x: rx + rw / 2, y: ry - 4, text: zone.name },
      dots
    });
  });
  return specs;
}

/**
 * Region fill by hazardous-area zone: IEC severity (Zone 0 red, Zone 1
 * orange, Zone 2 yellow), the dust zones, and the NEC equivalents.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const HAZ_AREA_ZONE_COLORS = Object.freeze({
  '0': 'rgba(220,50,50,0.18)', '1': 'rgba(230,140,40,0.18)', '2': 'rgba(220,200,50,0.18)',
  '20': 'rgba(220,50,50,0.18)', '21': 'rgba(230,140,40,0.18)', '22': 'rgba(220,200,50,0.18)',
  // NEC equivalents
  'I-1': 'rgba(220,50,50,0.18)', 'I-2': 'rgba(220,200,50,0.18)',
  'II-1': 'rgba(220,50,50,0.18)', 'II-2': 'rgba(220,200,50,0.18)',
});

/** @type {Readonly<Record<string, string>>} */
export const HAZ_AREA_ZONE_STROKES = Object.freeze({
  '0': '#dc3232', '1': '#e68c28', '2': '#dcc832',
  '20': '#dc3232', '21': '#e68c28', '22': '#dcc832',
  'I-1': '#dc3232', 'I-2': '#dcc832',
  'II-1': '#dc3232', 'II-2': '#dcc832',
});

/** A failing area's region, and the fallback for a zone with no colour. */
export const HAZ_AREA_FAIL_FILL = 'rgba(220,50,50,0.28)';
export const HAZ_AREA_FAIL_STROKE = '#dc3232';
export const HAZ_AREA_DEFAULT_FILL = 'rgba(100,100,220,0.13)';
export const HAZ_AREA_DEFAULT_STROKE = '#6464dc';
/** Space between an area's components and its outline, in diagram units. */
export const HAZ_AREA_PAD = 14;

/**
 * Each hazardous area with components on the sheet: a region around them
 * coloured by zone (red when equipment in the area fails its Ex check), the
 * area's designation above it, and a badge on each component of a failing
 * area. Components name their area in `hazAreaId`.
 *
 * @param {{ areas?: any[], equipment?: any[] } | null | undefined} hazStudy  the hazAreaClassification study result
 * @param {readonly any[]} components
 * @param {BoundsFor} boundsFor
 * @returns {{ fill: string, stroke: string, rect: Rect, label: { x: number, y: number, text: string }, badges: Dot[] }[]}
 */
export function hazAreaOverlaySpecs(hazStudy, components, boundsFor) {
  /** @type {{ fill: string, stroke: string, rect: Rect, label: { x: number, y: number, text: string }, badges: Dot[] }[]} */
  const specs = [];
  if (!hazStudy || !hazStudy.areas) return specs;

  const areaFailIds = new Set((hazStudy.equipment || [])
    .filter(r => r.pass === false)
    .map(r => r.areaId));

  hazStudy.areas.forEach(area => {
    const areaKey = area.iecZone || area.dustZone ||
                    (area.necClass && area.necDivision ? `${area.necClass}-${area.necDivision}` : null);
    const fill   = (areaFailIds.has(area.id) ? HAZ_AREA_FAIL_FILL : HAZ_AREA_ZONE_COLORS[areaKey]) || HAZ_AREA_DEFAULT_FILL;
    const stroke = (areaFailIds.has(area.id) ? HAZ_AREA_FAIL_STROKE : HAZ_AREA_ZONE_STROKES[areaKey]) || HAZ_AREA_DEFAULT_STROKE;

    // Find all components in this area
    const areaComponents = components.filter(c => c.hazAreaId === area.id);
    if (areaComponents.length === 0) return;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    areaComponents.forEach(comp => {
      const b = boundsFor(comp);
      minX = Math.min(minX, b.left);
      minY = Math.min(minY, b.top);
      maxX = Math.max(maxX, b.right);
      maxY = Math.max(maxY, b.bottom);
    });
    if (!Number.isFinite(minX)) return;

    const pad = HAZ_AREA_PAD;
    specs.push({
      fill,
      stroke,
      rect: { x: minX - pad, y: minY - pad, width: maxX - minX + pad * 2, height: maxY - minY + pad * 2 },
      label: { x: minX - pad + 4, y: minY - pad - 4, text: `${area.label || area.id} (${area.designation || ''})` },
      // Fail badge on failing components
      badges: areaFailIds.has(area.id)
        ? areaComponents.map(comp => {
          const b = boundsFor(comp);
          return { cx: b.right - 4, cy: b.top + 4 };
        })
        : []
    });
  });
  return specs;
}

/**
 * A moving arrow for each connection with a load-flow result: along the
 * connection from source to target, or back when the power flows the other
 * way (negative kW). Heavier flow moves faster, from 3 down to 0.5 seconds a
 * pass. Connections shorter than 10 units get none.
 *
 * @param {readonly any[]} components
 * @param {(component: any, portIndex: number) => { x: number, y: number } | null | undefined} portPosition
 * @returns {{ pathD: string, dur: number }[]}
 */
export function flowArrowSpecs(components, portPosition) {
  /** @type {{ pathD: string, dur: number }[]} */
  const specs = [];
  components.forEach(comp => {
    (comp.connections || []).forEach(conn => {
      const kw = conn.loading_kW;
      if (kw === undefined || kw === null) return;
      const target = components.find(c => c.id === conn.target);
      if (!target) return;
      const fromPos = portPosition(comp, conn.sourcePort ?? 0);
      const toPos = portPosition(target, conn.targetPort ?? 0);
      if (!fromPos || !toPos) return;
      const dx = toPos.x - fromPos.x;
      const dy = toPos.y - fromPos.y;
      const len = Math.hypot(dx, dy);
      if (len < 10) return;
      // Determine direction; negative kW means reverse flow
      const forward = Number(kw) >= 0;
      const sx = forward ? fromPos.x : toPos.x;
      const sy = forward ? fromPos.y : toPos.y;
      const ex = forward ? toPos.x : fromPos.x;
      const ey = forward ? toPos.y : fromPos.y;
      const pathD = `M${sx},${sy} L${ex},${ey}`;
      const absMag = Math.min(Math.max(Math.abs(Number(kw)) || 50, 1), 5000);
      const dur = Number(Math.max(0.5, Math.min(3, 200 / absMag)).toFixed(2));
      specs.push({ pathD, dur });
    });
  });
  return specs;
}

/** The minimap's size in pixels, and the margin kept around the drawing in diagram units. */
export const MINIMAP_SIZE = Object.freeze({ width: 180, height: 120, pad: 20 });

/**
 * How the drawing maps into the minimap: the components' extent plus the
 * margin, scaled to fit and centred. Null when there is nothing to draw.
 *
 * @param {readonly any[]} components
 * @param {BoundsFor} boundsFor
 * @returns {{ scale: number, toMx: (x: number) => number, toMy: (y: number) => number } | null}
 */
export function minimapTransform(components, boundsFor) {
  if (!components.length) return null;
  // Compute diagram bounds
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  components.forEach(c => {
    const b = boundsFor(c);
    minX = Math.min(minX, b.left); minY = Math.min(minY, b.top);
    maxX = Math.max(maxX, b.right); maxY = Math.max(maxY, b.bottom);
  });
  if (!Number.isFinite(minX)) return null;
  const pad = MINIMAP_SIZE.pad;
  minX -= pad; minY -= pad; maxX += pad; maxY += pad;
  const dw = maxX - minX || 1;
  const dh = maxY - minY || 1;
  const mw = MINIMAP_SIZE.width, mh = MINIMAP_SIZE.height;
  const scale = Math.min(mw / dw, mh / dh);
  const ox = (mw - dw * scale) / 2;
  const oy = (mh - dh * scale) / 2;
  return {
    scale,
    toMx: x => (x - minX) * scale + ox,
    toMy: y => (y - minY) * scale + oy
  };
}

/**
 * A simplified rectangle per component (groups are skipped), at least 2 px
 * each way so small symbols still show.
 *
 * @param {readonly any[]} components
 * @param {{ scale: number, toMx: (x: number) => number, toMy: (y: number) => number }} transform
 * @param {{ width: number, height: number }} defaultSize  size of a component that has none
 * @returns {Rect[]}
 */
export function minimapComponentRects(components, transform, defaultSize) {
  /** @type {Rect[]} */
  const rects = [];
  components.forEach(c => {
    if (c.type === 'group') return;
    const w = c.width || defaultSize.width;
    const h = c.height || defaultSize.height;
    rects.push({
      x: transform.toMx(c.x),
      y: transform.toMy(c.y),
      width: Math.max(2, w * transform.scale),
      height: Math.max(2, h * transform.scale)
    });
  });
  return rects;
}

/**
 * The part of the drawing the canvas shows, as a rectangle on the minimap.
 *
 * @param {{ scrollLeft: number, scrollTop: number, clientWidth: number, clientHeight: number }} scroller  the canvas scroll container
 * @param {number} zoom
 * @param {{ minX: number, minY: number }} viewport  the diagram viewport origin
 * @param {{ scale: number, toMx: (x: number) => number, toMy: (y: number) => number }} transform
 * @returns {Rect}
 */
export function minimapViewportRect(scroller, zoom, viewport, transform) {
  const vpLeft = scroller.scrollLeft / zoom + viewport.minX;
  const vpTop = scroller.scrollTop / zoom + viewport.minY;
  const vpW = scroller.clientWidth / zoom;
  const vpH = scroller.clientHeight / zoom;
  return {
    x: Math.max(0, transform.toMx(vpLeft)),
    y: Math.max(0, transform.toMy(vpTop)),
    width: Math.min(MINIMAP_SIZE.width, vpW * transform.scale),
    height: Math.min(MINIMAP_SIZE.height, vpH * transform.scale)
  };
}

/**
 * The rows of the drawing title block, in order; a field not filled in shows
 * as empty.
 *
 * @param {Record<string, any>} fields
 * @returns {[string, string][]}
 */
export function titleBlockRows(fields) {
  const f = fields;
  return [
    ['Project', f.projectName || ''],
    ['Drawing No.', f.drawingNumber || ''],
    ['Revision', f.revision || ''],
    ['Date', f.revDate || ''],
    ['Drawn By', f.drawnBy || ''],
    ['Checked By', f.checkedBy || ''],
    ['Company', f.company || ''],
    ['PE Stamp', f.peStamp || ''],
  ];
}
