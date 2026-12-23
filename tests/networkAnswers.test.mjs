/** What the studies of a network say, from results as they are saved. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeStudyAnswer } from '../analysis/studyAnswers.mjs';
import '../analysis/answers/power.mjs';
import '../analysis/answers/network.mjs';
import { outageGrid, outageTableHtml } from '../src/network-studies/contingencyView.mjs';

describe('Voltage Stability', () => {
  it('says where Range A ends when the limit is lower', () => {
    const point = (lambda, Vm) => ({ converged: true, lambda, totalLoadMW: 5 * lambda, buses: [{ id: 'S', Vm: 1 }, { id: 'B', Vm }] });
    const study = { summary: { voltageLimitedMarginMW: null, loadabilityMarginPct: 200, loadabilityMarginMW: 10 }, inputs: { buses: [{ id: 'S', type: 'slack' }] }, pvCurve: { minVoltagePu: 0.9, points: [point(1, 0.98), point(1.75, 0.948), point(3, 0.93)] } };
    assert.match(describeStudyAnswer('voltageStability', study).notes.join(' '), /^B falls below 0\.95 pu.* at about 1\.75 times today’s load, 8,?750 kW/);
    study.pvCurve.points[1] = point(1.75, 0.96); study.pvCurve.points[2] = point(3, 0.955);
    assert.deepEqual(describeStudyAnswer('voltageStability', study).notes.filter(Boolean), []);
  });
});

describe('Contingency', () => {
  const lost = (busId, kW) => ({ type: 'interrupted load', element: busId.toUpperCase(), busId, value: `${kW} kW, no path to a source`, magnitude: kW });
  const outage = (branchName, violations, more = {}) => ({ branchId: branchName, branchName, branchType: 'cable', converged: true, violations, preExistingViolations: [], critical: violations.length > 0, interruptedLoadKW: violations.reduce((sum, item) => sum + (item.type === 'interrupted load' ? item.magnitude : 0), 0), deEnergizedBuses: [], transientStability: { checked: false, stable: null }, ...more });
  const study = contingencies => ({ criteria: { voltageMinPu: 0.95, voltageMaxPu: 1.05, overloadThresholdPct: 100 }, baseCaseViolations: [], baseCase: { converged: true, buses: [{ id: 'a', label: 'A', Pd: 40 }, { id: 'b', label: 'B', Pd: 60 }] }, contingencies });

  it('calls a radial outage what it is, and an overload a failure', () => {
    const radial = describeStudyAnswer('contingency', study([outage('F1', [lost('a', 40)]), outage('F2', [])]));
    assert.equal(radial.status, 'warn');
    assert.equal(radial.label, 'No second path');
    const loop = describeStudyAnswer('contingency', study([outage('F1', [{ type: 'overload', element: 'F2', value: '130.0%', magnitude: 130 }]), outage('F2', [])]));
    assert.equal(loop.status, 'fail');
    assert.match(loop.measures.find(measure => /branch/.test(measure.label)).item, /F2, without F1/);
    assert.equal(describeStudyAnswer('contingency', study([outage('F1', [])])).status, 'pass');
    // The note said that no such cable was taken out, beside a table that had one.
    const said = study([outage('F1', [lost('a', 40)]), outage('F2', [lost('a', 40)])]);
    assert.doesNotMatch(describeStudyAnswer('contingency', said).notes.join(' '), /not taken out/);
    assert.match(describeStudyAnswer('contingency', { ...said, endCablesLeftOut: 1 }).notes.join(' '), /^1 cable that runs from a bus to a single load was not taken out/);
    assert.match(describeStudyAnswer('contingency', said).headline, /Losing F1 or F2 hurts most/, 'both are as bad');
  });

  it('puts an outage without a solution on top and never calls its loads fine', () => {
    const grid = outageGrid(study([outage('F1', [lost('a', 40)]), outage('F2', [{ type: 'convergence', element: 'system', value: 'did not converge' }], { converged: false })]));
    assert.deepEqual(grid.rows.map(row => row.name), ['F2', 'F1']);
    assert.deepEqual(grid.rows[0].cells, ['unknown', 'unknown']);
    assert.deepEqual(grid.loads.map(load => load.name), ['B', 'A'], 'the largest load first');
    assert.deepEqual(grid.rows[1].cells, ['ok', 'lost']);
    assert.equal(describeStudyAnswer('contingency', study([outage('F2', [], { converged: false })])).status, 'fail');
  });

  it('finds the bus of an older result by its name, and marks a voltage by its side', () => {
    const grid = outageGrid(study([outage('F1', [{ type: 'voltage', element: 'A', value: '0.9100 pu (low)', magnitude: 0.91 }, { type: 'voltage', element: 'B', value: '1.0800 pu (high)', magnitude: 1.08 }])]));
    assert.deepEqual(grid.rows[0].cells, ['high', 'low']);
    assert.deepEqual(grid.rows[0].words, ['Low voltage', 'High voltage']);
    assert.match(outageTableHtml(grid).body, /Low voltage/);
  });
});

describe('Transient stability', () => {
  const study = (simulation, equalArea = { feasible: true, deltaMax_deg: 134, eac_cct_s: 0.13 }, more = {}) => ({ inputs: { f: 60, t_clear: 0.1 }, simulation: { stable: true, deltaMax_deg: 94, ...simulation }, equalArea, ...more });

  it('compares the clearing time with the critical one, and says when there is none', () => {
    const stable = describeStudyAnswer('transientStability', study({}));
    assert.equal(stable.status, 'pass');
    assert.match(stable.headline, /cleared in 0\.100 s, and could last up to 0\.130 s/);
    const lost = describeStudyAnswer('transientStability', study({ stable: false, deltaMax_deg: 180 }, { feasible: false, note: '' }));
    assert.equal(lost.status, 'fail');
    assert.match(lost.headline, /no clearing time is short enough/);
    // Infinity is null once a study was saved.
    assert.match(describeStudyAnswer('transientStability', study({}, { feasible: true, deltaMax_deg: 150, eac_cct_s: null })).headline, /however long this fault lasts/);
    assert.equal(describeStudyAnswer('transientStability', { inputs: {}, simulation: {} }).status, 'na');
  });
});

describe('Reliability', () => {
  const point = (label, kw, expectedOutageHours) => ({ id: label.toLowerCase(), label, kw, expectedOutageHours });
  const impact = (failed, loads, hours) => ({ failed, impacted: loads.map(load => load.id), impactedServicePoints: loads, impactedKw: loads.reduce((sum, load) => sum + load.kw, 0), probability: hours / 8760 });
  const [a, b] = [point('A', 30, 5), point('B', 10, 1)];
  const study = { ready: true, sourceCoveragePct: 100, servicePoints: [a, b], serviceInterruptionHours: 4, expectedInterruptionsPerYear: 0.2, eensKwh: 160, componentStats: {}, n1Impacts: [impact(['id-1'], [a], 4), impact(['id-2'], [a, b], 1)], n2Impacts: [] };

  it('ranks the failures by their part of the average outage, under their tags', () => {
    const answer = describeStudyAnswer('reliability', study, { nameOf: id => ({ 'id-1': 'XF-1', 'id-2': 'UTIL' })[id] });
    assert.match(answer.headline, /The average load is without power for about 4\.0 hours a year, from one outage every 5 years/);
    // 4 h x 30 of 40 kW is 3 h, and 1 h for both is 1 h.
    assert.deepEqual([answer.worst.item, answer.worst.text], ['XF-1', '75% of the outage']);
    assert.equal(answer.measures.find(measure => measure.item).item, 'A');
    assert.equal(answer.status, 'info', 'no limit is made up');
    assert.equal(describeStudyAnswer('reliability', { ready: false, missingData: [{}] }).status, 'na');
  });
});

describe('Equal values', () => {
  it('names the switchboard, not the utility source in front of it', () => {
    const components = [{ id: 'u', type: 'utility_source' }, { id: 's', type: 'bus' }];
    const fault = tag => ({ equipmentTag: tag, threePhaseKA: 26.49, prefaultKV: 0.48, validity: 'evaluated', calculationStatus: 'evaluated' });
    assert.equal(describeStudyAnswer('shortCircuit', { u: fault('UTILITY-1'), s: fault('SWBD-101') }, { components }).worst.item, 'SWBD-101');
    const flash = tag => ({ equipmentTag: tag, incidentEnergy: 9, boundary: 900, validity: 'evaluated', calculationStatus: 'evaluated' });
    assert.equal(describeStudyAnswer('arcFlash', { u: flash('UTILITY-1'), s: flash('SWBD-101') }, { components }).worst.item, 'SWBD-101');
    // A source that really has the most is still named.
    assert.equal(describeStudyAnswer('shortCircuit', { u: { ...fault('UTILITY-1'), threePhaseKA: 40 }, s: fault('SWBD-101') }, { components }).worst.item, 'UTILITY-1');
  });
});
