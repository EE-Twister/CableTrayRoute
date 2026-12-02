import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  JUNCTION_DOT,
  LABEL_FALLBACK_OFFSET,
  MARQUEE_STYLES,
  backgroundUnderlaySpec,
  boxesOverlap,
  connectionLabelBox,
  createBoundsAccumulator,
  createConnectionLabelPlacer,
  marqueeSpec
} from '../src/one-line/canvasRenderModel.mjs';
import {
  BACKGROUND_UNDERLAY_ID,
  appendJunctionDots,
  appendSelectionMarquee,
  renderBackgroundUnderlay
} from '../src/one-line/canvasRenderView.mjs';
import { createBoxSpatialIndex } from '../src/one-line/labelSpatialIndex.js';
import { symmetricOffsets } from '../src/one-line/connectionLabelLayout.mjs';

const measureText = text => String(text).length * 10;

describe('Canvas render model: bounds', () => {
  it('tracks the extent of points and boxes, ignoring bad values', () => {
    const bounds = createBoundsAccumulator();
    bounds.includePoint(5, 10);
    bounds.includePoint(Number.NaN, 99);
    bounds.includePoint(-2, Infinity);
    bounds.includeBounds({ left: 0, top: 20, right: 30, bottom: 40 });
    bounds.includeBounds(null);
    assert.deepEqual(bounds.state, { minX: 0, minY: 10, maxX: 30, maxY: 40 });
  });

  it('starts empty', () => {
    const { state } = createBoundsAccumulator();
    assert.equal(state.minX, Infinity);
    assert.equal(state.maxX, -Infinity);
  });
});

describe('Canvas render model: label placement', () => {
  it('pads boxes when testing for overlap', () => {
    const a = { left: 0, top: 0, right: 10, bottom: 10 };
    assert.equal(boxesOverlap(a, { left: 20, top: 0, right: 30, bottom: 10 }), true);
    assert.equal(boxesOverlap(a, { left: 25, top: 0, right: 35, bottom: 10 }), false);
    assert.equal(boxesOverlap(a, { left: 25, top: 0, right: 35, bottom: 10 }, 20), true);
  });

  it('anchors the label box by text-anchor', () => {
    assert.deepEqual(connectionLabelBox({ x: 100, y: 50, textAnchor: 'start' }, 'abcd', measureText), { left: 100, top: 41, right: 140, bottom: 59 });
    assert.deepEqual(connectionLabelBox({ x: 100, y: 50, textAnchor: 'end' }, 'abcd', measureText), { left: 60, top: 41, right: 100, bottom: 59 });
    assert.deepEqual(connectionLabelBox({ x: 100, y: 50, textAnchor: 'middle' }, 'abcd', measureText), { left: 80, top: 41, right: 120, bottom: 59 });
  });

  function placer(boxes = []) {
    return createConnectionLabelPlacer({ boxes, createIndex: createBoxSpatialIndex, measureText, symmetricOffsets });
  }

  it('keeps a label where it is when nothing is in the way', () => {
    const boxes = [];
    const place = placer(boxes);
    assert.deepEqual(place({ x: 0, y: 0, textAnchor: 'middle' }, 'ab'), { x: 0, y: 0, textAnchor: 'middle' });
    assert.equal(boxes.length, 1);
  });

  it('moves a second label off the first', () => {
    const place = placer();
    const first = place({ x: 0, y: 0, textAnchor: 'middle' }, 'abcd');
    const second = place({ x: 0, y: 0, textAnchor: 'middle' }, 'abcd');
    assert.equal(first.y, 0);
    assert.notEqual(second.y, 0);
    assert.equal(Math.abs(second.y) % 18, 0);
    const a = connectionLabelBox(first, 'abcd', measureText);
    const b = connectionLabelBox(second, 'abcd', measureText);
    assert.equal(boxesOverlap(a, b), false);
  });

  it('avoids boxes it was given, such as components', () => {
    const place = placer([{ left: -50, top: -9, right: 50, bottom: 9 }]);
    assert.notEqual(place({ x: 0, y: 0, textAnchor: 'middle' }, 'ab').y, 0);
  });

  it('falls back above the label when every step is taken', () => {
    const place = createConnectionLabelPlacer({
      boxes: [],
      createIndex: () => ({ add() {}, hasOverlap: () => true }),
      measureText,
      symmetricOffsets
    });
    assert.equal(place({ x: 5, y: 100, textAnchor: 'start' }, 'ab').y, 100 + LABEL_FALLBACK_OFFSET);
  });
});

