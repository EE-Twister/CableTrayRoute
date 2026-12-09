import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sheetsFromRemote } from '../src/one-line/remoteSheets.mjs';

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
    assert.deepEqual(sheetsFromRemote({}, normalize), { sheets: [{ name: 'Sheet 1', components: [], connections: [] }], activeSheet: 0 });
  });

  it('does not change what it was given', () => {
    const before = JSON.parse(JSON.stringify(stored));
    sheetsFromRemote(stored, normalize);
    assert.deepEqual(stored, before);
  });
});
