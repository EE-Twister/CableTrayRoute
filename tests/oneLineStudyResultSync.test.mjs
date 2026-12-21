import assert from 'node:assert/strict';
import { applyStoredStudyResults, syncStoredStudyResults } from '../src/one-line/studyResultSync.mjs';
import { createDiagramHistoryController } from '../src/one-line/historyController.mjs';

const editor = () => [{ name: 'S1', components: [
  { id: 'B1', type: 'bus', x: 10, voltage_mag: 0.97, shortCircuit: { threePhaseKA: 9 }, connections: [{ target: 'B2', sourcePort: 0, loading_amps: 50 }] },
  { id: 'B2', type: 'bus', x: 20, connections: [] }
] }];
const stored = () => ({ sheets: [{ components: [
  { id: 'B1', x: 999, voltage_mag: 0.88, voltage_kv: 0.42, connections: [{ target: 'B2', sourcePort: 0, loading_amps: 70, voltage_drop_pct: 1.5 }] },
  { id: 'B2', x: 999, voltage_mag: 0.9, connections: [] }
] }] });

assert.deepEqual((() => { const s = editor(); applyStoredStudyResults(s, stored()); return s[0].components[0].voltage_mag; })(), 0.88);

{
  const sheets = editor();
  applyStoredStudyResults(sheets, stored());
  const [b1, b2] = sheets[0].components;
  assert.equal(b1.voltage_kv, 0.42, 'new result fields arrive');
  assert.equal(b2.voltage_mag, 0.9);
  assert.equal(b1.shortCircuit, undefined, 'a result the stored diagram no longer has is cleared');
  assert.equal(b1.connections[0].loading_amps, 70);
  assert.equal(b1.connections[0].voltage_drop_pct, 1.5);
  assert.equal(b1.x, 10, 'editing state such as position is left alone');
  assert.equal(b2.x, 20);
}
{
  const sheets = editor();
  applyStoredStudyResults(sheets, { sheets: [] });
  assert.equal(sheets[0].components[0].voltage_mag, 0.97, 'no stored sheet means nothing changes');
  applyStoredStudyResults(sheets, null);
  applyStoredStudyResults(null, stored());
}
{
  const sheets = editor();
  const s = stored();
  applyStoredStudyResults(sheets, s);
  sheets[0].components[0].voltage_mag = 5;
  assert.equal(s.sheets[0].components[0].voltage_mag, 0.88, 'editor copy is independent of the store');
}
{
  // A move, then a study run: undoing the move must not put the old results back.
  const sheets = editor();
  let components = sheets[0].components;
  const history = createDiagramHistoryController({
    captureSnapshot: () => ({ components }),
    applySnapshot: snapshot => { components = snapshot.components; sheets[0].components = components; }
  });
  history.reset();
  components[1].x = 40;
  history.push('Moved B2');
  syncStoredStudyResults(sheets, stored(), history);
  components[0].x = 30;
  history.push('Moved B1');
  history.undo();
  assert.equal(components[0].voltage_mag, 0.88, 'undo keeps the new run\'s results');
  assert.equal(components[0].x, 10);
  assert.equal(components[1].x, 40);
  syncStoredStudyResults(sheets, stored(), null);
}
console.log('oneLineStudyResultSync tests passed');
