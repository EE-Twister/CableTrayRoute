// @ts-check
// Where everything goes in the ductbank cross-section drawing: the earth context above the bank, the size of
// the drawing, each cable's place in its conduit and the markers of the cable key. No DOM:
// crossSectionView.mjs draws it and heatMapView.mjs paints the temperatures over it.
import { CONDUIT_SPECS, finiteNumber } from './thermalPrimitives.js';

/**
 * @typedef {{ conduit_id: string, conduit_type: string, trade_size: string, x: number, y: number }} DrawnConduit
 * @typedef {{ tag: string, diameter: any }} DrawnCable
 * @typedef {{ cables: DrawnCable[], fillPct: number }} ConduitFill
 * @typedef {{ tag?: string, shape?: string, width?: any, height?: any, temperature?: any, x?: any, y?: any }} HeatSource
 * @typedef {{ marker: number, tag: string, diameter: number, conduitId: string }} CableKeyEntry
 */

/** Pixels around the bank, and per inch. */
export const DRAWING_MARGIN = 20;
export const DRAWING_SCALE = 40;

const SKY_HEIGHT = 64;
const MAX_COVER_PIXELS = 220;
const SIDE_CONTEXT_PIXELS = 44;
const BOTTOM_CONTEXT_PIXELS = 44;

/**
 * The sky and soil around the bank. Deep cover is drawn shorter than scale.
 * @param {{ depth: any, showContext: boolean }} options depth to the top of the bank, inches
 */
export function crossSectionContext({ depth, showContext }) {
  const depthIn = Math.max(0, finiteNumber(depth, 0));
  const skyHeight = showContext ? SKY_HEIGHT : 0;
  const actualCoverPx = showContext ? depthIn * DRAWING_SCALE : 0;
  const visualCoverPx = Math.min(actualCoverPx, MAX_COVER_PIXELS);
  const sideSoilPx = showContext ? SIDE_CONTEXT_PIXELS : 0;
  return {
    depthIn,
    showContext,
    skyHeight,
    gradeY: skyHeight,
    coverCompressed: actualCoverPx > visualCoverPx,
    sideSoilPx,
    bottomSoilPx: showContext ? BOTTOM_CONTEXT_PIXELS : 0,
    originX: DRAWING_MARGIN + sideSoilPx,
    ductTopY: showContext ? skyHeight + visualCoverPx : DRAWING_MARGIN
  };
}

/** @param {{ conduit_type: string, trade_size: string }} conduit */
export function conduitInnerRadius(conduit) {
  return Math.sqrt(CONDUIT_SPECS[conduit.conduit_type][conduit.trade_size] / Math.PI);
}

/**
 * A heat source's outline in inches. A circle's width and height are both its diameter.
 * @param {HeatSource} source
 */
export function heatSourceBox(source) {
  const width = Number.parseFloat(source.width) || 0;
  const height = Number.parseFloat(source.height) || 0;
  const round = (source.shape || '').toLowerCase() === 'circle';
  const diameter = Math.max(width, height);
  return {
    round,
    x: Number.parseFloat(source.x) || 0,
    y: Number.parseFloat(source.y) || 0,
    width: round ? diameter : width,
    height: round ? diameter : height
  };
}

/**
 * The size of the bank in inches and of the drawing in pixels.
 * @param {object} options
 * @param {DrawnConduit[]} options.conduits
 * @param {HeatSource[]} options.heatSources
 * @param {{ bottom: number, right: number }} options.pads inches; positions already include top and left
 * @param {ReturnType<typeof crossSectionContext>} options.context
 * @param {boolean} options.showFill whether the fill legend needs room
 */
export function crossSectionLayout({ conduits, heatSources, pads, context, showFill }) {
  const { showContext, sideSoilPx, bottomSoilPx, originX, ductTopY: originY } = context;
  let ductWidth = 0;
  let ductHeight = 0;
  conduits.forEach(conduit => {
    const diameter = 2 * conduitInnerRadius(conduit);
    ductWidth = Math.max(ductWidth, conduit.x + diameter);
    ductHeight = Math.max(ductHeight, conduit.y + diameter);
  });
  ductHeight += pads.bottom;
  ductWidth += pads.right;

  let right = ductWidth;
  let bottom = ductHeight;
  heatSources.forEach(source => {
    const box = heatSourceBox(source);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  });
  const bottomContextPx = showContext ? bottomSoilPx : DRAWING_MARGIN;
  return {
    ductWidth,
    ductHeight,
    originX,
    originY,
    width: Math.round(Math.max(right * DRAWING_SCALE + originX + sideSoilPx + DRAWING_MARGIN + 80, 360)),
    height: Math.round(bottom * DRAWING_SCALE + originY + bottomContextPx + (showFill ? 60 : 20)),
    fillLegendY: bottom * DRAWING_SCALE + originY + 20
  };
}

/**
 * The cable key: every cable in a conduit, numbered in conduit order.
 * @param {DrawnConduit[]} conduits
 * @param {Record<string, ConduitFill>} fillMap
 */
export function cableKeyEntries(conduits, fillMap) {
  /** @type {Map<string, CableKeyEntry>} */
  const entries = new Map();
  conduits.forEach(conduit => {
    (fillMap[conduit.conduit_id]?.cables || []).forEach(cable => {
      if (!cable?.tag || entries.has(cable.tag)) return;
      entries.set(cable.tag, {
        marker: entries.size + 1,
        tag: cable.tag,
        diameter: Number(cable.diameter) || 0,
        conduitId: conduit.conduit_id
      });
    });
  });
  return [...entries.values()];
}

/**
 * How full a conduit is against its limit for that many cables: 53%, 31%, then 40%.
 * @param {ConduitFill | undefined} fill
 */
export function fillColor(fill) {
  if (!fill) return 'green';
  const count = fill.cables.length;
  const limit = count === 1 ? 53 : count === 2 ? 31 : 40;
  if (fill.fillPct > limit) return 'red';
  return fill.fillPct > 0.8 * limit ? 'yellow' : 'green';
}

/**
 * Settles cables at the bottom of a conduit, largest first, each as low as it can go without overlapping.
 * @param {{ tag: string, r: number }[]} cables
 * @param {number} R conduit inner radius
 * @returns {{ tag: string, r: number, x: number, y: number }[]} positions from the conduit's centre, y down
 */
export function packCircles(cables, R) {
  /** @type {{ tag: string, r: number, x: number, y: number }[]} */
  const placed = [];
  /** @type {(x: number, r: number) => number} */
  const lowestAt = (x, r) => {
    let y = Math.sqrt(Math.max(0, (R - r) * (R - r) - x * x));
    placed.forEach(p => {
      const dx = x - p.x;
      if (Math.abs(dx) < p.r + r) y = Math.min(y, p.y - Math.sqrt((p.r + r) * (p.r + r) - dx * dx));
    });
    return y;
  };
  [...cables].sort((a, b) => b.r - a.r).forEach(({ tag, r }) => {
    const maxX = R - r;
    const step = Math.max(0.05, r / 4);
    let best = { x: 0, y: 0 };
    let bestY = -Infinity;
    for (let x = -maxX; x <= maxX; x += step) {
      const y = lowestAt(x, r);
      if (y > bestY) {
        bestY = y;
        best = { x, y };
      }
    }
    placed.push({ x: best.x, y: best.y, r, tag });
  });
  return placed;
}
