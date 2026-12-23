// The ductbank cross-section as SVG. crossSectionModel.mjs decides where everything goes.
import {
  DRAWING_SCALE,
  cableKeyEntries,
  conduitInnerRadius,
  crossSectionLayout,
  fillColor,
  heatSourceBox,
  packCircles
} from './crossSectionModel.mjs';
import { drawingDimension, drawingTemperature, formatDuctbankDepthCallout } from './unitDisplay.mjs';

function append(parent, tag, attrs = {}, text = '') {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(attrs).forEach(([key, value]) => {
    if (value !== undefined && value !== null) el.setAttribute(key, String(value));
  });
  if (text) el.textContent = text;
  parent.appendChild(el);
  return el;
}

function line(parent, x1, x2, y1, y2) {
  append(parent, 'line', { x1, x2, y1, y2, stroke: 'black' });
}

/** A horizontal dimension: a line with a tick at each end and its length above the middle. */
function horizontalDimension(svg, from, to, y, inches) {
  line(svg, from, to, y, y);
  line(svg, from, from, y - 4, y + 4);
  line(svg, to, to, y - 4, y + 4);
  append(svg, 'text', { x: (from + to) / 2, y: y - 6, 'font-size': 10, 'text-anchor': 'middle' }, drawingDimension(inches));
}

/** A vertical dimension, with its length beside the middle. */
function verticalDimension(svg, x, from, to, inches) {
  line(svg, x, x, from, to);
  line(svg, x - 4, x + 4, from, from);
  line(svg, x - 4, x + 4, to, to);
  append(svg, 'text', {
    x: x + 6,
    y: (from + to) / 2,
    'font-size': 10,
    'text-anchor': 'start',
    'dominant-baseline': 'middle'
  }, drawingDimension(inches));
}

/**
 * Draws the bank into an empty SVG element and sizes it.
 * @param {SVGSVGElement} svg
 * @param {object} options
 * @param {import('./crossSectionModel.mjs').DrawnConduit[]} options.conduits
 * @param {Record<string, import('./crossSectionModel.mjs').ConduitFill>} options.fillMap by conduit id
 * @param {import('./crossSectionModel.mjs').HeatSource[]} options.heatSources
 * @param {{ top: number, bottom: number, left: number, right: number }} options.pads inches
 * @param {ReturnType<typeof import('./crossSectionModel.mjs').crossSectionContext>} options.context
 * @param {string} options.tag the bank's name
 * @param {boolean} options.encased in concrete
 * @param {boolean} options.showFill colour each conduit by how full it is
 * @param {(conduitId: string) => boolean} options.isFocusConduit
 * @param {(tag: string) => boolean} options.isSelectedCable
 * @param {(tag: string, conduitId: string) => string} options.cableTitle
 * @returns the drawing's size and the entries of its cable key
 */
export function drawCrossSection(svg, options) {
  const { conduits, fillMap, heatSources, pads, context, tag, encased, showFill } = options;
  const scale = DRAWING_SCALE;
  const layout = crossSectionLayout({ conduits, heatSources, pads, context, showFill });
  const { ductWidth, ductHeight, originX, originY, width, height } = layout;
  const cableEntries = cableKeyEntries(conduits, fillMap);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  const defs = append(svg, 'defs');
  drawSurroundings(svg, defs, { layout, context, encased });

  append(svg, 'rect', {
    x: originX,
    y: originY,
    width: ductWidth * scale,
    height: ductHeight * scale,
    fill: 'none',
    stroke: '#64748b',
    'stroke-dasharray': '4 2'
  });
  if (encased) {
    const minimumCover = Math.min(pads.top, pads.bottom, pads.left, pads.right);
    append(svg, 'text', { x: originX + 8, y: originY + 16, 'font-size': 10, 'font-weight': 700, fill: '#334155' },
      `CONCRETE ENCASEMENT - ${drawingDimension(minimumCover)} MIN COVER`);
  }
  const right = originX + ductWidth * scale;
  const bottom = originY + ductHeight * scale;
  horizontalDimension(svg, originX, right, bottom + 15, ductWidth);
  if (tag) {
    append(svg, 'text', { x: originX + ductWidth * scale / 2, y: originY - 4, 'font-size': 14, 'text-anchor': 'middle' }, tag);
  }
  verticalDimension(svg, right + 15, originY, bottom, ductHeight);

  const cableMarkerByTag = new Map(cableEntries.map(entry => [entry.tag, entry.marker]));
  conduits.forEach(conduit => drawConduit(svg, defs, conduit, { ...options, originX, originY, cableMarkerByTag }));
  heatSources.forEach(source => drawHeatSource(svg, source, { originX, originY, ductWidth }));
  if (context.showContext) drawGradeCallout(svg, { layout, context, showFill });
  if (showFill) drawFillLegend(svg, originX, layout.fillLegendY);
  svg.style.background = context.showContext ? '#f7efdf' : '#ffffff';
  return { width, height, cableEntries };
}

