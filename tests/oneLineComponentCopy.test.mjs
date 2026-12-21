import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cloneComponentForCopy, copyComponentsWithWires } from '../src/one-line/componentCopy.mjs';
import { createEntityIdFactory } from '../src/one-line/entityIds.mjs';

const linked = () => ({
  id: 'nA', type: 'equipment', subtype: 'switchboard', label: 'SWBD-1', x: 100, y: 120, rating: 800, description: 'Main switchboard',
  ref: 'EQ-1', tag: 'SWBD-1', entityId: 'eq-1', equipmentRef: 'EQ-1', loadRef: 'L-1', panelRef: 'P-1', cableRef: 'C-9',
  scheduleLinks: { equipment: 'EQ-1' }, projectEntity: { id: 'eq-1' }, orphanedEntityId: 'eq-0', referenceStatus: 'orphaned',
  props: { tag: 'SWBD-1', voltage: 480 },
  connections: [{
    target: 'nB', sourcePort: 0, targetPort: 1, circuitId: 'c-1', projectCircuit: { id: 'c-1' }, orphanedCircuitId: 'c-0',
    cable_tag: 'C-1', tag: 'C-1', cable: { id: 'c-1', tag: 'C-1', cable_id: 'c-1', cableId: 'c-1', conductor_size: '500 kcmil', length_ft: 60 }
  }]
});

describe('cloneComponentForCopy', () => {
  it('places the copy at a new id and offset position', () => {
    const copy = cloneComponentForCopy(linked(), { id: 'n2', offset: 20 });
    assert.deepEqual([copy.id, copy.x, copy.y], ['n2', 120, 140]);
  });

  it('drops the schedule identity, so the copy is its own row rather than a second end of the original', () => {
    const copy = cloneComponentForCopy(linked(), { id: 'n2', offset: 20 });
    ['ref', 'tag', 'entityId', 'equipmentRef', 'loadRef', 'panelRef', 'cableRef', 'scheduleLinks', 'projectEntity', 'orphanedEntityId', 'referenceStatus']
      .forEach(field => assert.equal(field in copy, false, field));
    assert.equal('tag' in copy.props, false);
  });

  it('keeps what makes it the same kind of equipment', () => {
    const copy = cloneComponentForCopy(linked(), { id: 'n2', offset: 20 });
    assert.deepEqual([copy.type, copy.subtype, copy.label, copy.rating, copy.description, copy.props.voltage], ['equipment', 'switchboard', 'SWBD-1', 800, 'Main switchboard', 480]);
  });

  it('copies a wire as a new circuit with the same cable spec', () => {
    const [wire] = cloneComponentForCopy(linked(), { id: 'n2', offset: 20 }).connections;
    ['circuitId', 'projectCircuit', 'orphanedCircuitId', 'cable_tag', 'tag'].forEach(field => assert.equal(field in wire, false, field));
    assert.deepEqual(wire.cable, { conductor_size: '500 kcmil', length_ft: 60 });
    assert.deepEqual([wire.target, wire.sourcePort, wire.targetPort], ['nB', 0, 1]);
  });

  it('shares nothing with the source and leaves it unchanged', () => {
    const source = linked();
    const copy = cloneComponentForCopy(source, { id: 'n2', offset: 20 });
    copy.connections[0].cable.length_ft = 1;
    copy.props.voltage = 1;
    assert.deepEqual(source, linked());
  });

  it('copes with a component that has no connections or props', () => {
    const copy = cloneComponentForCopy({ id: 'x', x: 0, y: 0 }, { id: 'y', offset: 10 });
    assert.deepEqual(copy, { id: 'y', x: 10, y: 10, connections: [] });
  });
});

describe('copyComponentsWithWires', () => {
  const wired = () => [
    { id: 'a', label: 'A', x: 0, y: 0, connections: [{ target: 'b', sourcePort: 0 }, { target: 'outside' }] },
    { id: 'b', label: 'B', x: 10, y: 0, connections: [] }
  ];

  it('gives every copy its own id even when the clock does not move', () => {
    const makeId = createEntityIdFactory({ now: () => 1700000000000 });
    const first = copyComponentsWithWires(wired(), { makeId, offset: 20 });
    const second = copyComponentsWithWires(wired(), { makeId, offset: 20 });
    const ids = [...first, ...second].map(copy => copy.id);
    assert.equal(new Set(ids).size, 4, ids.join(', '));
  });

  it('skips ids the diagram already holds', () => {
    const taken = new Set();
    const probe = createEntityIdFactory({ now: () => 5 });
    taken.add(probe('n'));
    const makeId = createEntityIdFactory({ now: () => 5, hasId: id => taken.has(id) });
    assert.equal(taken.has(makeId('n')), false);
  });

  it('moves wires between the copies to the copies and drops wires to anything left behind', () => {
    let next = 0;
    const copies = copyComponentsWithWires(wired(), { makeId: () => `c${++next}`, offset: 20, label: copy => { copy.label += '-COPY'; } });
    assert.deepEqual(copies.map(copy => [copy.id, copy.label, copy.x]), [['c1', 'A-COPY', 20], ['c2', 'B-COPY', 30]]);
    assert.deepEqual(copies[0].connections, [{ target: 'c2', sourcePort: 0 }]);
  });
});
