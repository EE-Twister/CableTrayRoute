import assert from 'node:assert/strict';
import {
  buildOpfProjectInputs,
  buildVoltageStabilityProjectInputs,
} from '../analysis/advancedStudyProjectInputs.mjs';
import { buildLoadFlowModel } from '../analysis/loadFlowModel.js';
import { runLoadFlow } from '../analysis/loadFlow.js';
import { buildPVCurve } from '../analysis/voltageStability.mjs';
import { buildFrequencyScanProjectInputs } from '../analysis/frequencyScanProjectInputs.mjs';
import { buildTransientStabilityProjectInputs } from '../analysis/transientStabilityProjectInputs.mjs';

const oneLine = {
  sheets: [{
    components: [
      { id: 'B1', type: 'bus', busType: 'slack', baseKV: 13.8 },
      { id: 'B2', type: 'bus', busType: 'PQ', baseKV: 13.8 },
      {
        id: 'F1',
        type: 'cable',
        impedance: { r: 0.08, x: 0.12 },
        connections: [{ target: 'B1' }, { target: 'B2' }],
      },
      {
        id: 'L1',
        type: 'load',
        load: { p: 1200, q: 400 },
        connections: [{ target: 'B2' }],
      },
      {
        id: 'G1',
        type: 'generator',
        props: {
          tag: 'GEN-1',
          kw: 2000,
          min_kw: 200,
          max_kw: 2000,
          h_constant_s: 4,
          cost_b: 18,
          cost_c: 0.004,
        },
        connections: [{ target: 'B1' }],
      },
    ],
  }],
};

const voltage = buildVoltageStabilityProjectInputs(oneLine);
assert.equal(voltage.ready, true);
assert.equal(voltage.inputs.buses.length, 2);
assert.equal(voltage.inputs.buses.find(bus => bus.id === 'B2').Pd, 1200);
assert.equal(voltage.inputs.buses.find(bus => bus.id === 'B1').connections.length, 1);

// A generator away from the source gives its kW and kvar, as in Load Flow, and a bus drawn as PV holds its voltage.
// The voltage at today's load is then the one of Load Flow: 0.98840 pu with the 50 kvar, 0.98549 without.
{
  const plant = (bus = {}) => ({ sheets: [{ components: [
    { id: 'U', type: 'utility_source', voltage: 13800, connections: [{ target: 'B1' }] },
    { id: 'B1', type: 'bus', tag: 'B1', baseKV: 13.8, connections: [{ target: 'T1', sourcePort: 0, targetPort: 0 }] },
    { id: 'T1', type: 'transformer', subtype: 'two_winding', kva: 1000, voltage_primary: 13800, voltage_secondary: 480, percent_z: 5.75, xr_ratio: 6, connections: [{ target: 'B2', sourcePort: 1 }] },
    { id: 'B2', type: 'bus', tag: 'B2', baseKV: 0.48, connections: [{ target: 'L1' }], ...bus },
    { id: 'L1', type: 'static_load', kw: 500, kvar: 200, connections: [] },
    { id: 'G2', type: 'generator', subtype: 'synchronous', kw: 200, operating_kw: 200, operating_kvar: 50, connections: [{ target: 'B2' }] },
  ] }] });
  const compare = drawing => {
    const imported = buildVoltageStabilityProjectInputs(drawing);
    const flow = runLoadFlow(buildLoadFlowModel(drawing), { baseMVA: 100 }).buses.find(bus => bus.id === 'B2').Vm;
    const today = buildPVCurve(imported.inputs.buses, { baseMVA: 100 }).points[0].buses.find(bus => bus.id === 'B2').Vm;
    assert.ok(Math.abs(today - flow) < 1e-5, `${today} pu here, ${flow} pu in Load Flow`);
    return { today, bus: imported.inputs.buses.find(bus => bus.id === 'B2'), warnings: imported.warnings };
  };
  const generator = compare(plant());
  assert.deepEqual([generator.bus.type, generator.bus.Pg, generator.bus.Qg, generator.today.toFixed(4)], ['PQ', 200, 50, '0.9884']);
  const held = compare(plant({ busType: 'PV', Vm: 1 }));
  assert.deepEqual([held.bus.type, held.today, held.warnings], ['PV', 1, []]);
  assert.ok(buildVoltageStabilityProjectInputs(plant({ busType: 'PV', Vm: 1.02 })).warnings.some(text => /held at 1\.0 pu here, not at the 1\.02 pu/.test(text)));
}

const opf = buildOpfProjectInputs(oneLine);
assert.equal(opf.ready, true);
assert.equal(opf.units[0].pmax, 2);
assert.equal(opf.demandMW, 1.2);

const transient = buildTransientStabilityProjectInputs(oneLine, {});
assert.equal(transient.ready, false);
assert.equal(transient.inputs.H, 4);
assert.equal(transient.inputs.Pmax_fault, null);
assert.ok(transient.warnings.some(warning => warning.includes('not inferred')));

// The clearing time is the one Arc Flash found at the generator's bus; an assumed one is not used.
assert.equal(transient.inputs.t_clear, null);
const withArc = source => buildTransientStabilityProjectInputs(oneLine, { arcFlash: Object.fromEntries(['B1', 'B2'].map(id => [id, { clearingTime: 0.35, calculationInputs: { clearingTimeSource: source } }])) });
assert.equal(withArc('tcc').inputs.t_clear, 0.35);
assert.equal(withArc('default-assumption').inputs.t_clear, null);
assert.ok(withArc('default-assumption').warnings.some(line => /Run Arc Flash|run Arc Flash/.test(line)));

// The frequency comes from the site data, then the generator, then the rest of the drawing. 60 Hz is no project value.
assert.deepEqual([transient.inputs.f, transient.frequencySource], [60, '']);
const with50Hz = structuredClone(oneLine);
with50Hz.sheets[0].components[0].props = { frequency_hz: 50 };
const drawnFrequency = buildTransientStabilityProjectInputs(with50Hz, {});
assert.deepEqual([drawnFrequency.inputs.f, drawnFrequency.frequencySource], [50, 'One-Line']);
const siteFrequency = buildTransientStabilityProjectInputs(with50Hz, {}, { siteFrequencyHz: 60 });
assert.deepEqual([siteFrequency.inputs.f, siteFrequency.frequencySource], [60, 'Site data']);

const frequency = buildFrequencyScanProjectInputs(oneLine, {
  shortCircuit: { availableFaultKa: 10, xrRatio: 12 },
}, [{ id: 'C1', tag: 'C-1', r_ohm_per_kft: 0.05, x_ohm_per_kft: 0.04, length_ft: 500 }]);
assert.equal(frequency.ready, true);
assert.ok(frequency.inputs.scMva > 200);
// The fault level is at the scanned bus, so no cable of the schedule stands between the source and the bus.
assert.deepEqual(frequency.inputs.cables, []);

console.log('advanced study project input tests passed');
