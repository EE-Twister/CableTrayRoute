import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { invertComplexMatrix, solveShortCircuitNetwork } from '../analysis/shortCircuitNetwork.mjs';
import { buildClosedTieDuty } from '../analysis/closedTieDuty.mjs';
import { explicitSwitchState, isMarkedNormallyOpen, isSwitchOpen } from '../analysis/switchState.mjs';
import { buildExampleProject, buildEquipmentListFile } from '../scripts/exampleTwoUtilityPlant.mjs';

const utility = (id, connections, extra = {}) => ({ id, type: 'utility_source', tag: id, voltage: 13.8, thevenin_mva: 500, xr_ratio: 10, connections, ...extra });
const xfmr = (id, connections, extra = {}) => ({
  id, type: 'transformer', tag: id, kva: 1500, percent_z: 5.75, voltage_primary: 13.8, voltage_secondary: 0.48, xr_ratio: 6, connections, ...extra
});
const bus = (id, connections = [], extra = {}) => ({ id, type: 'bus', subtype: 'Bus', tag: id, voltage: 0.48, connections, ...extra });
const mediumBus = (id, connections = []) => ({ id, type: 'bus', subtype: 'Bus', tag: id, voltage: 13.8, connections });
const radial = comps => runShortCircuit(structuredClone(comps), { solver: 'radial' });
const network = comps => runShortCircuit(structuredClone(comps), { solver: 'network' });
const zOf = entry => ({ r: entry.impedanceProvenance.totalR, x: entry.impedanceProvenance.totalX });
const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
const cmul = (a, b) => ({ r: a.r * b.r - a.x * b.x, x: a.r * b.x + a.x * b.r });
const cinv = a => { const d = a.r * a.r + a.x * a.x; return { r: a.r / d, x: -a.x / d }; };
const cpar = (a, b) => cinv({ r: cinv(a).r + cinv(b).r, x: cinv(a).x + cinv(b).x });
const cadd = (a, b) => ({ r: a.r + b.r, x: a.x + b.x });

const radialPlant = () => [
  utility('U', [{ target: 'MV' }]),
  mediumBus('MV', [{ target: 'T1', targetPort: 0 }]),
  xfmr('T1', [{ target: 'LV', sourcePort: 1 }]),
  bus('LV', [{ target: 'M1', impedance: { r: 0.001, x: 0.0005 } }]),
  { id: 'M1', type: 'motor_load', tag: 'M1', voltage: 0.48, connections: [] }
];

describe('Switch state', () => {
  it('reads the one-line rule: explicit state first, then the normally-open mark', () => {
    assert.equal(isSwitchOpen({ props: { state: 'open' } }), true);
    assert.equal(isSwitchOpen({ props: { state: 'closed', normally_open: true } }), false);
    assert.equal(isSwitchOpen({ props: { normally_open: true } }), true);
    assert.equal(isSwitchOpen({}), false);
    assert.equal(isSwitchOpen({ props: { state: 'closed' }, operatingStates: { emergency: { state: 'open' } } }, 'emergency'), true);
    assert.equal(explicitSwitchState({ props: { state: 'maybe' } }), null);
    assert.equal(isMarkedNormallyOpen({ props: { normally_open: true } }), true);
  });
});

describe('Complex matrix inverse', () => {
  it('inverts a complex matrix: A times its inverse is the identity', () => {
    const re = [2, 1, 1, 3];
    const im = [1, 0, 0, -1];
    const inverse = invertComplexMatrix(2, Float64Array.from(re), Float64Array.from(im));
    assert.ok(inverse);
    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < 2; col += 1) {
        let sr = 0;
        let si = 0;
        for (let k = 0; k < 2; k += 1) {
          sr += re[row * 2 + k] * inverse.re[k * 2 + col] - im[row * 2 + k] * inverse.im[k * 2 + col];
          si += re[row * 2 + k] * inverse.im[k * 2 + col] + im[row * 2 + k] * inverse.re[k * 2 + col];
        }
        close(sr, row === col ? 1 : 0, 1e-12, `re ${row}${col}`);
        close(si, 0, 1e-12, `im ${row}${col}`);
      }
    }
  });
  it('reports a singular matrix', () => {
    assert.equal(invertComplexMatrix(2, Float64Array.from([1, 1, 1, 1]), new Float64Array(4)), null);
  });
});