function drawConduit(svg, defs, conduit, options) {
  const { fillMap, originX, originY, showFill, cableMarkerByTag, isFocusConduit, isSelectedCable, cableTitle } = options;
  const id = conduit.conduit_id;
  const innerRadius = conduitInnerRadius(conduit);
  const r = innerRadius * DRAWING_SCALE;
  const cx = conduit.x * DRAWING_SCALE + r + originX;
  const cy = conduit.y * DRAWING_SCALE + r + originY;
  const focused = isFocusConduit(id);
  const fill = fillMap[id];
  const clipId = `clip-${id}`;
  append(append(defs, 'clipPath', { id: clipId }), 'circle', { cx, cy, r });
  if (focused) {
    const halo = append(svg, 'circle', {
      cx,
      cy,
      r: r + 8,
      class: 'ductbank-route-focus-halo',
      'data-ductbank-conduit-focus': id
    });
    append(halo, 'title', {}, `Selected from Routing Results: ${id}`);
  }
  if (fill) {
    packCircles(fill.cables.map(cable => ({ tag: cable.tag, r: cable.diameter / 2 })), innerRadius).forEach(cable => {
      const x = cx + cable.x * DRAWING_SCALE;
      const y = cy + cable.y * DRAWING_SCALE;
      const cableRadius = cable.r * DRAWING_SCALE;
      const group = append(svg, 'g', {
        class: 'ductbank-cable-marker',
        'data-ductbank-cable-tag': cable.tag,
        role: 'button',
        tabindex: 0,
        'aria-pressed': isSelectedCable(cable.tag),
        'aria-label': `Cable ${cable.tag} in conduit ${id}. Select to view quick properties.`,
        'clip-path': `url(#${clipId})`
      });
      append(group, 'title', {}, cableTitle(cable.tag, id));
      append(group, 'circle', { cx: x, cy: y, r: cableRadius, fill: 'lightblue', stroke: 'black', class: 'ductbank-cable-shape' });
      if (cable.tag) {
        append(group, 'text', {
          x,
          y,
          'font-size': Math.max(8, Math.min(13, cableRadius * 1.15)),
          'font-weight': 800,
          'text-anchor': 'middle',
          'dominant-baseline': 'middle',
          class: 'ductbank-cable-label'
        }, String(cableMarkerByTag.get(cable.tag) || ''));
      }
    });
  }
  append(svg, 'circle', {
    cx,
    cy,
    r,
    fill: showFill ? fillColor(fill) : 'lightgray',
    'fill-opacity': showFill ? '0.4' : '0.0',
    stroke: 'black',
    class: focused ? 'ductbank-route-focus-conduit' : null,
    'pointer-events': 'stroke',
    title: fill ? `${id}: ${fill.fillPct.toFixed(1)}% - ${fill.cables.map(cable => cable.tag).join(', ')}` : null
  });
  append(svg, 'text', {
    x: cx,
    y: cy - r - 22,
    'font-size': 10,
    class: focused ? 'ductbank-route-focus-label' : null,
    'text-anchor': 'middle'
  }, id);
  append(svg, 'text', { x: cx, y: cy - r - 10, 'font-size': 8, 'text-anchor': 'middle' },
    `${conduit.conduit_type} ${conduit.trade_size}"`);
}

