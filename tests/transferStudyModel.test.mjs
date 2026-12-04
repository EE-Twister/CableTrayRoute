import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deviceOptionLabel, listSwitchingDevices, newStep, suggestSteps, summarizeTransferStudy, toStudySteps } from '../src/one-line/transferStudyModel.mjs';
import { runTransferStudy } from '../analysis/transferStudy.mjs';

const plant = () => [
  { id: 'UA', type: 'utility_source', voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MA' }] },
  { id: 'MA', type: 'breaker', tag: 'MAIN-A', props: { state: 'closed' }, connections: [{ target: 'BA' }] },
  { id: 'BA', type: 'bus', subtype: 'Bus', tag: 'BUS-A', voltage: 13800, interrupt_rating_ka: 25, connections: [{ target: 'TIE' }] },
  { id: 'TIE', type: 'breaker', tag: 'TIE-AB', props: { state: 'open', normally_open: true }, connections: [{ target: 'BB' }] },
  { id: 'BB', type: 'bus', subtype: 'Bus', tag: 'BUS-B', voltage: 13800, connections: [] },
  { id: 'MB', type: 'breaker', tag: 'MAIN-B', props: { state: 'closed' }, connections: [{ target: 'BB' }] },
  { id: 'UB', type: 'utility_source', voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MB' }] },
  { id: 'L1', type: 'static_load', tag: 'LOAD', connections: [] }
];

describe('Transfer Study screen model', () => {
  it('lists only switching devices, with their state now, sorted by tag', () => {
    const devices = listSwitchingDevices(plant());
    assert.deepEqual(devices.map(device => device.tag), ['MAIN-A', 'MAIN-B', 'TIE-AB']);
    assert.deepEqual(devices.map(device => device.state), ['closed', 'closed', 'open']);
    assert.equal(devices.find(device => device.tag === 'TIE-AB')?.normallyOpen, true);
    assert.equal(deviceOptionLabel(devices[2]), 'TIE-AB (open now, normally open)');
    assert.equal(deviceOptionLabel(devices[0]), 'MAIN-A (closed now)');
  });

  it('suggests closing each normally-open tie that is open now', () => {
    const devices = listSwitchingDevices(plant());
    assert.deepEqual(suggestSteps(devices), [{ label: 'Close TIE-AB', operations: [{ id: 'TIE', state: 'closed' }] }]);
    const closed = plant();
    closed.find(comp => comp.id === 'TIE').props.state = 'closed';
    assert.deepEqual(suggestSteps(listSwitchingDevices(closed)), []);
  });

  it('turns editor steps into study steps, naming blank steps from what they do and dropping empty ones', () => {
    const devices = listSwitchingDevices(plant());
    const steps = toStudySteps([
      { label: '', operations: [{ id: 'TIE', state: 'closed' }, { id: 'MA', state: 'open' }] },
      newStep(),
      { label: ' Custom ', operations: [{ id: 'MB', state: 'open' }, { id: '', state: 'open' }] }
    ], devices);
    assert.equal(steps.length, 2);
    assert.equal(steps[0].label, 'Close TIE-AB, Open MAIN-A');
    assert.deepEqual(steps[1], { label: 'Custom', operations: [{ id: 'MB', state: 'open' }] });
  });

  it('summarizes a study: cards, step rows, worst case with over-duty buses first, and a plain headline', () => {
    const components = plant();
    const devices = listSwitchingDevices(components);
    const result = runTransferStudy({ components, steps: toStudySteps([{ label: 'Close the tie', operations: [{ id: 'TIE', state: 'closed' }] }, { label: '', operations: [{ id: 'MB', state: 'open' }] }], devices) });
    const summary = summarizeTransferStudy(result, devices);
    assert.deepEqual(summary.cards.map(card => card[0]), ['Steps', 'Steps with sources in parallel', 'Steps leaving a bus dead', 'Buses over duty']);
    assert.equal(summary.cards[0][1], '2');
    assert.equal(summary.cards[1][1], '1', 'one step has the two sources in parallel');
    assert.equal(summary.stepRows[0][0], 'Initial state');
    assert.equal(summary.stepRows[1][0], '1. Close the tie');
    assert.equal(summary.stepRows[1][1], 'Close TIE-AB');
    assert.match(summary.stepRows[1][2], /parallel/);
    assert.equal(summary.stepRows[2][1], 'Open MAIN-B');
    assert.equal(summary.worstRows[0][0], 'BUS-A', 'the bus over duty comes first');
    assert.equal(summary.worstRows[0][5], 'Over duty');
    assert.equal(summary.worstRows.find(row => row[0] === 'BUS-B')?.[5], 'No rating entered');
    assert.match(summary.headline, /exceeds the interrupting rating/);
    assert.equal(summary.hasOverDuty, true);
  });

  it('says so when nothing is over duty, and reports skipped operations', () => {
    const components = plant();
    const devices = listSwitchingDevices(components);
    const result = runTransferStudy({ components, steps: [{ label: 'Open main A', operations: [{ id: 'MA', state: 'open' }, { id: 'GONE', state: 'open' }] }] });
    const summary = summarizeTransferStudy(result, devices);
    assert.match(summary.headline, /No bus with a rating entered exceeds it|exceed/);
    assert.equal(summary.issues.length, 1);
    assert.match(summary.issues[0], /GONE/);
  });
});