describe('Network solver parity with the radial walk', () => {
  it('reproduces a radial tree exactly, through a transformer', () => {
    const plant = radialPlant();
    const a = radial(plant);
    const b = network(plant);
    for (const id of ['U', 'MV', 'T1', 'LV', 'M1']) {
      assert.equal(b[id].impedanceProvenance.solver, 'network', id);
      close(zOf(b[id]).r, zOf(a[id]).r, 1e-9 * Math.max(1, Math.abs(zOf(a[id]).r)), `${id} R`);
      close(zOf(b[id]).x, zOf(a[id]).x, 1e-9 * Math.max(1, Math.abs(zOf(a[id]).x)), `${id} X`);
      assert.equal(b[id].threePhaseKA, a[id].threePhaseKA, id);
    }
  });

  it('leaves a radial tree on the radial walk by default', () => {
    const results = runShortCircuit(structuredClone(radialPlant()), {});
    assert.equal(results.LV.impedanceProvenance.solver, undefined);
  });
});

describe('Network solver on meshed systems', () => {
  it('halves the transformer impedance for two identical transformers in parallel', () => {
    const single = radial(radialPlant());
    const zs = zOf(single.MV);
    const ratioSq = (0.48 / 13.8) ** 2;
    const zSource = { r: zs.r * ratioSq, x: zs.x * ratioSq };
    const zT = { r: zOf(single.LV).r - zSource.r, x: zOf(single.LV).x - zSource.x };
    const plant = [
      utility('U', [{ target: 'MV' }]),
      mediumBus('MV', [{ target: 'T1', targetPort: 0 }, { target: 'T2', targetPort: 0 }]),
      xfmr('T1', [{ target: 'LV', sourcePort: 1 }]),
      xfmr('T2', [{ target: 'LV', sourcePort: 1 }]),
      bus('LV')
    ];
    const results = runShortCircuit(structuredClone(plant), {});
    assert.equal(results.LV.impedanceProvenance.solver, 'network');
    const expected = cadd(zSource, { r: zT.r / 2, x: zT.x / 2 });
    close(zOf(results.LV).r, expected.r, 1e-9, 'R');
    close(zOf(results.LV).x, expected.x, 1e-9, 'X');
    assert.ok(results.LV.threePhaseKA > single.LV.threePhaseKA);
    const shares = results.LV.impedanceProvenance.network.sourceShares;
    assert.equal(shares.length, 1);
    close(shares[0].sharePct, 100, 0.05, 'one source supplies it all');
  });

  it('splits a ring: the bus between two paths sees them in parallel', () => {
    const zAB = { r: 0.02, x: 0.06 };
    const zBC = { r: 0.03, x: 0.05 };
    const zCA = { r: 0.01, x: 0.04 };
    const ring = [
      utility('U', [{ target: 'A' }]),
      mediumBus('A', [{ target: 'B', impedance: zAB }]),
      mediumBus('B', [{ target: 'C', impedance: zBC }]),
      mediumBus('C', [{ target: 'A', impedance: zCA }])
    ];
    const results = runShortCircuit(structuredClone(ring), {});
    const zSource = zOf(results.U);
    const expected = cadd(zSource, cpar(zAB, cadd(zBC, zCA)));
    close(zOf(results.B).r, expected.r, 1e-9, 'R at B');
    close(zOf(results.B).x, expected.x, 1e-9, 'X at B');
    assert.equal(results.B.impedanceProvenance.network.meshed, true);
  });

  it('does not depend on the order the components were drawn', () => {
    const ring = [
      utility('U', [{ target: 'A' }]),
      mediumBus('A', [{ target: 'B', impedance: { r: 0.02, x: 0.06 } }]),
      mediumBus('B', [{ target: 'C', impedance: { r: 0.03, x: 0.05 } }]),
      mediumBus('C', [{ target: 'A', impedance: { r: 0.01, x: 0.04 } }])
    ];
    const forward = runShortCircuit(structuredClone(ring), {});
    const backward = runShortCircuit(structuredClone(ring).reverse(), {});
    for (const id of ['A', 'B', 'C']) {
      close(zOf(forward[id]).r, zOf(backward[id]).r, 1e-9, `${id} R`);
      close(zOf(forward[id]).x, zOf(backward[id]).x, 1e-9, `${id} X`);
    }
  });

  it('gives no result when a winding voltage in a loop is a wrong entry', () => {
    const plant = [
      utility('U', [{ target: 'MV' }]),
      mediumBus('MV', [{ target: 'T1', targetPort: 0 }, { target: 'T2', targetPort: 0 }]),
      xfmr('T1', [{ target: 'LV', sourcePort: 1 }]),
      xfmr('T2', [{ target: 'LV', sourcePort: 1 }], { voltage_secondary: 0.6 }),
      bus('LV')
    ];
    const results = runShortCircuit(structuredClone(plant), {});
    assert.equal(results.LV.impedanceProvenance.solver, undefined);
    assert.equal(results.LV.threePhaseKA, null, 'the current through one of the two units is not shown as the bus current');
    assert.equal(results.LV.calculationStatus, 'incomplete');
    assert.ok(results.LV.requiredInputs.some(message => /^T2 has a winding rated 0\.6 kV where the network is at 0\.48 kV/.test(message)), JSON.stringify(results.LV.requiredInputs));
  });

  it('removes an open device and keeps a closed one', () => {
    const tied = state => [
      utility('UA', [{ target: 'BA' }]),
      utility('UB', [{ target: 'BB' }]),
      mediumBus('BA', [{ target: 'TIE' }]),
      { id: 'TIE', type: 'breaker', tag: 'TIE', props: { state, normally_open: true }, connections: [{ target: 'BB' }] },
      mediumBus('BB')
    ];
    const open = runShortCircuit(structuredClone(tied('open')), {});
    const closed = runShortCircuit(structuredClone(tied('closed')), {});
    close(open.BA.threePhaseKA, open.BB.threePhaseKA, 1e-9, 'identical open sides');
    close(closed.BA.threePhaseKA, 2 * open.BA.threePhaseKA, 0.02, 'a closed ideal tie doubles two identical sources');
    assert.equal(closed.BA.impedanceProvenance.network.sources, 2);
  });
});

