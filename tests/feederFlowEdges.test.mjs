/** Places where two rounds of corrections met, and one of them read the other's numbers wrongly. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cableLoadFlow } from '../analysis/loadFlowPlaces.mjs';
import { runLoadFlow } from '../analysis/loadFlow.js';
import { buildLoadFlowModel } from '../analysis/loadFlowModel.js';
import { runDRC } from '../analysis/designRuleChecker.mjs';
import { spectrumWarnings, parseSpectrum, unreadSpectrumParts } from '../analysis/harmonicSpectrum.mjs';
import { placesBehindOpenDevices } from '../analysis/openDevicePlaces.mjs';

const utility = (id, mva = 500) => ({ id, label: id, type: 'utility_source', subtype: 'utility_source', thevenin_mva: mva, xr_ratio: 10, voltage: 480, connections: [{ target: 'SWGR' }] });
const bus = (id, ...targets) => ({ id, label: id, type: 'bus', subtype: 'Bus', voltage: 480, connections: targets });
const load = (kw, pf) => ({ id: 'load', label: 'LOAD', type: 'static_load', subtype: 'static_load', kw, pf, voltage: 480, connections: [] });
const feeder = { tag: 'F1', from_tag: 'SWGR', to_tag: 'MCC', length: 100, conductor_size: '500 kcmil', conductor_material: 'copper', conductors: 3, phases: 3, operating_voltage: 480, cable_type: 'Power' };
const solve = components => {
  const model = buildLoadFlowModel({ sheets: [{ components }] }, { cables: [feeder] });
  return { model, result: runLoadFlow(model) };
};

test('what the solver leaves on a branch that carries nothing is no feeder current', () => {
  const amps = 1.15e-14;
  const result = { buses: [{ id: 'MCC', baseKV: 0.48, Pd: 0, Qd: 0 }], lines: [{ id: 'F1', from: 'MCC', to: 'X', amps, fromPowerKW: 9e-15, toPowerKW: 9e-15 }] };
  assert.equal(cableLoadFlow(feeder, result, { volts: 480 }), null);
});

test('a feeder does not carry the kvar that a capacitor bank gives at its far end', () => {
  const bank = { id: 'bank', label: 'BANK', type: 'shunt_capacitor_bank', subtype: 'shunt_capacitor_bank', rated_kvar: 200, rated_kv: 0.48, voltage: 480, connections: [] };
  const { result } = solve([utility('UTIL'), bus('SWGR', { target: 'MCC', cable: { tag: 'F1' } }), bus('MCC', { target: 'load' }, { target: 'bank' }), load(200, 0.7), bank]);
  // 200 kW and 204 - 200 = about 4 kvar: 200 / (1.732 x 0.48) = 240.6 A. With the 204 kvar it was 343.7 A.
  const { amps } = cableLoadFlow(feeder, result, { volts: 480 });
  assert.ok(Math.abs(amps - 241) < 2, `${amps} A`);
  assert.ok(Math.abs(amps - result.lines[0].amps) < 2, 'as Load Flow has it on the cable itself');
});

test('two utilities on one bus are counted together, so none of them is said to give nothing', () => {
  const { model } = solve([utility('UTIL-1', 20), utility('UTIL-2', 20), bus('SWGR', { target: 'load' }), load(800, 0.8)]);
  assert.equal(Math.round(model.buses[0].gridSource.faultMVA), 40);
  assert.equal(model.unusedSources, undefined);
  assert.ok(!model.warnings.some(text => /nothing from/.test(text)));
});

test('DRC-09 counts the conductors of the conduit that DRC-10 fills, however the cable names it', () => {
  const ductbanks = ['DB-1', 'DB-2'].map(tag => ({ tag, ductbank_id: tag, conduits: [{ conduit_id: 'C1', type: 'RMC', trade_size: '4' }] }));
  const cables = ['A', 'B', 'C', 'D'].map(tag => ({ tag, cable_type: 'Power', conductors: 3, conductor_size: '#1 AWG', conductor_material: 'Copper', insulation_type: 'THHN', insulation_rating: 90, ambient_temp: 30, ocpd_rating: 125, est_load: 100, operating_voltage: 480, phases: 3, cable_od: 1.2, raceway_ids: ['DB-1', 'C1'] }));
  const found = runDRC({ cables, conduits: [], ductbanks, trays: [] }).findings.find(({ ruleId, location }) => ruleId === 'DRC-09' && location === 'A');
  // 12 conductors: 145 A x 0.5 = 72.5 A.
  assert.match(found.message, /72\.5 A ampacity after correction for 12 current-carrying conductors in conduit DB-1-C1/);
});

test('an order between two others is counted, so the study does not say that it was left out', () => {
  const typed = '5:20, 7:14, 5.5:3';
  assert.deepEqual(parseSpectrum(typed), { 5: 20, 5.5: 3, 7: 14 });
  assert.deepEqual(spectrumWarnings(parseSpectrum(typed), typed), []);
  assert.deepEqual(unreadSpectrumParts(typed), ['5.5:3'], 'a form still asks for a whole order');
});

test('a UPS with no rating behind an open breaker has no supply', () => {
  const drawn = [{ ...utility('UTIL'), connections: [{ target: 'cb' }] }, { id: 'cb', type: 'breaker', state: 'open', connections: [{ target: 'ups' }] }, { id: 'ups', type: 'ups', connections: [{ target: 'panel' }] }, { id: 'panel', type: 'panel', connections: [] }];
  assert.deepEqual([...placesBehindOpenDevices(drawn).keys()].sort(), ['panel', 'ups']);
  assert.equal(placesBehindOpenDevices(drawn.map(comp => (comp.id === 'ups' ? { ...comp, kva: 500 } : comp))).size, 0);
});
