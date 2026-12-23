import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  LABEL_GAP,
  boxesOverlap,
  labelBoxAt,
  labelLeader,
  layoutRenderedConnectionLabels,
  placeConnectionLabels
} from '../src/one-line/connectionLabelLayout.mjs';
import { routeConnection } from '../src/one-line/connectionRouting.mjs';

const segmentsOf = points => points.slice(1).map((second, index) => [points[index], second]);

/** Shortest distance between a box and a line made of level and upright parts. */
function distanceToLine(box, points) {
  return Math.min(...segmentsOf(points).map(([first, second]) => {
    const dx = Math.max(Math.min(first.x, second.x) - box.right, box.left - Math.max(first.x, second.x), 0);
    const dy = Math.max(Math.min(first.y, second.y) - box.bottom, box.top - Math.max(first.y, second.y), 0);
    return Math.hypot(dx, dy);
  }));
}

/** The Core sample's One-Line as the page draws it: 80 by 40 symbols, name below, connected top to bottom. */
function coreSampleDrawing() {
  const sample = JSON.parse(readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));
  const components = sample.oneLine.sheets[0].components;
  const isBus = component => component.type === 'bus';
  const size = component => ({ w: component.width || 80, h: component.height || 40 });
  const port = (component, end) => {
    const { w, h } = size(component);
    return { x: component.x + w / 2, y: component.y + (isBus(component) ? h / 2 : end === 'out' ? h : 0) };
  };
  const obstacles = components.flatMap(component => {
    const { w, h } = size(component);
    const nameWidth = component.label.length * 13 * 0.58;
    const middle = component.x + w / 2;
    const above = isBus(component) || component.type === 'source';
    const nameTop = above ? component.y - 22 : component.y + h + 4;
    return [
      { left: component.x, right: component.x + w, top: component.y, bottom: component.y + h },
      { left: middle - nameWidth / 2, right: middle + nameWidth / 2, top: nameTop, bottom: nameTop + 17 }
    ];
  });
  const connections = components.flatMap(source => (source.connections || []).map(connection => {
    const target = components.find(component => component.id === connection.target);
    const points = routeConnection(source, target, { ...connection }, {
      portPosition: component => port(component, component === source ? 'out' : 'in'),
      portDirection: component => (component === source ? 'bottom' : 'top'),
      isBusComponent: isBus
    });
    return { tag: connection.cable?.tag || '', points };
  }));
  return { components, connections, obstacles, isBus, size };
}

