import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildVirtualNodeEntries } from '../src/one-line/virtualNodeModel.mjs';

describe('One-Line virtual nodes', () => {
  const bus = { id: 'bus', connections: [{ target: 'n1' }, { target: 'load' }, null, { target: '' }] };
  const load = { id: 'load', connections: [{ target: 'n1', cable: { tag: 'C-1' } }] };

  it('lists connection targets that no component has', () => {
    const nodes = buildVirtualNodeEntries([bus, load], []);
    assert.equal(nodes.length, 1);
    const [node] = nodes;
    assert.deepEqual(
      { id: node.id, label: node.label, type: node.type, category: node.category, isVirtualNode: node.isVirtualNode },
      { id: 'n1', label: 'n1', type: 'nodes', category: 'nodes', isVirtualNode: true }
    );
    assert.deepEqual(node.inbound.map(entry => entry.sourceId), ['bus', 'load']);
    assert.equal(node.inbound[1].sourceComponent, load);
    assert.equal(node.inbound[1].connection, load.connections[0]);
    assert.deepEqual(node.outbound, []);
  });

  it('adds sheet-level connections in both directions', () => {
    const nodes = buildVirtualNodeEntries([bus, load], [
      { from: 'n2', to: 'load' },
      { from: 'bus', to: 'n3' },
      { from: 'n2', to: 'n3' },
      null
    ]);
    const byId = new Map(nodes.map(node => [node.id, node]));
    assert.deepEqual([...byId.keys()], ['n1', 'n2', 'n3']);
    assert.deepEqual(byId.get('n2').outbound.map(entry => [entry.targetId, entry.targetComponent?.id ?? null]), [['load', 'load'], ['n3', null]]);
    assert.deepEqual(byId.get('n3').inbound.map(entry => [entry.sourceId, entry.sourceComponent?.id ?? null]), [['bus', 'bus'], ['n2', null]]);
  });

  it('returns nothing when every endpoint is a component', () => {
    assert.deepEqual(buildVirtualNodeEntries([{ id: 'a', connections: [{ target: 'b' }] }, { id: 'b' }, null], null), []);
  });
});
