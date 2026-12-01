import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUTO_LAYOUT,
  applyBusCentricLayout,
  arrangedMessage,
  branchCenterX,
  buildTopologyLevels,
  busWidthFor,
  childOffsets,
  chooseMainBus,
  gridSlot,
  levelGroups,
  overflowSlot
} from '../src/one-line/autoLayoutModel.mjs';

const isSourceComponent = comp => comp.type === 'utility_source';
const isBusComponent = comp => comp.type === 'bus';
const sortKey = comp => comp.tag || comp.id;
const comp = (id, type, targets = [], extra = {}) => ({ id, type, connections: targets.map(target => ({ target })), ...extra });

function layoutDeps(log = []) {
  return {
    isBusComponent,
    isSourceComponent,
    sortKey,
    placeBus: (bus, box) => {
      bus.width = box.width;
      bus.height = bus.height || AUTO_LAYOUT.bus.defaultHeight;
      bus.x = box.x;
      bus.y = box.y;
      log.push(['bus', bus.id, box]);
    },
    place: (item, left, top) => {
      item.x = left;
      item.y = top;
      log.push([item.id, left, top]);
    }
  };
}

describe('One-Line auto layout levels', () => {
  it('ranks components by their longest path from a source', () => {
    const items = [
      comp('u', 'utility_source', ['bus']),
      comp('bus', 'bus', ['m1', 'xf']),
      comp('xf', 'transformer', ['m1']),
      comp('m1', 'motor')
    ];
    assert.deepEqual([...buildTopologyLevels(items, isSourceComponent)], [['u', 0], ['bus', 1], ['m1', 3], ['xf', 2]]);
  });

  it('stacks unreachable components four to a level', () => {
    const items = ['a', 'b', 'c', 'd', 'e'].map(id => comp(id, 'load'));
    items.forEach((item, idx) => { item.connections = [{ target: items[(idx + 1) % items.length].id }]; });
    const level = buildTopologyLevels(items, isSourceComponent);
    assert.deepEqual([...level.values()], [0, 0, 0, 0, 1]);
  });

  it('finishes when a loop is reachable from a source', () => {
    const items = [
      comp('u', 'utility_source', ['bus']),
      comp('bus', 'bus', ['tie']),
      comp('tie', 'breaker', ['bus'])
    ];
    const level = buildTopologyLevels(items, isSourceComponent);
    assert.equal(level.get('u'), 0);
    assert.ok(level.get('bus') < items.length);
    assert.ok(level.get('tie') < items.length);
  });

  it('groups levels in order and sorts each by tag', () => {
    const items = [comp('b', 'load', [], { tag: 'Z' }), comp('a', 'load', [], { tag: 'A' }), comp('c', 'load')];
    const level = new Map([['a', 1], ['b', 1], ['c', 0]]);
    assert.deepEqual(levelGroups(items, level, sortKey).map(group => group.map(item => item.id)), [['c'], ['a', 'b']]);
    assert.deepEqual(gridSlot(0, 0), { x: 180, y: 120 });
    assert.deepEqual(gridSlot(2, 1), { x: 370, y: 400 });
  });
});

describe('One-Line bus-centric layout', () => {
  it('sizes and spaces branches along the bus', () => {
    assert.equal(busWidthFor(0, 0), 380);
    assert.equal(busWidthFor(1, 4), 680);
    assert.equal(branchCenterX(140, 400, 0, 1), 340);
    assert.deepEqual(childOffsets(1), [0]);
    assert.deepEqual(childOffsets(3), [-100, 0, 100]);
    assert.deepEqual(overflowSlot(140, 400, 190, 4), { centerX: 140 + 400 + 170 + 150, y: 308 });
  });

  it('centers on the busiest bus', () => {
    const small = comp('b1', 'bus', ['x']);
    const big = comp('b2', 'bus', ['x', 'y']);
    const targets = [small, big, comp('x', 'load'), comp('y', 'load')];
    assert.equal(chooseMainBus([small, big], targets), big);
    assert.equal(chooseMainBus([], targets), null);
  });

  it('places sources above the bus, loads below, and their children fanned out', () => {
    const targets = [
      comp('bus', 'bus', ['m1', 'p1']),
      comp('gen', 'generator', ['bus'], { tag: 'A-GEN' }),
      comp('u', 'utility_source', ['bus'], { tag: 'Z-UTIL' }),
      comp('m1', 'motor'),
      comp('p1', 'panel', ['l1', 'l2']),
      comp('l1', 'load'),
      comp('l2', 'load'),
      comp('stray', 'load')
    ];
    const log = [];
    assert.equal(applyBusCentricLayout(targets, layoutDeps(log)), true);
    const byId = Object.fromEntries(targets.map(item => [item.id, item]));
    assert.deepEqual(log[0], ['bus', 'bus', { x: 140, y: 190, width: 380 }]);
    assert.deepEqual([log[1][0], log[2][0]], ['u', 'gen'], 'sources come first above the bus');
    assert.equal(byId.u.y, 72 - 40);
    assert.equal(byId.m1.y, 190 + 118);
    assert.equal(byId.l1.y, byId.p1.y + 40 + 118);
    assert.equal(byId.l2.x - byId.l1.x, 100);
    assert.equal(byId.stray.x, 140 + 380 + 170 - 40);
    assert.equal(byId.stray.y, 190);
  });

  it('does nothing without a bus', () => {
    const log = [];
    assert.equal(applyBusCentricLayout([comp('a', 'load')], layoutDeps(log)), false);
    assert.equal(log.length, 0);
    assert.equal(arrangedMessage(1), 'Arranged 1 item from source to load');
    assert.equal(arrangedMessage(3), 'Arranged 3 items from source to load');
  });
});