describe('One-Line cable names', () => {
  it('treats touching edges as clear and honors padding', () => {
    const first = { left: 0, top: 0, right: 10, bottom: 10 };
    const second = { left: 10, top: 0, right: 20, bottom: 10 };
    assert.equal(boxesOverlap(first, second), false);
    assert.equal(boxesOverlap(first, second, 1), true);
  });

  it('puts every name of the Core sample beside its own line and no other', () => {
    const { connections, obstacles } = coreSampleDrawing();
    const named = connections.filter(connection => connection.tag);
    assert.ok(named.length >= 11);
    const labels = named.map(({ tag, points }) => ({ points, width: tag.length * 7, height: 15 }));
    const places = placeConnectionLabels({ labels, lines: connections.map(item => item.points), obstacles });
    const boxes = places.map((place, index) => labelBoxAt(place, labels[index]));
    named.forEach(({ tag, points }, index) => {
      assert.ok(!places[index].away, `${tag} stands beside its line`);
      const own = distanceToLine(boxes[index], points);
      assert.ok(own <= LABEL_GAP, `${tag} is ${own} from its line`);
      connections.filter(other => other.points !== points).forEach(other => {
        assert.ok(distanceToLine(boxes[index], other.points) > 0, `${tag} is not on the line of ${other.tag || 'a device'}`);
      });
      boxes.forEach((box, other) => assert.ok(other === index || !boxesOverlap(box, boxes[index]), `${tag} clear of ${named[other].tag}`));
    });
  });

  it('draws no Core sample feeder through a bus it is not connected to', () => {
    const { components, connections, isBus, size } = coreSampleDrawing();
    components.filter(isBus).forEach(bus => {
      const { w, h } = size(bus);
      const busBox = { left: bus.x, right: bus.x + w, top: bus.y, bottom: bus.y + h };
      connections.forEach(({ tag, points }) => segmentsOf(points).forEach(([first, second]) => {
        const through = first.x === second.x && first.x > busBox.left && first.x < busBox.right
          && Math.min(first.y, second.y) < busBox.top && Math.max(first.y, second.y) > busBox.bottom;
        assert.ok(!through, `${tag || 'a line'} crosses ${bus.label}`);
      }));
    });
  });

  it('slides a name along its line, or to the other side, before it leaves the line', () => {
    const points = [{ x: 0, y: 0 }, { x: 0, y: 100 }];
    const size = { points, width: 60, height: 14 };
    const [first] = placeConnectionLabels({ labels: [size], lines: [points] });
    assert.deepEqual(first, { x: LABEL_GAP, y: 50, textAnchor: 'start' });
    const [left] = placeConnectionLabels({ labels: [size], lines: [points], obstacles: [{ left: 5, right: 90, top: -20, bottom: 120 }] });
    assert.deepEqual(left, { x: -LABEL_GAP, y: 50, textAnchor: 'end' });
    const [along] = placeConnectionLabels({ labels: [size], lines: [points], obstacles: [{ left: -90, right: 90, top: 20, bottom: 70 }] });
    assert.equal(Math.abs(along.x), LABEL_GAP);
    assert.ok(along.y > 70 && along.y <= 100);
  });

  it('marks a name that found no place on its line, so it gets a leader', () => {
    const points = [{ x: 0, y: 0 }, { x: 0, y: 30 }];
    const size = { points, width: 60, height: 14 };
    const [place] = placeConnectionLabels({ labels: [size], lines: [points], obstacles: [{ left: -70, right: 70, top: -5, bottom: 35 }] });
    assert.equal(place.away, true);
    const leader = labelLeader(place, size, points);
    assert.deepEqual(leader.to, { x: 0, y: 15 });
  });

  it('places the drawn names in diagram units at any zoom and draws the leader', () => {
    const run = scale => {
      const element = (box, attributes = {}) => ({
        attributes,
        getAttribute: name => attributes[name] ?? null,
        setAttribute: (name, value) => { attributes[name] = value; },
        getBoundingClientRect: () => Object.fromEntries(Object.entries(box).map(([side, value]) => [side, value * scale + 40]))
      });
      const children = [];
      const label = element({ left: 0, right: 60, top: 0, bottom: 14 }, { fill: '#111827' });
      layoutRenderedConnectionLabels({
        doc: { createElementNS: (_ns, tagName) => ({ tagName, attributes: {}, style: {}, classList: { add() {} }, setAttribute(name, value) { this.attributes[name] = value; } }) },
        svgNS: 'svg',
        svg: { getScreenCTM: () => ({ a: scale, d: scale, e: 40, f: 40 }) },
        surface: { insertBefore: child => children.push(child) },
        placements: [{ label, points: [{ x: 0, y: 0 }, { x: 0, y: 30 }] }],
        obstacleElements: [element({ left: -70, right: 70, top: -5, bottom: 35 })]
      });
      return { x: label.attributes.x, y: label.attributes.y, leaders: children.length, to: children[0]?.attributes.y2 };
    };
    assert.equal(run(1).leaders, 1);
    assert.equal(run(1).to, '15');
    assert.deepEqual(run(0.5), run(1));
    assert.deepEqual(run(2.5), run(1));
  });

  it('places a thousand names quickly', () => {
    const labels = Array.from({ length: 1000 }, (_, i) => {
      const x = (i % 16) * 100;
      const y = Math.floor(i / 16) * 40;
      return { points: [{ x, y }, { x, y: y + 36 }], width: 80, height: 14 };
    });
    const started = Date.now();
    placeConnectionLabels({ labels, lines: labels.map(label => label.points) });
    assert.ok(Date.now() - started < 1500);
  });
});
