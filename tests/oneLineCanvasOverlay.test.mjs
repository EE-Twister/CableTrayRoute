import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  HAZ_AREA_DEFAULT_FILL,
  HAZ_AREA_FAIL_FILL,
  HAZ_AREA_FAIL_STROKE,
  MINIMAP_SIZE,
  flowArrowSpecs,
  hazAreaOverlaySpecs,
  minimapComponentRects,
  minimapTransform,
  minimapViewportRect,
  protectionZoneOverlaySpecs,
  titleBlockRows
} from '../src/one-line/canvasOverlayModel.mjs';
import {
  createSnapIndicator,
  renderAlignmentGuides,
  renderDeEnergizedOverlays,
  renderFlowArrows,
  renderHazAreaOverlays,
  renderMinimap,
  renderProtectionZoneOverlays,
  renderTitleBlock
} from '../src/one-line/canvasOverlayView.mjs';

const boundsFor = comp => ({ left: comp.x, top: comp.y, right: comp.x + (comp.width || 80), bottom: comp.y + (comp.height || 40) });

describe('Canvas overlay model', () => {
  const components = [
    { id: 'a', x: 0, y: 0, width: 40, height: 20, hazAreaId: 'z1' },
    { id: 'b', x: 100, y: 50, width: 40, height: 20, hazAreaId: 'z1' },
    { id: 'c', x: 300, y: 300, hazAreaId: 'z2' }
  ];

  it('draws visible protection zones around their components', () => {
    const zones = [
      { id: 'p1', name: 'Main', color: '#f00', visible: true, componentIds: ['a', 'b', 'gone'] },
      { id: 'p2', name: 'Hidden', color: '#0f0', visible: false, componentIds: ['a'] },
      { id: 'p3', name: 'Empty', color: '#00f', visible: true, componentIds: [] }
    ];
    const [spec, ...rest] = protectionZoneOverlaySpecs(zones, components, { boundsFor, activeZoneId: null });
    assert.equal(rest.length, 0);
    assert.deepEqual(spec.rect, { x: -12, y: -12, width: 164, height: 94 });
    assert.deepEqual(spec.label, { x: 70, y: -16, text: 'Main' });
    assert.equal(spec.color, '#f00');
    assert.deepEqual(spec.dots, []);
    const [assigning] = protectionZoneOverlaySpecs(zones, components, { boundsFor, activeZoneId: 'p1' });
    assert.deepEqual(assigning.dots, [{ cx: 36, cy: 4 }, { cx: 136, cy: 54 }]);
  });

  it('colours hazardous areas by zone and flags failing ones', () => {
    const study = {
      areas: [
        { id: 'z1', label: 'Process', designation: 'Zone 1', iecZone: '1' },
        { id: 'z2', designation: 'Class I Div 2', necClass: 'I', necDivision: '2' },
        { id: 'z3', label: 'Empty', iecZone: '0' }
      ],
      equipment: [{ areaId: 'z2', pass: false }, { areaId: 'z1', pass: true }]
    };
    const specs = hazAreaOverlaySpecs(study, components, boundsFor);
    assert.equal(specs.length, 2, 'an area with no components is skipped');
    const [process, nec] = specs;
    assert.deepEqual([process.fill, process.stroke], ['rgba(230,140,40,0.18)', '#e68c28']);
    assert.deepEqual(process.rect, { x: -14, y: -14, width: 168, height: 98 });
    assert.deepEqual(process.label, { x: -10, y: -18, text: 'Process (Zone 1)' });
    assert.deepEqual(process.badges, []);
    assert.deepEqual([nec.fill, nec.stroke], [HAZ_AREA_FAIL_FILL, HAZ_AREA_FAIL_STROKE]);
    assert.equal(nec.label.text, 'z2 (Class I Div 2)');
    assert.deepEqual(nec.badges, [{ cx: 376, cy: 304 }]);
    assert.equal(hazAreaOverlaySpecs({ areas: [{ id: 'z1', dustZone: '99' }] }, components, boundsFor)[0].fill, HAZ_AREA_DEFAULT_FILL);
    assert.deepEqual(hazAreaOverlaySpecs(null, components, boundsFor), []);
    assert.deepEqual(hazAreaOverlaySpecs({}, components, boundsFor), []);
  });

  it('runs power-flow arrows with the flow, faster for heavier flow', () => {
    const port = comp => ({ x: comp.x, y: comp.y });
    const flow = [
      { id: 'src', x: 0, y: 0, connections: [{ target: 'load', loading_kW: 100 }, { target: 'back', loading_kW: -1000 }, { target: 'none' }, { target: 'missing', loading_kW: 5 }] },
      { id: 'load', x: 0, y: 100, connections: [{ target: 'near', loading_kW: 10 }] },
      { id: 'back', x: 60, y: 80, connections: [] },
      { id: 'near', x: 5, y: 100, connections: [] },
      { id: 'none', x: 0, y: 500 }
    ];
    assert.deepEqual(flowArrowSpecs(flow, port), [
      { pathD: 'M0,0 L0,100', dur: 2 },
      { pathD: 'M60,80 L0,0', dur: 0.5 }
    ]);
    const [slow] = flowArrowSpecs([{ id: 'a', x: 0, y: 0, connections: [{ target: 'b', loading_kW: 0 }] }, { id: 'b', x: 30, y: 40 }], port);
    assert.deepEqual(slow, { pathD: 'M0,0 L30,40', dur: 3 });
  });

  it('fits the drawing into the minimap', () => {
    assert.equal(minimapTransform([], boundsFor), null);
    const transform = minimapTransform([{ x: 0, y: 0, width: 160, height: 80 }], boundsFor);
    // 200 x 120 units with the margin: the width limits the scale, and the height is centred.
    assert.equal(transform.scale, 0.9);
    assert.equal(transform.toMx(-20), 0);
    assert.equal(transform.toMy(-20), 6);
    const rects = minimapComponentRects([{ x: 0, y: 0, width: 160, height: 80 }, { type: 'group', x: 0, y: 0 }, { x: 10, y: 10, width: 1, height: 0 }], transform, { width: 80, height: 40 });
    assert.deepEqual(rects, [{ x: 18, y: 24, width: 144, height: 72 }, { x: 27, y: 33, width: 2, height: 36 }]);
    const viewport = minimapViewportRect({ scrollLeft: 100, scrollTop: 0, clientWidth: 400, clientHeight: 300 }, 2, { minX: -100, minY: -50 }, transform);
    assert.deepEqual(viewport, { x: 0, y: 0, width: 180, height: 120 }, 'clamped to the minimap');
    assert.deepEqual(minimapViewportRect({ scrollLeft: 40, scrollTop: 60, clientWidth: 100, clientHeight: 50 }, 1, { minX: -20, minY: -20 }, transform), { x: 36, y: 60, width: 90, height: 45 });
    assert.equal(MINIMAP_SIZE.width, 180);
  });

  it('lists the title block rows in order', () => {
    assert.deepEqual(titleBlockRows({ projectName: 'Plant', revision: 'B' }).map(([key, value]) => `${key}=${value}`), [
      'Project=Plant', 'Drawing No.=', 'Revision=B', 'Date=', 'Drawn By=', 'Checked By=', 'Company=', 'PE Stamp='
    ]);
  });
});