function drawHeatSource(svg, source, { originX, originY, ductWidth }) {
  const box = heatSourceBox(source);
  const x = box.x * DRAWING_SCALE + originX;
  const y = box.y * DRAWING_SCALE + originY;
  const width = box.width * DRAWING_SCALE;
  const height = box.height * DRAWING_SCALE;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const outline = { fill: 'none', stroke: 'orange', 'stroke-dasharray': '4 2' };
  if (box.round) append(svg, 'circle', { cx, cy, r: width / 2, ...outline });
  else append(svg, 'rect', { x, y, width, height, ...outline });
  const label = (labelY, text) => append(svg, 'text', {
    x: cx,
    y: labelY,
    'font-size': 10,
    'text-anchor': 'middle',
    'dominant-baseline': 'middle'
  }, text);
  if (source.temperature) label(cy, drawingTemperature(source.temperature));
  // The tag goes inside the outline, above the temperature.
  if (source.tag) label(box.round ? cy - width / 4 : cy - 6, source.tag);
  horizontalDimension(svg, originX + ductWidth * DRAWING_SCALE, x, cy, Math.max(0, box.x - ductWidth));
  verticalDimension(svg, cx, originY, y, Math.abs(box.y));
}

function drawFillLegend(svg, x, y) {
  const legend = append(svg, 'g', { id: 'fillLegend', transform: `translate(${x},${y})` });
  [['green', '≤80%'], ['yellow', '80-100%'], ['red', '>100%']].forEach(([color, text], index) => {
    const entry = append(legend, 'g', { transform: `translate(${index * 80},0)` });
    append(entry, 'rect', { width: 20, height: 20, fill: color });
    append(entry, 'text', { x: 25, y: 15, 'font-size': 12 }, text);
  });
}

function drawSurroundings(svg, defs, { layout, context, encased }) {
  const { width, height, originX, originY, ductWidth, ductHeight } = layout;
  const { gradeY, showContext } = context;
  const scale = DRAWING_SCALE;
  const skyGradient = append(defs, 'linearGradient', {
    id: 'ductbank-sky-gradient',
    x1: '0%',
    y1: '0%',
    x2: '0%',
    y2: '100%'
  });
  append(skyGradient, 'stop', { offset: '0%', 'stop-color': '#dbeafe' });
  append(skyGradient, 'stop', { offset: '100%', 'stop-color': '#eff6ff' });

  const soilPattern = append(defs, 'pattern', {
    id: 'ductbank-soil-pattern',
    width: 28,
    height: 22,
    patternUnits: 'userSpaceOnUse'
  });
  append(soilPattern, 'rect', { x: 0, y: 0, width: 28, height: 22, fill: '#f7efdf' });
  append(soilPattern, 'path', {
    d: 'M2 16 C7 12 11 20 17 14 S25 12 28 17',
    fill: 'none',
    stroke: '#d4b985',
    'stroke-width': 1,
    'stroke-opacity': 0.55
  });
  append(soilPattern, 'circle', { cx: 8, cy: 7, r: 1.2, fill: '#b7935a', 'fill-opacity': 0.45 });
  append(soilPattern, 'circle', { cx: 21, cy: 5, r: 1, fill: '#b7935a', 'fill-opacity': 0.35 });
  append(soilPattern, 'circle', { cx: 24, cy: 17, r: 1.3, fill: '#b7935a', 'fill-opacity': 0.32 });

  const marker = append(defs, 'marker', {
    id: 'ductbank-dim-arrow',
    viewBox: '0 0 8 8',
    refX: 4,
    refY: 4,
    markerWidth: 6,
    markerHeight: 6,
    orient: 'auto-start-reverse'
  });
  append(marker, 'path', { d: 'M0 0 L8 4 L0 8 Z', fill: '#334155' });

  if (showContext) {
    append(svg, 'rect', {
      x: 0,
      y: 0,
      width,
      height: gradeY,
      fill: 'url(#ductbank-sky-gradient)',
      class: 'ductbank-sky-backdrop'
    });

    append(svg, 'rect', {
      x: 0,
      y: gradeY,
      width,
      height: Math.max(0, height - gradeY),
      fill: 'url(#ductbank-soil-pattern)',
      class: 'ductbank-soil-backdrop'
    });

    append(svg, 'rect', {
      x: 0,
      y: gradeY - 3,
      width,
      height: 6,
      class: 'ductbank-grade-surface'
    });
  } else {
    append(svg, 'rect', {
      x: 0,
      y: 0,
      width,
      height,
      fill: '#ffffff',
      class: 'ductbank-no-context-backdrop'
    });
  }

  append(svg, 'rect', {
    x: originX,
    y: originY,
    width: ductWidth * scale,
    height: ductHeight * scale,
    fill: encased ? '#d9dde3' : '#f8fafc',
    'fill-opacity': encased ? 0.92 : 0.76,
    class: 'ductbank-envelope-fill'
  });
}