describe('Canvas render model: shapes', () => {
  it('skips the underlay when hidden or without an image', () => {
    assert.equal(backgroundUnderlaySpec(null), null);
    assert.equal(backgroundUnderlaySpec({ url: '' }), null);
    assert.equal(backgroundUnderlaySpec({ url: 'a.png', visible: false }), null);
    assert.deepEqual(backgroundUnderlaySpec({ url: 'a.png' }), { href: 'a.png', opacity: '0.4' });
    assert.deepEqual(backgroundUnderlaySpec({ url: 'a.png', opacity: 0 }), { href: 'a.png', opacity: '0' });
  });

  it('is null for an inactive marquee', () => {
    assert.equal(marqueeSpec(null), null);
    assert.equal(marqueeSpec({ active: false, x1: 0, y1: 0, x2: 1, y2: 1 }), null);
  });

  it('draws a window marquee left to right and a crossing one right to left', () => {
    assert.deepEqual(marqueeSpec({ active: true, x1: 10, y1: 40, x2: 30, y2: 20 }), { x: 10, y: 20, width: 20, height: 20, ...MARQUEE_STYLES.window });
    const crossing = marqueeSpec({ active: true, x1: 30, y1: 20, x2: 10, y2: 40 });
    assert.equal(crossing.x, 10);
    assert.equal(crossing.dash, '6 4');
    assert.equal(crossing.stroke, '#4caf50');
  });
});

class FakeNode {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attributes = {};
    this.style = {};
    this.parent = null;
    this.classes = new Set();
    this.classList = { add: name => this.classes.add(name) };
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  appendChild(node) { node.parent = this; this.children.push(node); return node; }
  insertBefore(node, ref) {
    node.parent = this;
    const at = ref ? this.children.indexOf(ref) : this.children.length;
    this.children.splice(at < 0 ? this.children.length : at, 0, node);
    return node;
  }
  after(node) { this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node); node.parent = this.parent; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  get firstChild() { return this.children[0] || null; }
  querySelector(selector) {
    const id = selector.startsWith('#') ? selector.slice(1) : null;
    return this.children.find(c => c.attributes.id === id) || null;
  }
}
const doc = { createElementNS: (_ns, tag) => new FakeNode(tag) };

describe('Canvas render view', () => {
  function makeSvg(withGrid = true) {
    const svg = new FakeNode('svg');
    if (withGrid) { const grid = new FakeNode('rect'); grid.setAttribute('id', 'grid-bg'); svg.appendChild(grid); }
    svg.appendChild(new FakeNode('g'));
    return svg;
  }

  it('puts the underlay after the grid background', () => {
    const svg = makeSvg();
    const image = renderBackgroundUnderlay({ doc, svgNS: 'svg', svg, image: { url: 'plan.png', opacity: 0.6 } });
    assert.equal(svg.children[1], image);
    assert.deepEqual([image.attributes.id, image.attributes.href, image.attributes.opacity], [BACKGROUND_UNDERLAY_ID, 'plan.png', '0.6']);
  });

  it('puts the underlay first when there is no grid, and replaces an old one', () => {
    const svg = makeSvg(false);
    renderBackgroundUnderlay({ doc, svgNS: 'svg', svg, image: { url: 'a.png' } });
    renderBackgroundUnderlay({ doc, svgNS: 'svg', svg, image: { url: 'b.png' } });
    assert.equal(svg.children.filter(c => c.attributes.id === BACKGROUND_UNDERLAY_ID).length, 1);
    assert.equal(svg.children[0].attributes.href, 'b.png');
  });

  it('removes the underlay when the image is hidden', () => {
    const svg = makeSvg();
    renderBackgroundUnderlay({ doc, svgNS: 'svg', svg, image: { url: 'a.png' } });
    assert.equal(renderBackgroundUnderlay({ doc, svgNS: 'svg', svg, image: { url: 'a.png', visible: false } }), null);
    assert.equal(svg.querySelector('#bg-underlay'), null);
  });

  it('draws a dot per junction, defaulting the colour', () => {
    const surface = new FakeNode('g');
    appendJunctionDots({ doc, svgNS: 'svg', surface, points: [{ x: 1, y: 2, color: '#f00' }, { x: 3, y: 4 }] });
    assert.equal(surface.children.length, 2);
    const [red, plain] = surface.children;
    assert.deepEqual([red.attributes.cx, red.attributes.cy, red.attributes.fill], ['1', '2', '#f00']);
    assert.equal(plain.attributes.fill, JUNCTION_DOT.color);
    assert.equal(plain.attributes.r, '3.2');
    assert.equal(plain.style.pointerEvents, 'none');
    assert.equal(plain.classes.has('connection-junction'), true);
  });

  it('draws the marquee only while it is active', () => {
    const surface = new FakeNode('g');
    assert.equal(appendSelectionMarquee({ doc, svgNS: 'svg', surface, marquee: null }), null);
    assert.equal(surface.children.length, 0);
    const rect = appendSelectionMarquee({ doc, svgNS: 'svg', surface, marquee: { active: true, x1: 30, y1: 20, x2: 10, y2: 40 } });
    assert.deepEqual([rect.attributes.x, rect.attributes.y, rect.attributes.width, rect.attributes.height], ['10', '20', '20', '20']);
    assert.equal(rect.attributes['stroke-dasharray'], '6 4');
    assert.equal(rect.classes.has('selection-marquee'), true);
    const window = appendSelectionMarquee({ doc, svgNS: 'svg', surface, marquee: { active: true, x1: 0, y1: 0, x2: 5, y2: 5 } });
    assert.equal('stroke-dasharray' in window.attributes, false);
  });
});
