import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ARC_FLASH_DANGER_CAL_CM2, arcFlashBadgeContent, arcFlashBadgeTitle } from '../src/one-line/arcFlashBadgeModel.mjs';
import { ARC_FLASH_BADGE, renderArcFlashBadges } from '../src/one-line/arcFlashBadgeView.mjs';

class FakeNode {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attributes = {};
    this.textContent = '';
    this.removed = false;
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); return node; }
  remove() { this.removed = true; }
  querySelectorAll() { return []; }
  findAll(tag) { return this.children.flatMap(c => [...(c.tagName === tag ? [c] : []), ...c.findAll(tag)]); }
}

const doc = { createElementNS: (_ns, tag) => new FakeNode(tag) };

describe('Arc flash badge model', () => {
  it('uses WARNING below the danger energy and DANGER at or above it', () => {
    const warning = arcFlashBadgeContent({ incidentEnergy: ARC_FLASH_DANGER_CAL_CM2 - 0.01 }, true);
    const danger = arcFlashBadgeContent({ incidentEnergy: ARC_FLASH_DANGER_CAL_CM2 }, true);
    assert.deepEqual([warning.signalWord, warning.bannerColor], ['WARNING', '#f57c00']);
    assert.deepEqual([danger.signalWord, danger.bannerColor], ['DANGER', '#b91c1c']);
  });

  it('words the energy, arc rating, boundary and timing lines', () => {
    const content = arcFlashBadgeContent({
      incidentEnergy: 8.456, minimumArcRatingCalCm2: 12, boundary: 912.4, clearingTime: 0.2, workingDistance: 455.6
    }, true);
    assert.equal(content.ieText, 'IE: 8.46 cal/cm²');
    assert.equal(content.ppeText, 'Arc rating ≥ 12.00');
    assert.equal(content.boundaryText, 'AFB: 912 mm');
    assert.equal(content.timingText, 'Clear: 0.200 s @ 456 mm');
  });

  it('falls back when values are missing or implausible', () => {
    const bare = arcFlashBadgeContent({ incidentEnergy: 1 }, true);
    assert.equal(bare.ppeText, 'IE method');
    assert.equal(bare.boundaryText, 'AFB: not available');
    assert.equal(bare.timingText, 'Clearing time: not available');
    assert.equal(arcFlashBadgeContent({ incidentEnergy: 1, boundary: 900 }, false).boundaryText, 'AFB: invalid, check units');
    assert.equal(arcFlashBadgeContent({ incidentEnergy: 1, clearingTime: 0.5 }, true).timingText, 'Clear: 0.500 s');
    assert.equal(arcFlashBadgeContent({ incidentEnergy: 1, boundary: 0 }, true).boundaryText, 'AFB: not available');
  });

  it('titles the badge with its provenance', () => {
    assert.equal(arcFlashBadgeTitle({ status: 'current', approval: 'approved', scenario: 'default' }), 'Arc-flash result: current; approved; scenario default');
  });
});

describe('Arc flash badge view', () => {
  const provenance = { status: 'current', approval: 'draft', scenario: 'S1' };
  function draw(svg, overrides = {}) {
    renderArcFlashBadges({
      doc,
      svg,
      components: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      results: { a: { incidentEnergy: 5 }, b: { incidentEnergy: NaN }, c: { incidentEnergy: 45, boundary: 800 } },
      boundsFor: component => (component.id === 'a' ? { left: 100, right: 160, top: 200 } : { left: 0, right: 40, top: 100 }),
      isPlausible: result => result.boundary !== 800,
      provenance,
      ...overrides
    });
    return svg;
  }

  it('draws one badge per component with a finite incident energy', () => {
    const svg = draw(new FakeNode('svg'));
    const badges = svg.children;
    assert.equal(badges.length, 2);
    assert.equal(badges[0].attributes.class, ARC_FLASH_BADGE.className);
    assert.equal(badges[0].attributes['pointer-events'], 'none');
    const height = ARC_FLASH_BADGE.bannerHeight + ARC_FLASH_BADGE.bodyHeight;
    assert.equal(badges[0].attributes.transform, `translate(${130 - ARC_FLASH_BADGE.width / 2},${200 - height - ARC_FLASH_BADGE.gap})`);
  });

  it('draws the banner, signal word, four lines and a title', () => {
    const badge = draw(new FakeNode('svg')).children[1];
    const rects = badge.findAll('rect');
    assert.equal(rects.length, 2);
    assert.equal(rects[1].attributes.fill, '#b91c1c');
    const texts = badge.findAll('text').map(t => t.textContent);
    assert.deepEqual(texts, ['DANGER', 'IE method', 'IE: 45.00 cal/cm²', 'AFB: invalid, check units', 'Clearing time: not available']);
    assert.equal(badge.findAll('title')[0].textContent, 'Arc-flash result: current; draft; scenario S1');
  });

  it('removes the badges it drew earlier', () => {
    const stale = new FakeNode('g');
    const svg = new FakeNode('svg');
    svg.querySelectorAll = selector => (selector === '.af-label-badge' ? [stale] : []);
    draw(svg);
    assert.equal(stale.removed, true);
  });
});
