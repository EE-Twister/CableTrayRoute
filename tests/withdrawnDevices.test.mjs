/** A withdrawn library device is not offered for new work, and a project that uses it keeps it. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decodeProtectiveDeviceIndex } from '../src/protectiveDevices/catalogLoader.mjs';
import { deviceLabel, offeredDevices } from '../src/protectiveDevices/withdrawnDevices.mjs';
import { compatibleProtectiveDevices } from '../src/one-line/protectiveDeviceCompatibility.mjs';
import { describeCurveSource } from '../analysis/tcc/curveSourceModel.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8'));
const ID = 'siemens_3va_125';
const index = decodeProtectiveDeviceIndex(read('protectiveDeviceIndex'));
const withdrawn = read('protectiveDevices').filter(device => device.withdrawn);
assert.ok(withdrawn.some(device => device.id === ID));
// The pickers read the index, so it must name the same devices as the library.
assert.deepEqual(index.filter(device => device.withdrawn).map(device => device.id), withdrawn.map(device => device.id));

const ids = list => list.map(device => device.id);
assert.deepEqual(offeredDevices(index).length, index.length - withdrawn.length);
assert.ok(!ids(offeredDevices(index)).includes(ID));
assert.ok(ids(offeredDevices(index, [ID])).includes(ID), 'a project that uses it keeps it');

const breaker = { type: 'breaker', subtype: 'lv_cb', voltage: 480 };
assert.ok(!ids(compatibleProtectiveDevices(index, breaker)).includes(ID));
assert.ok(ids(compatibleProtectiveDevices(index, breaker)).includes('abb_tmax_160'));
for (const [id, component] of [
  ['mv_fuse_65e', { type: 'fuse', voltage: 13800 }],
  ['sample_mv_breaker_1200', { type: 'breaker', subtype: 'mv_cb', voltage: 13800 }],
]) {
  assert.ok(!ids(compatibleProtectiveDevices(index, component)).includes(id), `${id} is not offered`);
  assert.ok(ids(compatibleProtectiveDevices(index, { ...component, tccId: id })).includes(id), `${id} is kept`);
}
const kept = compatibleProtectiveDevices(index, { ...breaker, tccId: ID }).find(device => device.id === ID);
assert.equal(kept.name, 'Siemens 3VA 125A (not offered for new work)');
assert.equal(deviceLabel({ id: 'a', name: 'A' }), 'A');

// Its record, and the warning that its curve has no source, stay.
assert.equal(describeCurveSource(withdrawn.find(device => device.id === ID)).published, false);
console.log('Withdrawn device tests passed');
