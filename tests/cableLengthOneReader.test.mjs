/**
 * Every page reads a cable's length the same way. The gallery sample holds each length twice (`length` and
 * `length_ft`), and the Cable Schedule edits only `length`: Load Flow, Short Circuit and Arc Flash went on
 * using the old copy, and called the result current.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cableLengthFt, drawnSymbolLengthFt, withoutReplacedLengths } from '../utils/cableLength.mjs';
import { mergeScheduleRows } from '../src/cable-schedule/scheduleEditCommit.mjs';
import { createCableScheduleResolver } from '../analysis/drawnCableImpedance.mjs';
import { evaluateCable } from '../analysis/voltageDropStudy.mjs';
import { isCableScheduleReady } from '../analysis/scheduleWorkflow.mjs';
import { buildFrequencyScanProjectInputs } from '../analysis/frequencyScanProjectInputs.mjs';
import { resolveProjectScope } from '../analysis/projectIntegration.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const near = (actual, expected, tolerance, label) => assert.ok(
  Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`
);

it('takes the length the Cable Schedule edits, then the copies, in their own units', () => {
  assert.equal(cableLengthFt({ length: '300', length_ft: 95, lengthFt: 95, length_m: 28.956 }), 300);
  assert.equal(cableLengthFt({ length: '', length_ft: 95 }), 95);
  assert.equal(cableLengthFt({ length: null, lengthFt: '95' }), 95);
  // 1 ft = 0.3048 m: 30 m = 98.425 ft; 0.03 km is the same.
  near(cableLengthFt({ length: 30, length_unit: 'm', length_ft: 10 }), 98.4252, 1e-4, 'metres named by a unit field');
  near(cableLengthFt({ length: '30 m' }), 98.4252, 1e-4, 'metres named in the text');
  near(cableLengthFt({ length: '30 m.' }), 98.4252, 1e-4, 'metres written with a full stop');
  near(cableLengthFt({ length_m: 30 }), 98.4252, 1e-4, 'length_m');
  near(cableLengthFt({ length_km: 0.03 }), 98.4252, 1e-4, 'length_km');
  assert.equal(cableLengthFt({ length: '1,200' }), 1200);
  assert.equal(cableLengthFt({ length: -5 }), 0);
  assert.equal(cableLengthFt({}), 0);
  assert.equal(cableLengthFt(null), 0);
  // The property dialog of a drawn symbol edits length_ft.
  assert.equal(drawnSymbolLengthFt({ length_ft: 300, length: 95 }), 300);
  assert.equal(drawnSymbolLengthFt({ length: { value: 3 } }), 0);
});

it('drops the old copies once a length is typed again, and only then', () => {
  const stored = [{ id: 'a', tag: 'A', length: 95, length_ft: 95, length_m: 28.956 }, { id: 'b', tag: 'B', length_ft: 50 }];
  const rows = mergeScheduleRows([{ id: 'a', tag: 'A', length: '' }, { id: 'b', tag: 'B2', length: '' }], stored);
  assert.equal(cableLengthFt(rows[0]), 0, 'a cleared length stays cleared');
  assert.equal(cableLengthFt(rows[1]), 50, 'a length held only as length_ft survives an edit of another cell');
  const same = { length: '95', length_ft: 95 };
  assert.equal(withoutReplacedLengths({ length: 95, length_ft: 95 }, same), same);
});

it('gives every reader of one record the same length', () => {
  const cable = {
    id: 'c1', tag: 'C-1', from_tag: 'A', to_tag: 'B', conductor_size: '1/0 AWG', conductor_material: 'Copper', raceway_material: 'PVC',
    length: '300', length_ft: 95, operating_voltage: 480, est_load: 26.3, phases: 3, conductors: 3, r_ohm_per_kft: 0.12, x_ohm_per_kft: 0.044,
  };
  assert.equal(evaluateCable(cable).lengthFt, 300);
  assert.equal(isCableScheduleReady(cable), true);
  assert.equal(resolveProjectScope('circuit:c1', { cables: [cable] }).lengthFt, 300);
  assert.equal(buildFrequencyScanProjectInputs({}, {}, [cable]).inputs.cables[0].lengthKft, 0.3);
  // 0.12 + j0.044 ohm per 1000 ft x 300 ft = 0.036 + j0.0132 ohm.
  const linked = createCableScheduleResolver([cable]).segment({ type: 'cable', scheduleLinks: { cable: 'C-1' } });
  near(linked.impedance.r, 0.036, 1e-9, 'R');
  near(linked.impedance.x, 0.0132, 1e-9, 'X');
});

it('carries the pump cable of the gallery sample from #4 at 95 ft to 1/0 at 300 ft into the studies', async () => {
  const store = await openCoreSample();
  const { runShortCircuitStudy } = await import('../studies/shortCircuit.js');
  const { runLoadFlowStudy } = await import('../studies/loadFlow.js');
  const { runArcFlashStudy } = await import('../studies/arcFlash.js');
  const tag = 'CBL-MCC-PMP-101';
  const edit = change => store.setCables(mergeScheduleRows(store.getCables().map(cable => (cable.tag === tag ? { ...cable, ...change } : cable)), store.getCables()));
  const pumpDropPct = result => 100 * (result.buses.find(bus => bus.id === 'comp-mcc-101').Vm - result.buses.find(bus => bus.id === 'comp-pmp-101~terminals').Vm);
  const run = async () => {
    const fault = await runShortCircuitStudy({});
    const flow = runLoadFlowStudy({ baseMVA: 100, balanced: true });
    const arc = await runArcFlashStudy();
    return { kA: fault['comp-pmp-101'].threePhaseKA, drop: pumpDropPct(flow), cal: arc['comp-pmp-101'].incidentEnergy };
  };
  assert.equal(store.getCables().find(cable => cable.tag === tag).length_ft, 95, 'the sample holds the length twice');

  const before = await run();
  near(before.kA, 7.24, 0.005, 'fault at the pump, #4 at 95 ft');
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'current');

  edit({ conductor_size: '1/0 AWG', length: '300' });
  for (const key of ['shortCircuit', 'loadFlow', 'arcFlash']) {
    assert.equal(store.getStudyAssessment(key).freshness, 'stale', `${key} is out of date after the edit`);
  }
  const after = await run();
  // NEC Table 9, 1/0 copper in PVC: 0.12 + j0.044 ohm per 1000 ft, so 36 + j13.2 mohm for 300 ft.
  // The fault path to MCC-101 is 480 V / (sqrt(3) x 16.9 kA) = 16.4 mohm, nearly all reactance. In series:
  // between |36 + j(13.2 + 16.4)| = 46.6 and 38.3 + 16.4 = 54.7 mohm, so 5.1 to 5.9 kA. The old length gave 11.02 kA.
  near(after.kA, 5.84, 0.02, 'fault at the pump, 1/0 at 300 ft');
  // The pump draws 18.6 kW / 0.92 = 20.2 kW, 28.8 A at 477 V and 0.85 power factor.
  // sqrt(3) x 28.8 A x (36 x 0.85 + 13.2 x 0.53) mohm = 1.87 V, 0.39% of 480 V, the same as Voltage Drop gives.
  near(after.drop, 0.39, 0.02, 'load flow drop on the pump cable');
  assert.ok(after.cal < before.cal, `a lower fault at the same time gives less energy: ${before.cal} to ${after.cal}`);
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'current');

  edit({ length: '150' });
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'stale', 'a new length alone makes the studies out of date');
  assert.equal(store.getStudyAssessment('loadFlow').freshness, 'stale');
  near((await run()).drop, 0.195, 0.01, 'half the length, half the drop');
});
