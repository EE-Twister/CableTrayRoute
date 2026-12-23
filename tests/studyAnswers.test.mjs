/** The answers of Voltage Drop, Load Flow, Short Circuit and Arc Flash, from the app's own runs on the gallery sample. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { it } from 'node:test';
import { answeredStudyKeys, describeStudyAnswer } from '../analysis/answers/all.mjs';
import { answerText } from '../analysis/answerModel.mjs';
import { aboutFeet, longestLengthFt, voltageDropGaps } from '../analysis/answers/voltageDropAnswer.mjs';
import { NEC_LIMITS, runVoltageDropStudy } from '../analysis/voltageDropStudy.mjs';
import { voltageDropLimits } from '../analysis/designLimits.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const { runShortCircuitStudy } = await import('../studies/shortCircuit.js');
const { runLoadFlowStudy } = await import('../studies/loadFlow.js');
const { runArcFlashStudy } = await import('../studies/arcFlash.js');
runLoadFlowStudy({ baseMVA: 100, balanced: true });
await runShortCircuitStudy({ method: 'ANSI' });
await runArcFlashStudy();
const studies = store.getStudies();
const components = store.getOneLine().sheets.flatMap(sheet => sheet.components);
const run = (change = cable => cable, options = {}) => runVoltageDropStudy(store.getCables().map(change), { loads: store.getLoads(), loadFlow: studies.loadFlow, ...options });

it('says what passed, what was left out and what a cable still allows', () => {
  // Without the power of the second pump nobody knows the current of its two cables. The feeder has one from Load Flow.
  const study = run(undefined, { loads: store.getLoads().map(load => (load.tag === 'PMP-102' ? { ...load, kw: '' } : load)), loadFlow: { ...studies.loadFlow, lines: studies.loadFlow.lines.filter(line => !/VFD/.test(line.id)) } });
  const answer = describeStudyAnswer('voltageDropStudy', study);
  assert.deepEqual([answer.status, answer.label], ['warn', 'Partly checked']);
  assert.equal(answer.headline, 'The 12 cables that were checked are within the limit. The highest drop of a power cable is 0.82%, limit 3%.');
  assert.equal(answer.worst.item, 'CBL-MCC2-CMP-101', 'not the 120 V control cable with 1.97%');
  assert.equal(answer.coverage.text, '12 of 14 cables were checked. 2 were not.');
  assert.equal(answer.coverage.missed.length, 2);
  assert.equal(answer.coverage.missed[0].reason, 'no current');
  assert.equal(answer.coverage.missed[0].href, 'cableschedule.html?highlight=CBL-MCC-VFD-101&from=Voltage+Drop');
  // 205 ft at 0.8198% reaches 3% at 205 x 3 / 0.8198 = 750 ft.
  // With its feeder 1.36%, and 480 x (1 - 0.0136) = 473 V, as in Load Flow. It said 476 V, the cable's own 0.82%.
  assert.equal(answer.worst.label, 'Worst power cable');
  assert.match(answer.meaning, /CMP-101 gets about 473 V of 480 V, after 1\.3\d% on the whole way from the source\. At 82\.2 A the same cable CBL-MCC2-CMP-101 could be about 750 ft long\./);
  assert.equal(answer.measures[1].item, 'CBL-SWBD-MCC-102 and CBL-MCC2-CMP-101', 'the worst path names its cables');
  assert.deepEqual([answer.measures[2].item, answer.measures[2].valueText], ['CTL-MCC2-FAN-101', '1.97%'], 'the control cables have a bar of their own');
});

it('gives no voltage at the end of a way that was not checked in full', () => {
  const feeder = { tag: 'FDR-1', from_tag: 'SWBD-1', to_tag: 'MCC-1', conductor_size: '500 kcmil', length: 300, est_load: '', operating_voltage: 480, phases: 3 };
  const branch = { tag: 'BR-1', from_tag: 'MCC-1', to_tag: 'PUMP-1', conductor_size: '#8 AWG', length: 250, est_load: 34, operating_voltage: 480, phases: 3 };
  const { meaning } = describeStudyAnswer('voltageDropStudy', runVoltageDropStudy([feeder, branch]));
  // It said that the pump gets 470 V, as if the feeder before it took nothing.
  assert.match(meaning, /^BR-1 alone takes about \d+\.\d V\. The voltage at PUMP-1 isn’t known/);
  assert.doesNotMatch(meaning, /could be about/);
  assert.match(describeStudyAnswer('voltageDropStudy', runVoltageDropStudy([{ ...feeder, est_load: 320 }, branch])).meaning, /^PUMP-1 gets about 46\d V of 480 V/);
});

it('works out the longest run from what the path has left', () => {
  const cable = { lengthFt: 300, dropPct: 0.36, limitPct: 3, pathEvaluated: false };
  assert.ok(Math.abs(longestLengthFt(cable) - 2500) < 1e-6); // 300 x 3 / 0.36
  // The feeder has used 4 of the 5%, so 1% is left: 300 x 1 / 0.36 = 833 ft.
  assert.ok(Math.abs(longestLengthFt({ ...cable, pathEvaluated: true, combinedLimitPct: 5, upstreamDropPct: 4 }) - 833.33) < 0.01);
  assert.equal(aboutFeet(833.33), '830 ft', 'rounded down, because it is a limit');
  assert.equal(longestLengthFt({ ...cable, dropPct: 0 }), null);
});

it('fails with the count, the worst one and what the load is left with', () => {
  const answer = describeStudyAnswer('voltageDropStudy', run(cable => ({ ...cable, length: Number(cable.length) * 8 })));
  assert.deepEqual([answer.status, answer.label], ['fail', 'Fails']);
  // 0.8198 x 8 = 6.56% for the compressor. Seven more fail, alone or with the feeder before them, both control cables among them.
  assert.match(answer.headline, /^8 cables of 14 checked drop more than the limit\. The worst power cable is 6\.56%, limit 3%\.$/);
  assert.match(answer.meaning, /^CMP-101 gets about/);
});

it('groups the gaps by what is missing', () => {
  const gaps = voltageDropGaps(run(cable => ({ ...cable, length: cable.tag === 'CBL-MCC-PMP-101' ? '' : cable.length, length_ft: undefined })).results);
  assert.deepEqual(gaps.map(gap => [gap.reason, gap.cables.length]), [['no length', 1]]);
  const none = describeStudyAnswer('voltageDropStudy', runVoltageDropStudy([{ tag: 'C-1', conductor_size: '#4 AWG', operating_voltage: 480 }]));
  assert.deepEqual([none.status, none.headline], ['na', 'No cable could be checked. 1 cable needs a length, 1 cable needs a current.']);
});

it('uses the limit of the design basis for one cable, and never allows a path less', () => {
  assert.deepEqual(voltageDropLimits(null), { ...NEC_LIMITS, source: 'default' });
  assert.deepEqual(voltageDropLimits({ sizingDefaults: { voltageDropLimitPct: 1.5 } }), { feeder: 1.5, branch: 1.5, combined: 5, source: 'project' });
  assert.equal(voltageDropLimits({ sizingDefaults: { voltageDropLimitPct: 6 } }).combined, 6);
  const strict = run(undefined, { limits: voltageDropLimits({ sizingDefaults: { voltageDropLimitPct: 1.5 } }) });
  assert.equal(strict.results.find(result => result.tag === 'CTL-MCC2-FAN-101').status, 'fail', '1.71% is over 1.5%');
  assert.equal(run().results.find(result => result.tag === 'CTL-MCC2-FAN-101').status, 'pass');
  assert.equal(describeStudyAnswer('voltageDropStudy', strict).status, 'fail');
});

it('reads Load Flow, Short Circuit and Arc Flash from what they save', () => {
  const flow = describeStudyAnswer('loadFlow', studies.loadFlow);
  assert.deepEqual([flow.status, flow.label], ['warn', 'Partly checked'], 'no cable of the sample has a rating on the One-Line');
  assert.match(flow.headline, /^Every solved bus is between 0\.95 and 1\.05 pu\. The voltage furthest from normal is 0\.986 pu at CMP-101/);
  const fault = describeStudyAnswer('shortCircuit', studies.shortCircuit, { components });
  assert.match(fault.headline, /^Every rating that is entered covers its fault current\. The highest three-phase fault is 26\.5 kA at MAIN-SWBD-101\.$/);
  assert.equal(fault.label, 'Partly checked', 'most locations have no rating to compare with');
  assert.match(fault.coverage.text, /^8 of 20 locations compared with a rating\.$/);
  assert.equal(describeStudyAnswer('shortCircuit', studies.shortCircuit).status, 'info', 'without the One-Line there is no verdict');
  const arc = describeStudyAnswer('arcFlash', studies.arcFlash);
  assert.deepEqual([arc.status, arc.label], ['warn', 'Arc-rated PPE needed']);
  assert.match(arc.coverage.text, /^0 of 20 locations have every input\./);
  // 1,669.4 mm is 5.48 ft.
  assert.match(arc.worst.text, /^9\.1 cal\/cm², boundary 5\.3 ft \(1,621 mm\)$/);
});

it('says so when a bus is low, a cable is overloaded, a rating is too small or an energy is dangerous', () => {
  const flow = describeStudyAnswer('loadFlow', {
    converged: true, buses: [{ id: 'a', displayLabel: 'SWBD', Vm: 1, voltageV: 480 }, { id: 'b', displayLabel: 'MCC', Vm: 0.93, voltageV: 446.4 }, { id: 'c', displayLabel: 'LP', status: 'de-energized', unservedKW: 18.7 }],
    lines: [{ id: 'x', componentId: 'x', componentLabel: 'CBL-9', loadingPct: 121 }], summary: { totalLoadKW: 145.4 },
  });
  assert.equal(flow.status, 'fail');
  assert.equal(flow.headline, '1 bus is outside 0.95 to 1.05 pu. CBL-9 carries 121% of its rating.');
  assert.equal(flow.coverage.text, '2 of 3 buses solved. 145.4 kW served, 18.7 kW not.');
  assert.match(flow.meaning, /^MCC runs at about 446 V instead of 480 V\./);
  assert.equal(describeStudyAnswer('loadFlow', { converged: false, buses: [{ id: 'a', Vm: 1 }] }).status, 'na');
  const fault = describeStudyAnswer('shortCircuit', { p: { equipmentTag: 'PNL', threePhaseKA: 24, prefaultKV: 0.48, asymXR: 2 } }, { components: [{ id: 'p', type: 'panel', interrupting_rating_ka: 22, voltage: 480 }] });
  assert.equal(fault.status, 'fail');
  assert.equal(fault.headline, '1 location has more fault current than its rating. The highest three-phase fault is 24.0 kA at PNL.');
  const arc = describeStudyAnswer('arcFlash', { a: { equipmentTag: 'SWGR', incidentEnergy: 52, boundary: 5200, workingDistance: 610, calculationStatus: 'complete' } });
  assert.deepEqual([arc.status, arc.label], ['fail', 'Above 40 cal/cm²']);
});

it('tells an old, a missing and an unregistered study apart', () => {
  assert.equal(describeStudyAnswer('loadFlow', null).headline, 'Not run yet.');
  assert.deepEqual(describeStudyAnswer('loadFlow', undefined).next, [{ label: 'Run the study', href: 'loadFlow.html' }]);
  const old = describeStudyAnswer('loadFlow', studies.loadFlow, { assessment: { freshness: 'stale' }, changes: 'CBL-1 length went from 95 to 300 ft.' });
  assert.match(answerText(old), /^Out of date\. CBL-1 length went from 95 to 300 ft\. The last run said: Every solved bus/);
  assert.match(describeStudyAnswer('loadFlow', studies.loadFlow, { assessment: { freshness: 'unknown' } }).outdated.reason, /doesn’t record the inputs/);
  assert.equal(describeStudyAnswer('loadFlow', studies.loadFlow, { assessment: { freshness: 'current' } }).outdated, null);
  assert.equal(describeStudyAnswer('nothing', {}), null);
});

it('links every answer to a page that exists', () => {
  assert.ok(answeredStudyKeys().length >= 4);
  answeredStudyKeys().forEach(key => describeStudyAnswer(key, null).next.forEach(step => assert.ok(fs.existsSync(new URL(`../${step.href}`, import.meta.url)), step.href)));
});
