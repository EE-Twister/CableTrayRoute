/**
 * Tests for src/roomPlacement.mjs: room positions stay out of the plant coordinates.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { equipmentListPatch, possiblyOverwrittenCoordinates } from '../src/roomPlacement.mjs';
import { buildMinimalDesignAutomation } from '../analysis/workflowAutomation.mjs';

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log('  ✓', name); } catch (err) { console.error('  ✗', name, err.message || err); process.exitCode = 1; }
}

const list = () => [
  { tag: 'SWGR-1', x: '0', y: '0', width: '4', depth: '2', height: '7', baseElevation: '0', facing: 'south' },
  { tag: 'MCC-1', x: '400', y: '0', width: '4', depth: '2', height: '7', baseElevation: '0', facing: 'south' },
];
const block = over => ({ id: 'b', name: 'MCC-1', listTag: 'MCC-1', width: 4, depth: 2, height: 7, baseElevation: 0, lineup: '', facing: 'south', x: 1, y: 1, ...over });
const cableLength = equipment => buildMinimalDesignAutomation({
  equipment, loads: [{ tag: 'MCC-1', source: 'SWGR-1', kw: 50, voltage: '480', phases: '3', powerFactor: 0.9 }],
  cables: [], panels: [], trays: [], conduits: [], ductbanks: [], oneLine: { sheets: [] },
}).next.cables.find(cable => (cable.to_tag || cable.to) === 'MCC-1').length;

describe('placing equipment in a room', () => {
  it('leaves plant coordinates, and the cable length measured from them, alone', () => {
    // 400 ft apart plus 10% routing allowance = 440 ft.
    const equipment = list();
    assert.equal(cableLength(equipment), 440);
    Object.assign(equipment[1], equipmentListPatch(block({ x: 2.3, y: 0 }), block({ x: 0, y: 0 })));
    assert.equal(cableLength(equipment), 440);
    // What the page used to write: room X 2.3 ft over plant X 400 ft. 2.3 x 1.1 = 2.5 ft.
    assert.equal(cableLength([list()[0], { ...list()[1], x: '2.3', y: '0' }]), 2.5);
  });

  it('writes back only what the action changed, never a position', () => {
    assert.deepEqual(equipmentListPatch(block({ x: 9, y: 9 }), block()), {}, 'a move changes nothing in the list');
    assert.deepEqual(equipmentListPatch(block({ width: 6.254 }), block()), { width: '6.25' });
    assert.deepEqual(equipmentListPatch(block({ lineup: 'A', facing: 'east' }), block()), { lineup: 'A', facing: 'east' });
    assert.deepEqual(equipmentListPatch(block({ lineup: '' }), block({ lineup: 'A' })), { lineup: '' });
  });

  it('is the only way the page writes to the Equipment List', () => {
    const page = readFileSync(new URL('../src/pages/equipmentarrangements.js', import.meta.url), 'utf8');
    const writes = page.match(/dataStore\.(updateEquipment|setEquipment|addEquipment)\([^;]*;/g);
    assert.deepEqual(writes, ['dataStore.updateEquipment(idx, patch);']);
  });
});

describe('finding coordinates an earlier version may have overwritten', () => {
  const room = { width: 30, depth: 20 };
  const arrangements = equipment => [{ name: 'MCC Room A', room, equipment }];

  it('names an item whose plant coordinates equal its room position, as it was rounded', () => {
    const found = possiblyOverwrittenCoordinates(arrangements([block({ x: 2.3049, y: 1 })]), [{ tag: 'MCC-1', x: '2.3', y: '1' }]);
    assert.deepEqual(found, [{ tag: 'MCC-1', arrangement: 'MCC Room A', x: 2.3, y: 1, match: 'same' }]);
  });
  it('names an item moved back by Undo, which left the later position in the list', () => {
    assert.equal(possiblyOverwrittenCoordinates(arrangements([block()]), [{ tag: 'MCC-1', x: '12', y: '5' }])[0].match, 'inside');
  });
  it('does not name an untouched item, a blank one or a custom block, and changes nothing', () => {
    const equipment = Object.freeze([Object.freeze({ tag: 'MCC-1', x: '400', y: '0' })]);
    assert.deepEqual(possiblyOverwrittenCoordinates(arrangements([block()]), equipment), []);
    assert.deepEqual(possiblyOverwrittenCoordinates(arrangements([block({ x: 0, y: 0 })]), [{ tag: 'MCC-1', x: '', y: '' }]), []);
    assert.deepEqual(possiblyOverwrittenCoordinates(arrangements([block({ listTag: undefined })]), [{ tag: 'MCC-1', x: '1', y: '1' }]), []);
  });
});