class FakeElement {
  constructor(tag, doc) {
    this.tagName = tag;
    this.ownerDocument = doc;
    this.children = [];
    this.attributes = {};
    this.style = {};
    this.dataset = {};
    this.parentNode = null;
    this.textContent = '';
    this.classes = new Set();
    this.classList = {
      add: (...names) => names.forEach(name => this.classes.add(name)),
      remove: name => this.classes.delete(name),
      contains: name => this.classes.has(name)
    };
    this.html = '';
  }
  get id() { return this.attributes.id || ''; }
  set id(value) { this.attributes.id = String(value); }
  set innerHTML(value) { this.html = value; if (!value) this.children = []; }
  get innerHTML() { return this.html; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  appendChild(node) { node.remove(); node.parentNode = this; this.children.push(node); return node; }
  insertBefore(node, ref) {
    node.remove();
    node.parentNode = this;
    const at = this.children.indexOf(ref);
    this.children.splice(at < 0 ? this.children.length : at, 0, node);
    return node;
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  matches(selector) {
    return selector.split(',').map(part => part.trim()).some(part => {
      if (part.startsWith('#')) return this.id === part.slice(1);
      const match = part.match(/^([a-z]*)((?:\.[\w-]+)*)(?:\[data-id="([^"]*)"\])?$/i);
      if (!match) throw new Error(`unsupported selector ${part}`);
      const [, tag, classes, dataId] = match;
      if (tag && this.tagName !== tag) return false;
      if (classes && !classes.slice(1).split('.').every(name => this.classes.has(name))) return false;
      if (dataId !== undefined && this.dataset.id !== dataId) return false;
      return true;
    });
  }
  querySelectorAll(selector) {
    const found = [];
    const visit = node => node.children.forEach(child => {
      if (child.matches(selector)) found.push(child);
      visit(child);
    });
    visit(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function fakeDocument() {
  const doc = {};
  doc.body = new FakeElement('body', doc);
  doc.createElementNS = (_ns, tag) => new FakeElement(tag, doc);
  doc.createElement = tag => new FakeElement(tag, doc);
  doc.getElementById = id => doc.body.querySelector(`#${id}`);
  doc.querySelector = selector => doc.body.querySelector(selector);
  return doc;
}

function diagram() {
  const doc = fakeDocument();
  const svg = doc.body.appendChild(doc.createElementNS('svg', 'svg'));
  svg.id = 'diagram';
  const layer = svg.appendChild(doc.createElementNS('svg', 'g'));
  layer.appendChild(doc.createElementNS('svg', 'polyline'));
  ['a', 'b'].forEach(id => {
    const g = layer.appendChild(doc.createElementNS('svg', 'g'));
    g.classList.add('component');
    g.dataset.id = id;
  });
  return { doc, svg, layer };
}

const escapeHtml = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

describe('Canvas overlay view', () => {
  const components = [{ id: 'a', x: 0, y: 0, width: 40, height: 20 }, { id: 'b', x: 100, y: 50, width: 40, height: 20 }];

  it('puts zone regions beneath the connections and replaces them on each render', () => {
    const { doc, svg, layer } = diagram();
    const zones = [{ id: 'p1', name: 'Main', color: '#f00', visible: true, componentIds: ['a', 'b'] }];
    renderProtectionZoneOverlays({ doc, svgNS: 'svg', svg, zones, components, boundsFor, activeZoneId: 'p1' });
    renderProtectionZoneOverlays({ doc, svgNS: 'svg', svg, zones, components, boundsFor, activeZoneId: 'p1' });
    assert.equal(layer.children[0].tagName, 'rect', 'region before the first connection');
    assert.equal(svg.querySelectorAll('.protection-zone-overlay').length, 3, 'one region and two assignment dots');
    const label = svg.querySelector('.protection-zone-label');
    assert.deepEqual([label.textContent, label.attributes.x, label.attributes.fill], ['Main', '70', '#f00']);
    renderProtectionZoneOverlays({ doc, svgNS: 'svg', svg, zones: [], components, boundsFor, activeZoneId: null });
    assert.equal(svg.querySelectorAll('.protection-zone-overlay, .protection-zone-label').length, 0);
  });

  it('draws hazardous areas with a dashed outline and failure badges', () => {
    const { doc, svg, layer } = diagram();
    const hazStudy = { areas: [{ id: 'z', label: 'Pump Room', designation: 'Zone 0', iecZone: '0' }], equipment: [{ areaId: 'z', pass: false }] };
    const comps = components.map(comp => ({ ...comp, hazAreaId: 'z' }));
    renderHazAreaOverlays({ doc, svgNS: 'svg', svg, hazStudy, components: comps, boundsFor });
    renderHazAreaOverlays({ doc, svgNS: 'svg', svg, hazStudy, components: comps, boundsFor });
    const region = layer.children[0];
    assert.equal(region.attributes['stroke-dasharray'], '5,3');
    assert.equal(svg.querySelectorAll('.haz-area-overlay').length, 1);
    assert.equal(svg.querySelector('.haz-area-label').textContent, 'Pump Room (Zone 0)');
    assert.equal(svg.querySelectorAll('.haz-area-badge').length, 2);
  });

  it('marks and shades de-energized components', () => {
    const { doc, svg } = diagram();
    const args = { doc, svgNS: 'svg', svg, components, escapeHtml, defaultSize: { width: 80, height: 40 } };
    renderDeEnergizedOverlays({ ...args, energized: new Set(['a']), shade: true });
    const [a, b] = svg.querySelectorAll('g.component');
    assert.equal(a.classes.has('de-energized'), false);
    assert.equal(b.classes.has('de-energized'), true);
    assert.deepEqual(b.children.map(child => [child.attributes.x, child.attributes.width]), [['100', '40']]);
    renderDeEnergizedOverlays({ ...args, energized: new Set(), shade: false });
    assert.equal(svg.querySelectorAll('.de-energized-overlay').length, 0, 'print mode marks without shading');
    assert.equal(a.classes.has('de-energized'), true);
    renderDeEnergizedOverlays({ ...args, energized: new Set(['a', 'b']), shade: true });
    assert.equal(a.classes.has('de-energized'), false);
  });

  it('animates flow arrows only while active', () => {
    const { doc, svg } = diagram();
    const flow = [{ id: 'a', x: 0, y: 0, connections: [{ target: 'b', loading_kW: 100 }] }, { id: 'b', x: 0, y: 100 }];
    const port = comp => ({ x: comp.x, y: comp.y });
    renderFlowArrows({ doc, svgNS: 'svg', svg, active: true, components: flow, portPosition: port });
    const arrow = svg.querySelector('.flow-arrow');
    const motion = arrow.children[0];
    assert.deepEqual([motion.tagName, motion.attributes.dur, motion.attributes.path, motion.attributes.rotate], ['animateMotion', '2s', 'M0,0 L0,100', 'auto']);
    renderFlowArrows({ doc, svgNS: 'svg', svg, active: false, components: flow, portPosition: port });
    assert.equal(svg.querySelectorAll('.flow-arrow').length, 0);
  });

  it('draws the minimap, or hides it', () => {
    const doc = fakeDocument();
    const container = doc.body.appendChild(doc.createElement('div'));
    container.id = 'minimap-container';
    const minimapSvg = container.appendChild(doc.createElementNS('svg', 'svg'));
    minimapSvg.id = 'minimap-svg';
    const scroller = doc.body.appendChild(doc.createElement('div'));
    scroller.classList.add('oneline-canvas-scroll');
    Object.assign(scroller, { scrollLeft: 0, scrollTop: 0, clientWidth: 400, clientHeight: 300 });
    const args = { doc, svgNS: 'svg', components, boundsFor, defaultSize: { width: 80, height: 40 }, zoom: 1, viewport: { minX: 0, minY: 0 } };
    renderMinimap({ ...args, visible: true });
    assert.equal(container.classes.has('hidden'), false);
    assert.equal(minimapSvg.children.length, 3);
    assert.equal(minimapSvg.children[2].classes.has('minimap-viewport'), true);
    renderMinimap({ ...args, visible: false });
    assert.equal(container.classes.has('hidden'), true);
  });

  it('shows the title block with escaped values, or hides it', () => {
    const doc = fakeDocument();
    const scroller = doc.body.appendChild(doc.createElement('div'));
    scroller.classList.add('oneline-canvas-scroll');
    renderTitleBlock({ doc, show: true, fields: { projectName: 'A <b>&</b>' }, escapeHtml });
    const overlay = doc.getElementById('title-block-overlay');
    assert.equal(overlay.parentNode, scroller);
    assert.equal(overlay.style.display, 'block');
    assert.match(overlay.innerHTML, /<td class="tb-val">A &lt;b&gt;&amp;&lt;\/b&gt;<\/td>/);
    renderTitleBlock({ doc, show: false, fields: {}, escapeHtml });
    assert.equal(overlay.style.display, 'none');
  });

  it('draws the alignment guides and distance readout', () => {
    const { doc, svg } = diagram();
    renderAlignmentGuides({ doc, svgNS: 'svg', svg, guides: null });
    assert.equal(svg.querySelectorAll('.alignment-snap-guides').length, 0);
    renderAlignmentGuides({
      doc,
      svgNS: 'svg',
      svg,
      guides: { vertical: { value: 10, min: 0, max: 90 }, horizontal: null, readout: { x: 10, y: 50, dx: 12.4, dy: -3.6 } }
    });
    const group = svg.querySelector('.alignment-snap-guides');
    assert.equal(group.style.pointerEvents, 'none');
    assert.deepEqual(group.children.map(child => child.tagName), ['line', 'text']);
    assert.deepEqual([group.children[0].attributes.x1, group.children[0].attributes.y2], ['10', '90']);
    assert.equal(group.children[1].textContent, 'ΔX 12  ΔY -4');
  });

  it('replaces the alignment guides on each render and removes them when there are none', () => {
    // The guides sit outside the render layer, which render() swaps; they used to pile up during a drag and stay after it.
    const { doc, svg } = diagram();
    const guides = dx => ({ vertical: { value: 10, min: 0, max: 90 }, horizontal: null, readout: { x: 10, y: 50, dx, dy: 0 } });
    renderAlignmentGuides({ doc, svgNS: 'svg', svg, guides: guides(5) });
    renderAlignmentGuides({ doc, svgNS: 'svg', svg, guides: guides(9) });
    const groups = svg.querySelectorAll('.alignment-snap-guides');
    assert.equal(groups.length, 1);
    assert.equal(groups[0].children[1].textContent, 'ΔX 9  ΔY 0');
    renderAlignmentGuides({ doc, svgNS: 'svg', svg, guides: null });
    assert.equal(svg.querySelectorAll('.alignment-snap-guides').length, 0);
  });

  it('flashes one grid snap indicator and fades it', async () => {
    const { doc, svg } = diagram();
    const flash = createSnapIndicator({ doc, svgNS: 'svg' });
    flash(20, 40, 20);
    flash(60, 80, 4);
    const indicators = svg.querySelectorAll('#snap-indicator');
    assert.equal(indicators.length, 1);
    assert.deepEqual([indicators[0].attributes.r, indicators[0].attributes.cx, indicators[0].attributes.cy], ['2', '60', '80']);
    assert.equal(indicators[0].style.opacity, '1');
    await new Promise(resolve => setTimeout(resolve, 260));
    assert.equal(indicators[0].style.opacity, '0');
  });
});
