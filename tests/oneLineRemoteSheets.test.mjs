import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveSelectedConnection, resolveSelectionAfterRemote, sheetsFromRemote } from '../src/one-line/remoteSheets.mjs';

const normalize = component => ({ ...component, normalized: true });

describe('sheetsFromRemote', () => {
  const stored = {
    activeSheet: 1,
    sheets: [
      { name: 'Main', components: [{ id: 'a' }], connections: [{ from: 'a', to: 'b' }], layers: [{ id: 'L1' }], protectionZones: [{ id: 'z1' }] },
      { name: 'MCC', components: [{ id: 'c' }], connections: [], layers: [{ id: 'L2' }], protectionZones: [{ id: 'z2' }], backgroundImage: { url: 'data:image/png;base64,AAAA', opacity: 0.4 } }
    ]
  };

  it('keeps each sheet\'s layers, protection zones and background image', () => {
    const { sheets } = sheetsFromRemote(stored, normalize);
    assert.deepEqual(sheets[0].layers, [{ id: 'L1' }]);
    assert.deepEqual(sheets[0].protectionZones, [{ id: 'z1' }]);
    assert.deepEqual(sheets[1].layers, [{ id: 'L2' }]);
    assert.deepEqual(sheets[1].protectionZones, [{ id: 'z2' }]);
    assert.equal(sheets[1].backgroundImage.opacity, 0.4);
  });

  it('normalizes components, keeps wires, and picks the stored active sheet', () => {
    const result = sheetsFromRemote(stored, normalize);
    assert.equal(result.activeSheet, 1);
    assert.deepEqual(result.sheets[0].components, [{ id: 'a', normalized: true }]);
    assert.deepEqual(result.sheets[0].connections, [{ from: 'a', to: 'b' }]);
  });

  it('names an unnamed sheet and fills in missing lists', () => {
    const { sheets } = sheetsFromRemote({ sheets: [{}, { name: 'B' }] }, normalize);
    assert.deepEqual(sheets.map(sheet => sheet.name), ['Sheet 1', 'B']);
    assert.deepEqual(sheets[0].components, []);
    assert.deepEqual(sheets[0].connections, []);
  });

  it('clamps a bad active sheet and supplies one sheet when there are none', () => {
    assert.equal(sheetsFromRemote({ sheets: [{ name: 'A' }], activeSheet: 5 }, normalize).activeSheet, 0);
    assert.equal(sheetsFromRemote({ sheets: [{ name: 'A' }], activeSheet: -2 }, normalize).activeSheet, 0);
    assert.equal(sheetsFromRemote({ sheets: [{ name: 'A' }], activeSheet: 'x' }, normalize).activeSheet, 0);
    assert.deepEqual(sheetsFromRemote({}, normalize), { sheets: [{ name: 'Sheet 1', components: [], connections: [] }], activeSheet: 0, localSheetFound: true });
  });

  it('does not change what it was given', () => {
    const before = JSON.parse(JSON.stringify(stored));
    sheetsFromRemote(stored, normalize);
    assert.deepEqual(stored, before);
  });

  it('stays on the sheet shown here rather than the collaborator\'s active sheet', () => {
    const result = sheetsFromRemote(stored, normalize, { keep: { index: 0, name: 'Main' } });
    assert.equal(result.activeSheet, 0);
    assert.equal(result.localSheetFound, true);
  });

  it('follows the sheet by name when sheets before it were added or removed', () => {
    const shifted = { activeSheet: 0, sheets: [{ name: 'New' }, { name: 'Main' }, { name: 'MCC' }] };
    assert.deepEqual(sheetsFromRemote(shifted, normalize, { keep: { index: 1, name: 'MCC' } }).activeSheet, 2);
    const renamed = { activeSheet: 0, sheets: [{ name: 'Main' }, { name: 'MCC-1' }] };
    assert.equal(sheetsFromRemote(renamed, normalize, { keep: { index: 1, name: 'MCC' } }).activeSheet, 1, 'a renamed sheet keeps its place');
  });

  it('falls back to the nearest sheet when the one shown here was deleted', () => {
    const result = sheetsFromRemote({ activeSheet: 0, sheets: [{ name: 'Main' }] }, normalize, { keep: { index: 1, name: 'MCC' } });
    assert.equal(result.activeSheet, 0);
    assert.equal(result.localSheetFound, false);
  });
});

describe('resolveSelectionAfterRemote', () => {
  const wire = (target, sourcePort = 0) => ({ target, sourcePort, targetPort: 0 });
  const oldA = { id: 'a', connections: [wire('b'), wire('c', 1)] };
  const oldB = { id: 'b', connections: [] };

  it('re-selects the same components by id and drops the ones a collaborator removed', () => {
    const fresh = [{ id: 'a', connections: [wire('b'), wire('c', 1)] }];
    const result = resolveSelectionAfterRemote({ selection: [oldA, oldB], selected: oldB, selectedConnection: null }, fresh);
    assert.deepEqual(result.selection, [fresh[0]]);
    assert.equal(result.selection[0], fresh[0]);
    assert.equal(result.selected, null);
  });

  it('points a selected wire at the rebuilt component, so Delete removes it from the diagram', () => {
    const fresh = [{ id: 'a', connections: [wire('b'), wire('c', 1)] }];
    const resolved = resolveSelectedConnection({ component: oldA, index: 1 }, fresh);
    assert.equal(resolved.component, fresh[0]);
    assert.equal(resolved.index, 1);
    // What the Delete key does with it:
    resolved.component.connections.splice(resolved.index, 1);
    assert.deepEqual(fresh[0].connections, [wire('b')]);
  });

  it('follows a wire whose index moved and drops one that is gone', () => {
    const moved = [{ id: 'a', connections: [wire('c', 1)] }];
    assert.deepEqual(resolveSelectedConnection({ component: oldA, index: 1 }, moved), { component: moved[0], index: 0 });
    assert.equal(resolveSelectedConnection({ component: oldA, index: 0 }, moved), null, 'the wire to b was removed');
    assert.equal(resolveSelectedConnection({ component: oldA, index: 0 }, []), null, 'the component was removed');
    assert.equal(resolveSelectedConnection(null, moved), null);
  });

  it('keeps a wire the collaborator retargeted in place selected', () => {
    const retargeted = [{ id: 'a', connections: [wire('b'), wire('other', 1)] }];
    assert.deepEqual(resolveSelectedConnection({ component: oldA, index: 1 }, retargeted), { component: retargeted[0], index: 1 });
    const swapped = [{ id: 'a', connections: [wire('c', 1), wire('b')] }];
    assert.deepEqual(resolveSelectedConnection({ component: oldA, index: 1 }, swapped), { component: swapped[0], index: 0 }, 'a reordered wire is still followed');
  });
});
