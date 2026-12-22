// Losing the only path to a loaded bus interrupts that load. The study used to hold the cut-off bus at
// 1.0 pu, so a single point of failure came back as "OK".
const store = {};
globalThis.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = String(value); },
  removeItem: key => { delete store[key]; }
};
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { runContingency } = await import('../analysis/contingency.mjs');
const { buildLoadFlowModel } = await import('../analysis/loadFlowModel.js');
const { validatePowerFlowStudyModel } = await import('../analysis/studyResultReadiness.mjs');
const { runContingencyStudy } = await import('../studies/contingency.js');

const wire = (target, sourcePort = 0) => ({ target, sourcePort });
const bus = (id, kv, connections = []) => ({ id, type: 'bus', subtype: 'bus_Bus', label: id, baseKV: kv, connections });
const transformer = (id, target) => ({
  id, type: 'transformer', subtype: 'transformer_two_winding', label: id, kva: 1500, percent_z: 5.75, xr_ratio: 6,
  volts_primary: 13800, volts_secondary: 480, connections: [wire(target, 1)]
});
const load = (id, kw, kvar) => ({ id, type: 'static_load', load: { kw, kvar }, connections: [] });
const utility = { id: 'U', type: 'utility_source', connections: [wire('MV')] };
const model = components => buildLoadFlowModel({ sheets: [{ components }] });
const outage = (result, id) => result.contingencies.find(item => item.branchId === id);

const radial = () => model([utility, bus('MV', 13.8, [wire('T')]), transformer('T', 'LV'), bus('LV', 0.48, [wire('L')]), load('L', 1000, 500)]);
const doubleEnded = tieState => model([
  utility, bus('MV', 13.8, [wire('T1'), wire('T2')]), transformer('T1', 'A'), transformer('T2', 'B'),
  bus('A', 0.48, [wire('TIE'), wire('LA')]),
  { id: 'TIE', type: 'breaker', label: 'TIE', state: tieState, connections: [wire('B', 1)] },
  bus('B', 0.48, [wire('LB')]), load('LA', 1000, 500), load('LB', 200, 100)
]);

describe('N-1 loss of the only feed', () => {
  it('is critical and reports the load interrupted', () => {
    const result = runContingency(radial(), {});
    const lost = outage(result, 'T');
    assert.equal(lost.converged, true);
    assert.equal(lost.critical, true);
    assert.equal(lost.interruptedLoadKW, 1000);
    assert.deepEqual(lost.deEnergizedBuses, ['LV']);
    assert.deepEqual(lost.violations.map(v => [v.type, v.element, v.value]), [['interrupted load', 'LV', '1000.0 kW, no path to a source']]);
    assert.equal(result.summary.criticalContingencies, 1);
  });

  it('depends on the tie of a double-ended board', () => {
    // Tie closed: T2 alone carries 1200 kW + 600 kvar = 1342 kVA plus losses, about 92 % of 1500 kVA, at
    // about 0.968 pu, so nothing is lost and no limit is passed.
    const closed = outage(runContingency(doubleEnded('closed'), {}), 'T1');
    assert.equal(closed.critical, false, JSON.stringify(closed.violations));
    assert.equal(closed.interruptedLoadKW, 0);
    // Tie open: bus A has no other feed.
    const open = runContingency(doubleEnded('open'), {});
    assert.equal(outage(open, 'T1').interruptedLoadKW, 1000);
    assert.equal(outage(open, 'T2').interruptedLoadKW, 200);
    assert.equal(outage(open, 'TIE'), undefined, 'a device that is already open is not an outage');
  });

  it('is not critical when the cut-off bus has no load, but names the bus', () => {
    const spare = outage(runContingency(model([
      utility, bus('MV', 13.8, [wire('T'), wire('L')]), transformer('T', 'SPARE'), bus('SPARE', 0.48), load('L', 100, 50)
    ]), {}), 'T');
    assert.equal(spare.critical, false);
    assert.deepEqual(spare.deEnergizedBuses, ['SPARE']);
  });

  it('works on a plain bus list whose source is its first bus', () => {
    const plain = {
      buses: [{ id: 'S', baseKV: 0.48 }, { id: 'L', baseKV: 0.48, load: { kw: 50, kvar: 0 } }],
      branches: [{ id: 'F', type: 'cable', from: 'S', to: 'L', impedance: { r: 0.001, x: 0.001 } }]
    };
    assert.equal(outage(runContingency(plain, {}), 'F').interruptedLoadKW, 50);
  });

  it('keeps load that was already dead in the base case out of every outage', () => {
    const components = [
      utility, bus('MV', 13.8, [wire('T'), wire('CB')]), transformer('T', 'LV'), bus('LV', 0.48, [wire('L')]), load('L', 100, 50),
      { id: 'CB', type: 'breaker', label: 'CB', state: 'open', connections: [wire('OFF', 1)] },
      bus('OFF', 13.8, [wire('LO')]), load('LO', 300, 0)
    ];
    const result = runContingency(model(components), {});
    assert.deepEqual(result.baseCaseViolations.map(v => [v.type, v.element]), [['interrupted load', 'OFF']]);
    const lost = outage(result, 'T');
    assert.equal(lost.interruptedLoadKW, 100);
    assert.deepEqual(lost.preExistingViolations.map(v => v.element), ['OFF']);
  });
});

describe('N-1 study on a drawn one-line', () => {
  it('finds the source the model builder marked, so the page can run', () => {
    const readiness = validatePowerFlowStudyModel(radial());
    assert.equal(readiness.ready, true, readiness.errors.join(' '));
    assert.equal(readiness.counts.slackBuses, 1);
    const result = runContingencyStudy({}, radial(), readiness);
    assert.equal(result.runMetadata.valid, true);
    assert.equal(result.summary.criticalContingencies, 1);
  });

  it('warns about a bus behind an open device instead of refusing to run', () => {
    const readiness = validatePowerFlowStudyModel(model([
      utility, bus('MV', 13.8, [wire('T'), wire('CB')]), transformer('T', 'LV'), bus('LV', 0.48, [wire('L')]), load('L', 100, 50),
      { id: 'CB', type: 'breaker', state: 'open', connections: [wire('OFF', 1)] }, bus('OFF', 13.8)
    ]));
    assert.equal(readiness.ready, true, readiness.errors.join(' '));
    assert.ok(readiness.warnings.some(text => /De-energized.*OFF/.test(text)));
  });
});
