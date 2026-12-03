import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import {
  generateMultiSupplyDesign,
  prefixPanelIdentities,
  tieIdFor
} from '../analysis/designSynthesisMultiSupply.mjs';

const sample = JSON.parse(fs.readFileSync(new URL('../samples/design-synthesis-industrial.json', import.meta.url), 'utf8'));

/** A small service from the industrial sample, with identities made unique by `key`. */
function service(key, { loads = 5, faultKa = 20 } = {}) {
  const input = structuredClone(sample);
  input.supply = { ...input.supply, id: `SWGR-${key}`, tag: `SWGR-${key}`, availableFaultCurrentKA: faultKa, capacityKva: 1500 };
  input.equipment = input.equipment.slice(0, loads).map(item => ({ ...item, id: `${key}-${item.id}`, tag: `${key}-${item.tag}` }));
  input.corridors.nodes.forEach(node => { node.id = `${key}-${node.id}`; });
  input.corridors.edges.forEach(edge => { edge.id = `${key}-${edge.id}`; edge.from = `${key}-${edge.from}`; edge.to = `${key}-${edge.to}`; });
  return { key, name: `Area ${key}`, utility: `Utility ${key}`, input };
}

describe('Multi-supply design', () => {
  it('gives each service its own panel range', () => {
    const renamed = prefixPanelIdentities({ id: 'DP-01', panelId: 'dp-02', cable: 'F-DP-03', other: 'P-101' }, 'B');
    assert.deepEqual(renamed, { id: 'DP-B01', panelId: 'dp-b02', cable: 'F-DP-B03', other: 'P-101' });
  });

  it('merges two services into one project with a normally-open tie', () => {
    const design = generateMultiSupplyDesign({ areas: [service('A'), service('B')] });
    assert.equal(design.status, 'proposal', JSON.stringify(design.issues));
    assert.deepEqual(design.tieIds, ['TIE-AB']);
    assert.equal(design.canonical.loads.length, 10);
    const sheet = design.oneLine.sheets[0];
    assert.equal(sheet.connections.length, design.canonical.cables.length * 3 + design.canonical.panels.length + 2 + 2 * design.proposals.length, 'three links per feeder, a main per panel, the tie connections, and a main and a bus link per service');
    const tie = sheet.components.find(component => component.id === 'TIE-AB');
    assert.equal(tie.props.normally_open, true);
    for (const collection of ['equipment', 'panels', 'loads', 'cables', 'trays', 'conduits']) {
      const ids = design.canonical[collection].map(record => record.id);
      assert.equal(new Set(ids).size, ids.length, `${collection} identities are unique`);
    }
    assert.ok(design.canonical.panels.every(panel => /^DP-[AB]\d+$/.test(panel.id)));
  });

  it('chains a tie between each pair of neighbouring services', () => {
    const design = generateMultiSupplyDesign({ areas: [service('A', { loads: 3 }), service('B', { loads: 3 }), service('D', { loads: 3 })] });
    assert.equal(design.status, 'proposal', JSON.stringify(design.issues));
    assert.deepEqual(design.tieIds, [tieIdFor('A', 'B'), tieIdFor('B', 'D')]);
    const components = new Map(design.oneLine.sheets[0].components.map(component => [component.id, component]));
    const ys = ['SWGR-A', 'TIE-AB', 'SWGR-B', 'TIE-BD', 'SWGR-D'].map(id => components.get(id).y);
    assert.deepEqual([...ys].sort((a, b) => a - b), ys, 'services and ties run top to bottom');
  });

  it('draws each service as a tree: panels beneath the service, loads beneath their panel', () => {
    const design = generateMultiSupplyDesign({ areas: [service('A', { loads: 8 })] });
    assert.equal(design.status, 'proposal', JSON.stringify(design.issues));
    assert.deepEqual(design.tieIds, []);
    const components = design.oneLine.sheets[0].components;
    const byId = new Map(components.map(component => [component.id, component]));
    const source = byId.get('SWGR-A');
    for (const panel of design.canonical.panels) {
      const drawn = byId.get(panel.id);
      assert.ok(drawn.y > source.y);
      for (const loadId of panel.loadIds) {
        const load = byId.get(loadId);
        assert.ok(load.y > drawn.y);
      }
    }
    const loadXs = design.canonical.loads.map(load => byId.get(load.id).x);
    assert.equal(new Set(loadXs).size, loadXs.length, 'no two loads share a column');
  });

  it('blocks with a specific issue instead of throwing', () => {
    assert.equal(generateMultiSupplyDesign({ areas: [] }).status, 'blocked');
    const duplicate = generateMultiSupplyDesign({ areas: [service('A', { loads: 2 }), service('a', { loads: 2 })] });
    assert.equal(duplicate.status, 'blocked');
    assert.ok(duplicate.issues.some(item => item.code === 'DUPLICATE_SERVICE_KEY'));
    const badKey = generateMultiSupplyDesign({ areas: [{ ...service('A', { loads: 2 }), key: '1 bad' }] });
    assert.ok(badKey.issues.some(item => item.code === 'INVALID_SERVICE_KEY'));
    const invalid = service('B', { loads: 2 });
    invalid.input.equipment[0].kw = -5;
    const blocked = generateMultiSupplyDesign({ areas: [service('A', { loads: 2 }), invalid] });
    assert.equal(blocked.status, 'blocked');
    assert.ok(blocked.issues.some(item => item.area === 'B' && item.code === 'INVALID_LOAD_KW'), JSON.stringify(blocked.issues));
  });
});