describe('Network solver on the two-utility example', () => {
  it('matches the closed-tie estimate without any tie being studied separately', async () => {
    const example = await buildExampleProject(buildEquipmentListFile());
    const components = example.project.oneLine.sheets[0].components;
    const cables = example.project.cables || [];
    const open = runShortCircuit(structuredClone(components), { cables });
    const estimate = buildClosedTieDuty(components, open).find(item => item.tieId === 'TIE-AB');
    assert.equal(estimate.method, 'network');
    const closedComponents = structuredClone(components);
    const tie = closedComponents.find(item => item.id === 'TIE-AB');
    tie.props.state = 'closed';
    const closed = runShortCircuit(closedComponents, { cables });
    close(closed['SWBD-A'].threePhaseKA, estimate.sides[0].closedKA, 0.1, 'SWBD-A');
    close(closed['SWBD-B'].threePhaseKA, estimate.sides[1].closedKA, 0.1, 'SWBD-B');
    // a tie that is already closed is part of the study, so it is not studied again
    assert.equal(buildClosedTieDuty(closedComponents, closed).length, 0);
    const shares = closed['SWBD-B'].impedanceProvenance.network.sourceShares;
    assert.equal(shares.length, 2);
    close(shares.reduce((sum, share) => sum + share.sharePct, 0), 100, 1, 'shares add up');
  });

  it('gives the same answer whatever order the components are in', async () => {
    const example = await buildExampleProject(buildEquipmentListFile());
    const components = example.project.oneLine.sheets[0].components;
    const cables = example.project.cables || [];
    const drawn = runShortCircuit(structuredClone(components), { cables });
    const reversed = runShortCircuit(structuredClone(components).reverse(), { cables });
    for (const id of ['SWBD-A', 'SWBD-B', 'SWGR-A', 'SWGR-B']) {
      assert.equal(reversed[id].threePhaseKA, drawn[id].threePhaseKA, id);
    }
  });
});

describe('Network solver engine', () => {
  it('returns nothing for a tree', () => {
    const adapter = {
      isOpen: () => false, isSource: comp => comp.type === 'utility_source', isTransformer: () => false,
      isLeaf: () => false, isUpstreamCandidate: () => true, sourceImpedance: () => ({ r: 0.1, x: 0.5 }),
      sourceKV: () => 13.8, ownImpedance: () => ({ r: 0, x: 0 }), connectionImpedance: () => ({ r: 0.01, x: 0.02 }),
      transformerImpedance: () => ({ r: 0, x: 0 }), transformerPorts: () => ({ transformerPort: 0, upstreamVoltageKV: null, currentVoltageKV: null })
    };
    const comps = [{ id: 'U', type: 'utility_source', connections: [{ target: 'B' }] }, { id: 'B', type: 'bus', connections: [] }];
    assert.equal(solveShortCircuitNetwork(comps, adapter).solutions.size, 0);
    assert.equal(solveShortCircuitNetwork(comps, adapter, { all: true }).solutions.size, 2);
  });
});
