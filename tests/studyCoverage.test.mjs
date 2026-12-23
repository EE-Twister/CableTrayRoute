/** What a study took in and what it left out, on the gallery sample and on small cases. */
import assert from 'node:assert/strict';
import { answerCoverage, studyCoverage } from '../analysis/studyCoverage.mjs';
import { runVoltageDropStudy } from '../analysis/voltageDropStudy.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const { readValueProject } = await import('../src/projectValues.js');
const project = readValueProject();

// Motors of 18.6 + 37.3 + 11.2 + 22.4 + 55.9 = 145.4 kW are drawn. The panel loads 3.2 + 3.24 + 6.8 + 2.16 + 3.3 = 18.7 kW are not.
const [load, cables] = studyCoverage('loadFlow', project);
assert.equal(load.sentence, "145.4 of 164.1 kW included. 18.7 kW isn't drawn on the One-Line.");
assert.equal(load.detail, 'Left out: LTG-101, REC-101, LTG-102, REC-102, DOOR-101.');
assert.equal(load.complete, false);
assert.deepEqual({ ...answerCoverage(load), missed: answerCoverage(load).missed.length }, { done: 145.4, total: 164.1, unit: 'kW', missed: 5 });
assert.equal(cables.sentence, 'All 12 power cables in the schedule are drawn on the One-Line.', 'the two control cables carry no load');
assert.deepEqual(studyCoverage('shortCircuit', project).map(row => row.what), ['cables'], 'a fault study is not decided by the Load List');
assert.deepEqual(studyCoverage('windLoad', project), []);

// Voltage Drop says which value stopped a cable.
const drop = studyCoverage('voltageDropStudy', project, runVoltageDropStudy(store.getCables(), { loads: store.getLoads().map(load => (load.tag === 'PMP-102' ? { ...load, kw: '' } : load)) }))[0];
assert.equal(drop.includedCount + drop.left.length, 12);
assert.ok(drop.left.every(item => item.reason === 'has no load current'), JSON.stringify(drop.left));
assert.match(drop.sentence, /^\d+ of 12 power cables were checked\. \d+ have no load current\.$/);

// Everything drawn, one with no power, one the study found no source for.
const comps = ['A', 'B'].map(tag => ({ id: tag, type: 'motor_load', props: { tag }, connections: [] }));
const loads = [{ tag: 'A', kw: 10 }, { tag: 'B', kw: 5 }];
assert.equal(studyCoverage('loadFlow', { loads, components: comps })[0].sentence, 'All 15 kW of the Load List is included.');
assert.equal(studyCoverage('loadFlow', { loads: [...loads, { tag: 'C' }], components: comps })[0].sentence, '15 of 15 kW included. 1 load has no power entered in the Load List.');
assert.equal(studyCoverage('loadFlow', { loads, components: comps }, { buses: [{ id: 'B~terminals', terminalOf: ['B'], deEnergized: true }] })[0].sentence,
  '10 of 15 kW included. 5 kW has no path from a source.');
assert.deepEqual(studyCoverage('loadFlow', {}), [], 'nothing to say with no project');
console.log('studyCoverage ok');
