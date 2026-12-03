import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TREE_LAYOUT, applyTreeLayout, shouldUseTreeLayout } from '../src/one-line/treeLayoutModel.mjs';

const isSourceComponent = comp => comp.type === 'utility_source';
const isBusComponent = comp => comp.type === 'bus';
const sortKey = comp => comp.tag || comp.id;
const comp = (id, type, targets = [], extra = {}) => ({ id, type, tag: id, connections: targets.map(target => ({ target })), ...extra });

function arrange(items) {
  const deps = {
    isBusComponent, isSourceComponent, sortKey,
    placeBus: (bus, box) => { bus.x = box.x; bus.y = box.y; bus.width = box.width; bus.height = bus.height || TREE_LAYOUT.busHeight; },
    place: (c, left, top) => { c.x = left; c.y = top; }
  };
  const result = applyTreeLayout(items, deps);
  return { result, byId: new Map(items.map(c => [c.id, c])) };
}
const centerX = c => c.x + (c.width || TREE_LAYOUT.defaultWidth) / 2;

describe('One-line tree layout', () => {
  const plant = () => [
    comp('U1', 'utility_source', ['SWBD']),
    comp('SWBD', 'bus', ['DP-1', 'DP-2']),
    comp('DP-1', 'bus', ['L1', 'L2', 'L3']),
    comp('DP-2', 'bus', ['L4']),
    comp('L1', 'load'), comp('L2', 'load'), comp('L3', 'load'), comp('L4', 'load')
  ];

  it('is used only when a diagram has two or more buses', () => {
    assert.equal(shouldUseTreeLayout(plant(), isBusComponent), true);
    assert.equal(shouldUseTreeLayout([comp('U', 'utility_source', ['B']), comp('B', 'bus')], isBusComponent), false);
  });

  it('hangs every component beneath its feeder, level by level', () => {
    const { result, byId } = arrange(plant());
    assert.equal(result, true);
    assert.ok(byId.get('U1').y < byId.get('SWBD').y);
    assert.ok(byId.get('SWBD').y < byId.get('DP-1').y);
    assert.equal(byId.get('DP-1').y, byId.get('DP-2').y);
    assert.ok(byId.get('DP-1').y < byId.get('L1').y);
    assert.equal(byId.get('L1').y, byId.get('L4').y);
  });

  it('spans each bus over the columns of what it feeds and centres its parent on it', () => {
    const { byId } = arrange(plant());
    const [l1, l2, l3] = ['L1', 'L2', 'L3'].map(id => byId.get(id));
    const dp1 = byId.get('DP-1');
    assert.ok(dp1.x <= centerX(l1) && dp1.x + dp1.width >= centerX(l3), 'DP-1 covers its loads');
    assert.ok(centerX(l1) < centerX(l2) && centerX(l2) < centerX(l3));
    assert.ok(Math.abs((dp1.x + dp1.width / 2) - centerX(l2)) < 1, 'DP-1 is centred over its middle load');
    const swbd = byId.get('SWBD');
    assert.ok(Math.abs((swbd.x + swbd.width / 2) - (centerX(dp1) + centerX(byId.get('DP-2'))) / 2) < 1);
    assert.ok(Math.abs(centerX(byId.get('U1')) - (swbd.x + swbd.width / 2)) < 1, 'the source sits above the service bus');
  });

  it('never overlaps columns on a row', () => {
    const items = plant();
    for (let i = 5; i < 30; i++) items.find(c => c.id === 'DP-2').connections.push({ target: `X${i}` }), items.push(comp(`X${i}`, 'load'));
    const { byId } = arrange(items);
    const loads = [...byId.values()].filter(c => c.type === 'load').sort((a, b) => a.x - b.x);
    for (let i = 1; i < loads.length; i++) assert.ok(loads[i].x >= loads[i - 1].x + TREE_LAYOUT.defaultWidth, `${loads[i].id} clears ${loads[i - 1].id}`);
  });

  it('keeps a tie to an already placed bus out of the tree and separates two services', () => {
    const items = [
      comp('U1', 'utility_source', ['A']), comp('U2', 'utility_source', ['B']),
      comp('A', 'bus', ['LA', 'B']), comp('B', 'bus', ['LB']),
      comp('LA', 'load'), comp('LB', 'load')
    ];
    const { byId } = arrange(items);
    assert.ok(byId.get('B').y > byId.get('U2').y);
    assert.ok(byId.get('LA').x < byId.get('LB').x || byId.get('LB').x < byId.get('LA').x);
    assert.equal(arrange([]).result, false);
  });

  it('places a loop with no source rather than dropping it', () => {
    const { byId } = arrange([comp('P', 'bus', ['Q']), comp('Q', 'bus', ['P'])]);
    assert.ok(Number.isFinite(byId.get('P').x) && Number.isFinite(byId.get('Q').x));
  });
});
