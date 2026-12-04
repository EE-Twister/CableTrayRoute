import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';

const run = (comps, opts = {}) => runShortCircuit(structuredClone(comps), opts);
const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
const ratedKA = kva => kva / (Math.sqrt(3) * 0.48) / 1000;
const island = (source, extra = {}) => [
  { id: 'S', ...source, voltage: 0.48, rated_kva: 500, ...extra, connections: [{ target: 'B' }] },
  { id: 'B', type: 'bus', subtype: 'Bus', voltage: 0.48, connections: [] }
];

describe('Parts of the drawing fed only by converters', () => {
  it('a PV or solar island supplies exactly its limit current', () => {
    for (const type of ['pv_inverter', 'solar', 'bess', 'ibr']) {
      const result = run(island({ type })).B;
      close(result.threePhaseKA, 1.1 * ratedKA(500), 0.006, type);
      assert.equal(result.validity, 'evaluated', type);
      assert.equal(result.lineToGroundKA, 0, `${type}: a converter drives no ground current alone`);
    }
  });

  it('a tripped converter supplies exactly nothing, and a limit factor is honoured', () => {
    assert.equal(run(island({ type: 'solar' }, { ride_through: false })).B.threePhaseKA, 0);
    close(run(island({ type: 'solar' }, { fault_limit_factor: 1.2 })).B.threePhaseKA, 1.2 * ratedKA(500), 0.006, '1.2 pu');
  });

  it('adds up several converters on the bus', () => {
    const comps = [
      { id: 'S1', type: 'solar', voltage: 0.48, rated_kva: 500, connections: [{ target: 'B' }] },
      { id: 'S2', type: 'bess', voltage: 0.48, rated_kva: 250, connections: [{ target: 'B' }] },
      { id: 'B', type: 'bus', subtype: 'Bus', voltage: 0.48, connections: [] }
    ];
    close(run(comps).B.threePhaseKA, 1.1 * ratedKA(750), 0.006, 'sum');
  });
});

describe('UPS fault current', () => {
  it('stays a Thevenin source with no limit factor entered, as before', () => {
    const result = run(island({ type: 'ups' })).B;
    assert.equal(result.impedanceProvenance.network, undefined);
    assert.ok(result.threePhaseKA > 0);
  });

  it('is a current-limited converter once a limit factor is entered', () => {
    close(run(island({ type: 'ups' }, { fault_limit_factor: 1.5 })).B.threePhaseKA, 1.5 * ratedKA(500), 0.006, 'UPS at 1.5 pu');
    assert.equal(run(island({ type: 'ups' }, { fault_limit_factor: 1.5, ride_through: false })).B.threePhaseKA, 0);
  });
});

describe('Converter ground-fault bound', () => {
  const grid = (connections = [{ target: 'PV' }]) => [
    { id: 'U', type: 'utility_source', voltage: 0.48, thevenin_mva: 50, xr_ratio: 10, connections: [{ target: 'B' }] },
    { id: 'B', type: 'bus', subtype: 'Bus', voltage: 0.48, connections },
    { id: 'PV', type: 'pv_inverter', voltage: 0.48, rated_kva: 500, connections: [{ target: 'B' }] }
  ];

  it('is a labelled upper bound in the provenance and never changes the line-to-ground current or the duty verdict', () => {
    const without = run(grid([])).B;
    const withConverter = run(grid()).B;
    assert.equal(withConverter.lineToGroundKA, without.lineToGroundKA, 'line-to-ground is unchanged');
    const bound = withConverter.impedanceProvenance.network.converterGroundFaultBound;
    close(bound.lineToGroundKA, withConverter.lineToGroundKA + bound.addedKA, 0.011, 'bound');
    close(bound.addedKA, 1.1 * ratedKA(500), 0.002, 'added current');
  });

  it('is absent where there is no zero-sequence path', () => {
    const comps = [
      { id: 'U', type: 'utility_source', voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MV' }] },
      { id: 'MV', type: 'bus', subtype: 'Bus', voltage: 13800, connections: [{ target: 'T1', targetPort: 0 }] },
      { id: 'T1', type: 'transformer', kva: 1500, percent_z: 5.75, voltage_primary: 13800, voltage_secondary: 480, xr_ratio: 6, primary_connection: 'Delta', secondary_connection: 'Delta', connections: [{ target: 'LV', sourcePort: 1 }] },
      { id: 'LV', type: 'bus', subtype: 'Bus', voltage: 480, connections: [{ target: 'PV' }] },
      { id: 'PV', type: 'pv_inverter', voltage: 480, rated_kva: 500, connections: [{ target: 'LV' }] }
    ];
    const result = run(comps).LV;
    assert.equal(result.lineToGroundKA, 0, 'delta-delta: exactly zero');
    assert.equal(result.impedanceProvenance.network.converterGroundFaultBound, undefined);
  });
});
