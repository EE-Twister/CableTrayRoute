import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runTransferStudy } from '../analysis/transferStudy.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';

const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);

/** Two 13.8 kV utilities, each with a main breaker to its own bus, and a normally-open tie between the buses. */
const doubleEnded = (extra = {}) => [
  { id: 'UA', type: 'utility_source', voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MA' }] },
  { id: 'MA', type: 'breaker', props: { state: 'closed' }, connections: [{ target: 'BA' }] },
  { id: 'BA', type: 'bus', subtype: 'Bus', tag: 'BUS-A', voltage: 13800, interrupt_rating_ka: 25, connections: [{ target: 'TIE' }] },
  { id: 'TIE', type: 'breaker', props: { state: 'open', normally_open: true }, connections: [{ target: 'BB' }] },
  { id: 'BB', type: 'bus', subtype: 'Bus', tag: 'BUS-B', voltage: 13800, interrupt_rating_ka: 25, connections: [] },
  { id: 'MB', type: 'breaker', props: { state: 'closed' }, connections: [{ target: 'BB' }] },
  { id: 'UB', type: 'utility_source', voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MB' }] },
  ...(extra.components || [])
];

describe('Transfer sequence study', () => {
  it('reports the duty of every step, with sources in parallel while the tie is closed', () => {
    const closedTransition = runTransferStudy({
      components: doubleEnded(),
      steps: [
        { label: 'Close the tie', operations: [{ id: 'TIE', state: 'closed' }] },
        { label: 'Open main A', operations: [{ id: 'MA', state: 'open' }] }
      ]
    });
    assert.deepEqual(closedTransition.steps.map(step => step.label), ['Initial state', 'Close the tie', 'Open main A']);
    assert.deepEqual(closedTransition.steps.map(step => step.paralleled), [false, true, false]);
    const [initial, closed, transferred] = closedTransition.steps;
    // the paralleled step carries both sources' current at each bus
    close(closed.buses.BA.kA ?? 0, 2 * (initial.buses.BA.kA ?? 0), 0.05, 'two equal sources in parallel');
    // after main A opens, bus A is fed through the tie from source B alone
    close(transferred.buses.BA.kA ?? 0, initial.buses.BB.kA ?? 0, 0.05, 'one source behind both buses');
    assert.equal(closedTransition.worstCase.BA.stepIndex, 1);
    assert.equal(closedTransition.worstCase.BA.stepLabel, 'Close the tie');
  });

  it('flags the paralleled step as over duty when the bus rating is below it', () => {
    const study = runTransferStudy({ components: doubleEnded(), steps: [{ label: 'Close the tie', operations: [{ id: 'TIE', state: 'closed' }] }] });
    assert.equal(study.steps[0].buses.BA.overDuty, false, 'one source is within the 25 kA rating');
    assert.equal(study.steps[1].buses.BA.overDuty, true, 'two in parallel exceed it');
    assert.equal(study.worstCase.BA.overDuty, true);
    assert.ok((study.worstCase.BA.marginKA ?? 0) < 0);
  });

  // NEC 110.9 asks for an interrupting rating at least equal to the available current. Equipment Evaluation uses the
  // lowest rating entered (docs/equipment-evaluation.md). With the tie closed each bus here sees about 44 kA.
  it('uses the lowest rating entered, and the rating field of a switchboard', () => {
    const rated = changes => runTransferStudy({
      components: doubleEnded().map(({ interrupt_rating_ka, ...comp }) => (comp.id === 'BA' ? { ...comp, ...changes } : comp)),
      steps: [{ operations: [{ id: 'TIE', state: 'closed' }] }]
    }).worstCase.BA;
    const twoFields = rated({ interrupting_rating_ka: 65, props: { interrupt_rating_ka: 42 } });
    assert.ok(twoFields.kA > 42 && twoFields.kA < 65, String(twoFields.kA));
    assert.equal(twoFields.ratingKA, 42);
    assert.equal(twoFields.overDuty, true);
    const switchboard = rated({ type: 'switchboard', subtype: 'switchboard', interrupting_ka: 42 });
    assert.equal(switchboard.ratingKA, 42);
    assert.equal(switchboard.overDuty, true);
    assert.equal(rated({}).overDuty, null, 'no rating entered');
  });

  it('marks a bus with no closed path to a source as de-energized, with no fault current', () => {
    const study = runTransferStudy({
      components: doubleEnded(),
      steps: [
        { label: 'Open main B', operations: [{ id: 'MB', state: 'open' }] },
        { label: 'Close the tie', operations: [{ id: 'TIE', state: 'closed' }] }
      ]
    });
    const [, openStep, tieStep] = study.steps;
    assert.deepEqual(openStep.deEnergized, ['BB'], 'open-transition: bus B is dead until the tie closes');
    assert.equal(openStep.buses.BB.kA, null);
    assert.equal(openStep.buses.BB.energized, false);
    assert.deepEqual(tieStep.deEnergized, []);
    assert.ok((tieStep.buses.BB.kA ?? 0) > 0);
    // a dead bus never counts toward the worst case
    assert.equal(study.worstCase.BB.stepIndex === 1, false);
  });

  it('matches a direct short-circuit run on the same configuration, and does not touch the input', () => {
    const components = doubleEnded();
    const before = JSON.stringify(components);
    const study = runTransferStudy({ components, steps: [{ operations: [{ id: 'TIE', state: 'closed' }] }] });
    assert.equal(JSON.stringify(components), before, 'the input drawing is unchanged');
    const direct = structuredClone(components);
    direct.find(comp => comp.id === 'TIE').props.state = 'closed';
    close(study.steps[1].buses.BA.kA ?? 0, runShortCircuit(direct).BA.threePhaseKA, 0.011, 'same as a direct run');
  });

  it('carries each step forward and reports bad operations without stopping', () => {
    const study = runTransferStudy({
      components: doubleEnded(),
      steps: [
        { operations: [{ id: 'NOPE', state: 'open' }, { id: 'BA', state: 'open' }, { id: 'TIE', state: 'ajar' }, { id: 'TIE', state: 'closed' }] },
        { operations: [{ id: 'MA', state: 'open' }] }
      ]
    });
    assert.deepEqual(study.issues.map(item => item.code).sort(), ['INVALID_STATE', 'NOT_A_SWITCHING_DEVICE', 'UNKNOWN_DEVICE']);
    assert.equal(study.steps[1].states.TIE, 'closed');
    assert.equal(study.steps[2].states.TIE, 'closed', 'the tie stays closed in the next step');
    assert.equal(study.steps[2].states.MA, 'open');
  });

  it('respects an operating-state override on a device', () => {
    const components = doubleEnded();
    components.find(comp => comp.id === 'TIE').operatingStates = { normal: { state: 'open' } };
    const study = runTransferStudy({ components, steps: [{ operations: [{ id: 'TIE', state: 'closed' }] }] });
    assert.equal(study.steps[1].paralleled, true, 'the override did not keep the tie open');
  });
});
