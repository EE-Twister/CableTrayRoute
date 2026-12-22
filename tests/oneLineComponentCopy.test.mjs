import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cloneComponentForCopy, componentsToCopy, copyComponentsWithWires } from '../src/one-line/componentCopy.mjs';
import { validateSheetLinks } from '../src/one-line/sheetLinks.mjs';
import { joinSheetLinks } from '../analysis/sheetLinkJoin.mjs';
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

describe('Copies of things that hold on to other components', () => {
  const makeIds = () => { let next = 0; return () => `copy${next += 1}`; };
  const link = (id, subtype, linkId = 'FEEDER', connections = []) => ({ id, type: 'sheet_link', subtype, x: 0, y: 0, link_id: linkId, props: { link_id: linkId, linked_sheet: 'Other' }, connections });

  // Review 3, item 120
  it('leaves an off-page pair joined when one half is pasted', () => {
    const out = link('out', 'sheet_link_link_source');
    const into = link('in', 'sheet_link_link_target', 'FEEDER', [{ target: 'load' }]);
    const sheets = [{ name: 'A', components: [{ id: 'src', type: 'bus', connections: [{ target: 'out' }] }, out] }, { name: 'B', components: [into, { id: 'load', type: 'load', connections: [] }] }];
    const all = sheets.flatMap(sheet => sheet.components);
    const makeId = makeIds();
    const [first] = copyComponentsWithWires([out], { makeId, offset: 20, existing: all });
    const [second] = copyComponentsWithWires([out], { makeId, offset: 20, existing: [...all, first] });
    assert.deepEqual([first.props.link_id, first.link_id, second.props.link_id], ['FEEDER-copy', 'FEEDER-copy', 'FEEDER-copy2']);
    assert.equal(out.props.link_id, 'FEEDER');
    const joined = joinSheetLinks([...all, first, second]).components;
    assert.equal(joined.find(comp => comp.id === 'src').connections[0].target, 'load', 'the original circuit still runs through');
    sheets[0].components.push(first);
    assert.deepEqual(validateSheetLinks(sheets).map(issue => [issue.component, issue.message]), [['copy1', 'No matching paired connector for link_id "FEEDER-copy"']]);
  });

  it('keeps an Out and an In copied together as a pair of their own', () => {
    const pair = [link('out', 'link_source'), link('in', 'link_target')];
    const copies = copyComponentsWithWires(pair, { makeId: makeIds(), offset: 20, existing: pair });
    assert.deepEqual(copies.map(copy => copy.props.link_id), ['FEEDER-copy', 'FEEDER-copy']);
    const [blank] = copyComponentsWithWires([link('x', 'link_source', '')], { makeId: makeIds(), offset: 20 });
    assert.equal(blank.props.link_id, '');
  });

  it('does not number a second subsystem pin or point a copied symbol at the original sheet', () => {
    const [pin, block] = copyComponentsWithWires([
      { id: 'p', type: 'subsystem', subtype: 'subsystem_pin', x: 0, y: 0, props: { subsystem_id: 's', pin: 1 } },
      { id: 's', type: 'subsystem', subtype: 'subsystem_block', x: 0, y: 0, props: { sheet: 'MCC-1', notes: 'n' } }
    ], { makeId: makeIds(), offset: 20 });
    assert.deepEqual([pin.props, block.props], [{ pin: 1 }, { notes: 'n' }]);
  });

  it('gives a pasted cable symbol its own schedule tag', () => {
    const copy = cloneComponentForCopy({ id: 'c', type: 'cable', label: 'C-1', x: 0, y: 0, cable: { tag: 'C-1', conductor_size: '4/0 AWG' } }, { id: 'c2', offset: 20 });
    assert.deepEqual(copy.cable, { conductor_size: '4/0 AWG' });
  });

  // Review 2, lower risk: pasting a group
  it('copies a group with its members', () => {
    const sheet = [
      { id: 'a', x: 0, y: 0, connections: [{ target: 'b' }] }, { id: 'b', x: 50, y: 0, connections: [{ target: 'z' }] }, { id: 'z', x: 90, y: 0 },
      { id: 'g', type: 'group', subtype: 'group', x: -8, y: -8, memberIds: ['a', 'b', 'gone'], connections: [] }
    ];
    const sources = componentsToCopy([sheet[3]], sheet);
    assert.deepEqual(sources.map(item => item.id), ['a', 'b', 'g']);
    assert.deepEqual(componentsToCopy([sheet[3], sheet[0]], sheet).map(item => item.id), ['a', 'b', 'g'], 'a member picked as well is taken once');
    const [a, b, group] = copyComponentsWithWires(sources, { makeId: makeIds(), offset: 20 });
    assert.deepEqual(group.memberIds, [a.id, b.id]);
    assert.deepEqual([a.connections, b.connections], [[{ target: b.id }], []]);
    assert.deepEqual(sheet[3].memberIds, ['a', 'b', 'gone']);
  });
});
