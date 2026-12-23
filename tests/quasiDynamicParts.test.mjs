/** The run in parts gives what the run in one go gives, tells how far it is, and stops when asked. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinDailyProfile, runQuasiDynamic, runQuasiDynamicInParts } from '../analysis/quasiDynamic.mjs';

const model = {
  buses: [
    { id: 'S', busType: 'slack', baseKV: 0.48, connections: [{ target: 'L', componentId: 'C', componentType: 'cable', impedance: { r: 0.02, x: 0.01 } }] },
    { id: 'L', baseKV: 0.48, load: { kw: 100, kvar: 40 }, connections: [] },
  ],
  branches: [],
};
const year = Array.from({ length: 60 }, () => builtinDailyProfile()).flat().map((step, hour) => ({ ...step, hour }));
/** A clock that jumps 60 ms for each look, so that every step ends a part. */
const withFastClock = async run => {
  const now = Date.now;
  let at = 0;
  Date.now = () => (at += 60);
  try { return await run(); } finally { Date.now = now; }
};

test('the same result, step by step', async () => {
  const heard = [];
  const whole = runQuasiDynamic(model, year, { baseMVA: 100 });
  const parts = await withFastClock(() => runQuasiDynamicInParts(model, year, { baseMVA: 100 }, { progress: (done, total) => heard.push([done, total]), pause: async () => {} }));
  assert.deepEqual(parts, whole);
  assert.deepEqual(heard[0], [1, 1440]);
  assert.deepEqual(heard.at(-1), [1440, 1440]);
});

test('it stops at the next part, with no result', async () => {
  let done = 0;
  const result = await withFastClock(() => runQuasiDynamicInParts(model, year, { baseMVA: 100 }, { progress: count => { done = count; }, stopped: () => done >= 5, pause: async () => {} }));
  assert.equal(result, null);
  assert.equal(done, 5);
});

test('a wrong profile is said as before', async () => {
  assert.throws(() => runQuasiDynamic(model, []), /non-empty array/);
  await assert.rejects(runQuasiDynamicInParts(model, []), /non-empty array/);
});