function drawGradeCallout(svg, { layout, context, showFill }) {
  const { width, height, originX, originY, ductWidth } = layout;
  const { gradeY, depthIn, coverCompressed } = context;
  const scale = DRAWING_SCALE;
  const group = append(svg, 'g', { class: 'ductbank-grade-callout-layer' });
  append(group, 'line', {
    x1: 0,
    x2: width,
    y1: gradeY,
    y2: gradeY,
    class: 'ductbank-grade-line',
    stroke: '#7c5f2f',
    'stroke-width': 2
  });
  append(group, 'text', {
    x: originX,
    y: gradeY - 6,
    class: 'ductbank-grade-label',
    fill: '#334155',
    'font-size': 10,
    'font-weight': 800
  }, 'GRADE / GROUND LEVEL');
  append(group, 'text', {
    x: Math.max(originX, width - 62),
    y: Math.max(16, gradeY / 2 + 4),
    class: 'ductbank-sky-label',
    fill: '#1e3a8a',
    'font-size': 10,
    'font-weight': 800
  }, 'Sky');

  const ductTopY = originY;
  const coverPx = Math.max(0, ductTopY - gradeY);
  const dimX = Math.max(8, originX - 10);
  append(group, 'line', {
    x1: dimX,
    x2: dimX,
    y1: gradeY,
    y2: ductTopY,
    class: 'ductbank-dimension-line',
    stroke: '#334155',
    'stroke-width': 1.4,
    'marker-start': 'url(#ductbank-dim-arrow)',
    'marker-end': 'url(#ductbank-dim-arrow)'
  });
  if (coverCompressed) {
    const breakY = gradeY + Math.max(34, coverPx * 0.52);
    append(group, 'path', {
      d: `M${dimX - 6} ${breakY - 9} L${dimX + 6} ${breakY - 3} L${dimX - 6} ${breakY + 3} L${dimX + 6} ${breakY + 9}`,
      class: 'ductbank-dimension-break',
      stroke: '#334155',
      'stroke-width': 2,
      fill: 'none'
    });
  }
  append(group, 'line', {
    x1: dimX - 5,
    x2: originX,
    y1: gradeY,
    y2: gradeY,
    class: 'ductbank-dimension-extension',
    stroke: '#334155',
    'stroke-width': 1.4
  });
  append(group, 'line', {
    x1: dimX - 5,
    x2: originX,
    y1: ductTopY,
    y2: ductTopY,
    class: 'ductbank-dimension-extension',
    stroke: '#334155',
    'stroke-width': 1.4
  });

  const labelWidth = coverCompressed ? 238 : 190;
  const labelX = Math.max(originX + 44, Math.min(width - labelWidth - 12, originX + Math.max(120, ductWidth * scale * 0.18)));
  const labelY = coverPx >= 90
    ? Math.min(ductTopY - 20, gradeY + Math.max(58, coverPx * 0.08))
    : Math.max(gradeY + 54, ductTopY + 44);
  append(group, 'path', {
    d: `M${dimX + 4} ${Math.min(ductTopY - 6, gradeY + Math.max(20, coverPx * 0.18))} L${labelX - 10} ${labelY - 6}`,
    class: 'ductbank-dimension-leader',
    stroke: '#334155',
    'stroke-width': 1.4,
    fill: 'none'
  });
  append(group, 'rect', {
    x: labelX - 8,
    y: labelY - 18,
    width: labelWidth + 14,
    height: coverCompressed ? 44 : 28,
    rx: 5,
    class: 'ductbank-depth-callout-bg',
    fill: '#ffffff',
    'fill-opacity': 0.98,
    stroke: '#94a3b8'
  });
  append(group, 'text', {
    x: labelX,
    y: labelY,
    class: 'ductbank-depth-callout',
    fill: '#0f172a',
    'font-size': 13,
    'font-weight': 800
  }, `Elevation to grade: ${formatDuctbankDepthCallout(depthIn)}`);
  if (coverCompressed) {
    append(group, 'text', {
      x: labelX,
      y: labelY + 15,
      class: 'ductbank-depth-scale-note',
      fill: '#64748b',
      'font-size': 10,
      'font-weight': 700
    }, 'Depth compressed for drawing clarity');
  }
  append(group, 'text', {
    x: Math.max(originX, width - 118),
    y: Math.min(height - (showFill ? 72 : 12), gradeY + 28),
    class: 'ductbank-soil-label',
    fill: '#334155',
    'font-size': 10,
    'font-weight': 800
  }, 'Native soil');
}
