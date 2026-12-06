import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { arrangeDuctbankSampleLayout, ductbankSampleIdentity } from '../src/one-line/ductbankSampleLayoutModel.mjs';

const helpers = () => ({
  compWidth: 80,
  compHeight: 40,
  applyGeometry: comp => { comp.geometryApplied = true; },
  defaultRotation: () => 0,
  alignTopLeft: (comp, x, y) => { comp.x = x; comp.y = y; },
  nearestPorts: () => [1, 0]
});

describe('ductbank sample layout', () => {
  it('recognises sample components by any of their names', () => {
    assert.equal(ductbankSampleIdentity({ id: 'n1', label: 'Pad XFMR T-2', ref: 'EQ-7' }), '||eq7|n1|padxfmrt2');
    assert.equal(ductbankSampleIdentity(null), '||||');
  });

  it('places the switches and transformers, puts the rest in a row and re-ports the wires', () => {
    const components = [
      { id: 'sw1', label: 'Substation SW1', type: 'switch', connections: [{ target: 't2', dir: 'h', mid: 4 }] },
      { id: 't2', label: 'Pad XFMR T2', type: 'transformer', width: 60, height: 80, connections: [] },
      { id: 'u', label: 'Utility', type: 'utility_source', connections: [{ target: 'sw1' }] },
      { id: 'note', type: 'annotation', connections: [] }
    ];
    assert.equal(arrangeDuctbankSampleLayout(components, helpers()), true);
    const [sw1, t2, utility, note] = components;
    assert.deepEqual([sw1.x, sw1.y], [250, 80]);
    assert.deepEqual([t2.x, t2.y], [80, 360]);
    assert.deepEqual(t2.ports, [{ x: 30, y: 0 }, { x: 30, y: 80 }]);
    assert.deepEqual([utility.x, utility.y], [80, 640], 'anything else goes in the bottom row');
    assert.deepEqual(utility.ports, [{ x: 40, y: 40 }]);
    assert.equal(note.x, undefined, 'annotations are left alone');
    assert.deepEqual(sw1.connections[0], { target: 't2', sourcePort: 1, targetPort: 0 });
    assert.ok([sw1, t2, utility].every(comp => comp.geometryApplied && comp.rotation === 0 && comp.rotationManual === false));
  });

  it('does nothing without components to lay out', () => {
    assert.equal(arrangeDuctbankSampleLayout([{ type: 'dimension' }], helpers()), false);
  });
});
