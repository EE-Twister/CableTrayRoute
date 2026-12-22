/**
 * IEC 60287 rates a project cable with the power cables that share its tray, conduit or ductbank, and doesn't
 * rate one without a size. It used to take every tray cable as alone, and a missing size as 1.5 mm².
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { powerCablesTogether } from '../analysis/cableGroupCount.mjs';
import { buildCableThermalProjectInputs, resolveProjectScope } from '../analysis/projectIntegration.mjs';
import { calcAmpacity } from '../analysis/iec60287.mjs';

const power = (id, extra = {}) => ({
  id, tag: id.toUpperCase(), cable_type: 'Power', conductor_size: '500 kcmil', conductor_material: 'Copper', conductors: 3,
  insulation_type: 'XHHW-2', operating_voltage: 480, cable_rating: 600, length: 100, raceway_ids: ['TR-1'], ...extra,
});
const nine = Array.from({ length: 9 }, (_, index) => power(`c${index + 1}`));
const project = cables => ({ cables, trays: [{ tray_id: 'TR-1' }, { tray_id: 'TR-2' }], projectMeta: { maxAmbientTempC: 40 } });
const inputsFor = (id, data) => buildCableThermalProjectInputs(resolveProjectScope(`circuit:${id}`, data), data);
const rate = inputs => calcAmpacity({ ...inputs, insulThickMm: 1.7, outerSheathMm: 3, armoured: false, conduitOD_mm: 0, interpolateResistance: true }).I_rated;

it('counts the power cables that share the tray and rates the cable with them', () => {
  const alone = inputsFor('c1', project(nine.slice(0, 1)));
  const grouped = inputsFor('c1', project(nine));
  assert.equal(alone.inputs.nCables, 1);
  assert.equal(alone.groupNote, 'No other power cable is assigned to TR-1.');
  assert.equal(grouped.inputs.nCables, 9);
  assert.match(grouped.groupNote, /^9 power cables are assigned to TR-1, this one included\./);
  assert.equal(grouped.bindings.nCables.sourceLabel, 'Cables in TR-1');
  // Flat spaced table: 0.70 for six cables and 0.03 less for each one more, so 0.70 - 3 x 0.03 = 0.61.
  const ratio = rate(grouped.inputs) / rate(alone.inputs);
  assert.ok(Math.abs(ratio - 0.61) < 0.001, `9 cables rate at 0.61 of one alone, got ${ratio}`);
});

it('counts parallel runs, leaves control cables out, and takes the fullest raceway', () => {
  const cables = [
    power('c1', { parallel_count: 3, raceway_ids: ['TR-1', 'TR-2'] }),
    power('c2', { raceway_ids: [], route_preference: 'tr-1' }),
    power('c3', { raceway_ids: 'TR-2, TR-9' }),
    power('c4', { raceway_ids: ['TR-2'], parallel_count: 2 }),
    power('c5', { cable_type: 'Control' }),
    power('c6', { raceway_ids: ['TR-9'] }),
  ];
  // TR-1: 3 runs of c1 + c2 = 4, with one control cable beside them. TR-2: 3 + c3 + 2 runs of c4 = 6.
  assert.deepEqual(powerCablesTogether(cables[0], cables), { count: 6, raceway: 'TR-2', leftOut: 0 });
  assert.deepEqual(powerCablesTogether(cables[1], cables), { count: 4, raceway: 'tr-1', leftOut: 1 });
  assert.match(inputsFor('c2', project(cables)).groupNote, /1 control or signal cable is not counted/);
  assert.match(inputsFor('c1', project(cables)).groupNote, /the 3 parallel runs of this one included/);
});

it('counts a conduit by itself and a ductbank with all its conduits', () => {
  const cables = [power('c1', { raceway_ids: ['C-1'] }), power('c2', { raceway_ids: ['C-1'] }), power('c3', { raceway_ids: ['C-2'] })];
  assert.equal(inputsFor('c1', { cables, conduits: [{ conduit_id: 'C-1' }, { conduit_id: 'C-2' }] }).inputs.nCables, 2);
  const bank = inputsFor('c1', { cables, ductbanks: [{ ductbank_id: 'DB-1', conduits: [{ conduit_id: 'C-1' }, { conduit_id: 'C-2' }] }] });
  assert.equal(bank.inputs.nCables, 3);
  assert.match(bank.groupNote, /DB-1/);
});

it('says so when a cable has no raceway, and keeps a count from the study basis', () => {
  const loose = inputsFor('c1', project([power('c1', { raceway_ids: [] }), ...nine.slice(1)]));
  assert.equal(loose.inputs.nCables, 1);
  assert.match(loose.groupNote, /no raceway in the Cable Schedule/);
  assert.equal(inputsFor('c1', { ...project(nine), sampleStudyInputs: { iec60287: { nCables: 4 } } }).inputs.nCables, 4);
});

it('leaves a missing or unreadable size blank, and does not rate it', () => {
  for (const conductor_size of ['', 'TBD']) {
    const model = inputsFor('c1', project([power('c1', { conductor_size })]));
    assert.equal(model.inputs.sizeMm2, null);
    assert.match(model.sizeNote, /^C1 has no conductor size/);
    assert.throws(() => rate(model.inputs));
  }
});
