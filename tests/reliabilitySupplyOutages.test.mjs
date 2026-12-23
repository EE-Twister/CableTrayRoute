/**
 * Reliability counts outages of the utility and of the bus that serves each load, and says what is
 * counted. They used to be left out without a word, although their MTBF and MTTR are required inputs.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runReliability } from '../analysis/reliability.js';
import { buildReliabilitySection } from '../analysis/projectReport.mjs';
import { buildStudyProvenance, captureStudyRunContext } from '../analysis/studyLifecycle.mjs';

const close = (actual, expected, tol, label) => assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} vs ${expected}`);
const to = (...targets) => targets.map(target => ({ target }));
const loads = [{ id: 'L1', tag: 'L1', busId: 'MCC1', kw: 500 }];
const chain = (utilityType = 'utility_source') => [
  { id: 'UTIL', tag: 'Utility', type: utilityType, mtbf: 4000, mttr: 4, connections: to('SWGR') },
  { id: 'SWGR', type: 'bus', mtbf: 500000, mttr: 24, connections: to('CB1') },
  { id: 'CB1', type: 'breaker', mtbf: 900000, mttr: 8, connections: to('XF1') },
  { id: 'XF1', type: 'transformer', mtbf: 1500000, mttr: 132, connections: to('MCC1') },
  { id: 'MCC1', type: 'bus', mtbf: 300000, mttr: 24, connections: [] },
];

describe('series supply', () => {
  // Availability of the five in series: 0.999001 x 0.999952 x 0.999991 x 0.999912 x 0.999920 = 0.9987764,
  // so (1 - 0.9987764) x 8760 = 10.72 h a year. Interruptions: 8760 x (1/4000 + 1/500000 + 1/900000 +
  // 1/1500000 + 1/300000) = 2.2523 a year. The screening adds the five, so the rare hours with two of them out
  // count twice, which is why it gives 10.721 h.
  for (const type of ['utility_source', 'utility']) {
    it(`matches the hand calculation with a ${type}`, () => {
      const result = runReliability(chain(type), { loads });
      close(result.serviceInterruptionHours, 10.72, 0.005, 'outage hours');
      close(result.systemAvailability, 0.9987764, 1e-6, 'availability');
      close(result.expectedInterruptionsPerYear, 2.2523, 0.0001, 'interruptions');
      close(result.eensKwh, 10.72 * 500, 2.5, 'EENS');
      assert.deepEqual(result.n1Impacts.map(impact => impact.failed[0]), ['UTIL', 'SWGR', 'CB1', 'XF1', 'MCC1']);
      // Marked on the One-Line: in-plant equipment that cuts off something beyond itself.
      assert.deepEqual(result.n1Failures, ['SWGR', 'CB1', 'XF1']);
    });
  }

  it('shows the in-plant part on its own', () => {
    // 8760 x (24/500000 + 8/900000 + 132/1500000 + 24/300000) = 1.970 h a year.
    const result = runReliability(chain(), { loads });
    close(result.inPlantInterruptionHours, 1.970, 0.005, 'in-plant hours');
    close(result.inPlantInterruptionsPerYear, 2.2523 - 8760 / 4000, 0.0001, 'in-plant interruptions');
  });

  it('gives the same answer whichever way the diagram was drawn', () => {
    const expected = runReliability(chain(), { loads }).serviceInterruptionHours;
    close(runReliability(chain().reverse(), { loads }).serviceInterruptionHours, expected, 1e-9, 'drawing order');
  });
});

describe('what is counted is said', () => {
  it('names the supply', () => {
    const result = runReliability(chain(), { loads });
    assert.equal(result.supplyIncluded, true);
    assert.match(result.method.outageScope, /^Counts outages of the supply \(Utility\) and of in-plant equipment/);
    assert.ok(!result.warnings.some(text => /utility outages/i.test(text)));
  });

  it('warns when no utility or generator is drawn', () => {
    const result = runReliability(chain().slice(1), { loads });
    assert.equal(result.supplyIncluded, false);
    assert.ok(result.warnings.some(text => /utility outages are not counted/.test(text)), result.warnings.join(' | '));
    assert.match(result.method.outageScope, /Utility outages are not counted.*SWGR is taken as always available/);
    close(result.serviceInterruptionHours, 1.970, 0.005, 'the in-plant figure');
  });

  it('carries the label into the project report', () => {
    const data = { ...runReliability(chain(), { loads }), runMetadata: { valid: true } };
    const context = captureStudyRunContext('reliability', { projectSnapshot: { loads }, inputs: {}, options: {}, scenario: 'Base', projectIdentity: { projectId: 'P', projectName: 'P' } });
    const current = { studyProvenance: { reliability: buildStudyProvenance('reliability', data, context, { validity: 'evaluated' }) }, currentStudyContexts: { reliability: context } };
    const text = JSON.stringify(buildReliabilitySection({ reliability: data }, {}, current).summary);
    assert.match(text, /Outages counted/);
    assert.match(text, /Outage from in-plant equipment alone/);
    // A result that can't be matched to the project prints none of its old numbers.
    assert.deepEqual(Object.keys(buildReliabilitySection({ reliability: data }).summary), ['Result summary']);
  });
});

describe('two supplies', () => {
  const plant = [
    { id: 'UTIL', type: 'utility_source', mtbf: 4000, mttr: 4, connections: to('B') },
    { id: 'GEN', type: 'generator', mtbf: 2000, mttr: 40, connections: to('B') },
    { id: 'B', type: 'bus', mtbf: 1e9, mttr: 0, connections: to('M') },
    { id: 'M', type: 'motor_load', mtbf: 5000, mttr: 50, connections: [] },
  ];

  it('needs both to fail, and does not count the load breaking down', () => {
    const result = runReliability(plant, { loads: [{ id: 'M', kw: 100 }] });
    assert.deepEqual(result.n1Failures, ['B']);
    assert.deepEqual(result.n2Failures, ['UTIL + GEN']);
    // Both down: (4/4004) x (40/2040) x 8760 = 0.172 h a year. The motor's own 50 h repairs would add 87 h.
    close(result.serviceInterruptionHours, 0.172, 0.003, 'both supplies out');
    assert.equal(result.inPlantInterruptionHours, 0);
  });

  it('keeps the supplies among the pairs on a large drawing', () => {
    const spurs = Array.from({ length: 60 }, (_, i) => ({ id: `S${i}`, type: 'breaker', mtbf: 1e6, mttr: 1, connections: to('B') }));
    const result = runReliability([...spurs, ...plant], { loads: [{ id: 'M', kw: 100 }] });
    assert.ok(result.n2Failures.includes('UTIL + GEN'));
  });
});
