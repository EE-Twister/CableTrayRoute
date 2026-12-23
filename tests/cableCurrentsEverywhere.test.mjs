/**
 * The current, the phases and the path of each cable: what a drive, a transformer or a panel feeds is added up, and a
 * control circuit is one of its own. The Cable Schedule, Voltage Drop and the design rules have to say the same.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { describeStudyAnswer } from '../analysis/answers/all.mjs';
import { checkCables, chipText, describeCableChecks } from '../analysis/cableChecks.mjs';
import { runProjectDesignRules } from '../analysis/projectDesignRules.mjs';
import { runVoltageDropStudy } from '../analysis/voltageDropStudy.mjs';
import { cableInputRecords } from '../src/voltage-drop/inputRecords.mjs';

const sample = JSON.parse(readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));
const near = (value, expected, slack, what) => assert.ok(Math.abs(value - expected) <= slack, `${what}: ${value}, expected ${expected}`);
const rowOf = (study, tag) => study.results.find(result => result.tag === tag);
const power = (tag, from_tag, to_tag, more = {}) => ({ tag, from_tag, to_tag, cable_type: 'Power', conductor_size: '#2 AWG', conductor_material: 'Copper', length: 100, operating_voltage: 480, ...more });

it('works a control cable out as a single-phase circuit of its own', () => {
  const study = runVoltageDropStudy(sample.cables, { loads: sample.loads });
  const control = rowOf(study, 'CTL-MCC2-FAN-101');
  // It took the three phases of the 480 V fan: 1.71%. 1.7067 x 2 / 1.732 = 1.9707%.
  assert.equal(control.phases, 1);
  near(control.dropPct, 1.9707, 0.001, 'drop');
  assert.deepEqual(control.pathTags, ['CTL-MCC2-FAN-101'], 'not added to the 480 V feeder of the MCC');
  const answer = describeStudyAnswer('voltageDropStudy', study);
  assert.equal(answer.worst.item, 'CBL-MCC2-CMP-101');
  assert.doesNotMatch(answer.meaning, /FAN-101 gets about 118 V/);
  // One near its limit does lead.
  const long = runVoltageDropStudy(sample.cables.map(cable => (cable.tag === control.tag ? { ...cable, length: 400 } : cable)), { loads: sample.loads });
  assert.equal(describeStudyAnswer('voltageDropStudy', long).worst.item, control.tag);
  assert.equal(describeStudyAnswer('voltageDropStudy', long).status, 'fail');
});

it('keeps a 120 V control cable from a 208 V panel on the path of that panel', () => {
  const study = runVoltageDropStudy([
    power('F', 'SW', 'LP', { operating_voltage: 208, est_load: 50, phases: 3 }),
    power('C', 'LP', 'JB', { cable_type: 'Control', operating_voltage: 120, est_load: 2, conductor_size: '#14 AWG' }),
  ]);
  assert.deepEqual(rowOf(study, 'C').pathTags, ['F', 'C']);
});

it('takes the current of a cable to a drive, a transformer or a panel from what it feeds', () => {
  const study = runVoltageDropStudy(sample.cables, { loads: sample.loads });
  // 37.3 kW / 0.94 / 0.88 = 45.1 kVA, / (1.732 x 0.48) = 54.2 A
  near(rowOf(study, 'CBL-MCC-VFD-101').currentA, 54.2, 0.1, 'to the drive');
  // LP-102: 6.8 kW at 0.98, 2.16 at 0.90 and 3.3 / 0.85 at 0.82: 12.84 kW, 5.14 kvar, 13.83 kVA, / (1.732 x 0.208) = 38.4 A
  near(rowOf(study, 'CBL-XFMR-LP-102').currentA, 38.4, 0.1, 'to the panel');
  // The same kVA on the 480 V side: 38.4 x 208 / 480 = 16.6 A
  near(rowOf(study, 'CBL-SWBD-XFMR-102').currentA, 16.6, 0.1, 'to the transformer');
  assert.equal(study.summary.evaluated, 14);
  assert.ok(study.warnings.some(text => /added up at full load and spread evenly/.test(text)));
  const current = cableInputRecords(rowOf(study, 'CBL-XFMR-LP-102')).find(record => record.key === 'current');
  assert.match(current.detail, /^The 3 loads fed through this cable, at full load and spread evenly/);
});

it('calls no drop on the Cable Schedule the highest while another one is higher', () => {
  const checked = checkCables(sample.cables, { loads: sample.loads });
  const { measures } = describeCableChecks(checked);
  // It said "Highest voltage drop 0.82%" above a list that began with the control cable's 1.97%.
  assert.deepEqual(measures.slice(1).map(bar => [bar.label, bar.value.toFixed(2), bar.item]), [
    ['Highest drop in one power cable', '0.82', 'CBL-MCC2-CMP-101'], ['Highest drop in one control cable', '1.97', 'CTL-MCC2-FAN-101']]);
  // Every row names the same kind of drop: 3% is the limit of one cable, 5% that of the whole way.
  assert.ok(checked.every(cable => cable.worst?.name !== 'Drop with its feeder'));
});

it('takes the current Load Flow has in the cable itself', () => {
  const loadFlow = { converged: true, buses: [{ id: 'node', baseKV: 0.48 }], lines: [{ id: 'CBL-MCC-VFD-101', from: 'a', to: 'node', amps: 54.6, fromPowerKW: 39.93, fromPowerKvar: 21.47 }] };
  const row = rowOf(runVoltageDropStudy(sample.cables, { loads: sample.loads, loadFlow }), 'CBL-MCC-VFD-101');
  assert.deepEqual([row.currentA, row.inputSource.current], [54.6, 'Load Flow']);
  near(row.powerFactor, 0.881, 0.001, 'power factor'); // 39.93 / hypot(39.93, 21.47)
});

it('gives no sum where a part of what a feeder feeds has no power', () => {
  const cables = [power('F', 'SW', 'MCC'), power('B1', 'MCC', 'M1'), power('B2', 'MCC', 'M2')];
  const loads = [{ tag: 'M1', source: 'MCC', kw: 10, voltage: 480, phases: 3 }, { tag: 'M2', source: 'MCC', voltage: 480, phases: 3 }];
  assert.equal(rowOf(runVoltageDropStudy(cables, { loads }), 'F').evaluated, false, 'M2 has no kW');
  assert.equal(rowOf(runVoltageDropStudy(cables, { loads: loads.slice(0, 1) }), 'F').evaluated, false, 'M2 is not in the Load List');
  // A ring ends the count and adds nothing twice. 20 / 0.9 kVA / (1.732 x 0.48) = 26.7 A
  const ring = [...cables.slice(0, 2), power('T', 'MCC', 'MCC-B'), power('T2', 'MCC-B', 'MCC')];
  near(rowOf(runVoltageDropStudy(ring, { loads: [loads[0], { tag: 'M9', source: 'MCC-B', kw: 10, voltage: 480, phases: 3 }] }), 'F').currentA, 26.7, 0.1, 'ring');
});

it('says that copper was taken where no material is entered', () => {
  const { conductor_material: _none, ...cable } = power('C', 'A', 'B', { est_load: 20, phases: 3 });
  const material = result => cableInputRecords(result).find(record => record.key === 'material');
  assert.deepEqual([material(runVoltageDropStudy([cable]).results[0]).value, material(runVoltageDropStudy([cable]).results[0]).state], ['copper', 'default']);
  assert.equal(material(runVoltageDropStudy([{ ...cable, conductor_material: 'AL' }]).results[0]).state, 'project');
});

it('says a drop as a drop, not as a share of its limit', () => {
  // The chip said "Voltage drop 119%" of a cable that drops 3.58%.
  const [cable] = checkCables([power('C', 'A', 'B', { conductor_size: '#4 AWG', est_load: 28.6, length: 1200, phases: 3 })]);
  assert.match(chipText(cable), /^Voltage drop 3\.\d\d%, limit 3%$/);
  assert.equal(describeCableChecks([cable]).worst.text, chipText(cable));
});

it('counts the sizes that the schedule marks in the answer', () => {
  const checked = checkCables([power('C', 'A', 'B', { est_load: 20, phases: 3 })]);
  assert.equal(describeCableChecks(checked).status, undefined, 'a pass');
  const marked = describeCableChecks(checked, [{ tag: 'C', text: 'Requires #1 AWG' }]);
  assert.equal(marked.status, 'warn');
  assert.match(marked.headline, /1 cable has a smaller size than the sizing rules ask for\.$/);
  assert.deepEqual(marked.worst, { item: 'C', text: 'Requires #1 AWG' });
});

it('checks the ampacity of the same cables as the Cable Schedule, with the same currents', () => {
  const project = { ...sample, routeResults: sample.settings.latestRouteResults };
  const { coverage, currentsUsed } = runProjectDesignRules(project);
  const ampacity = coverage.find(rule => rule.ruleId === 'DRC-03');
  assert.deepEqual([ampacity.checked, ampacity.notChecked], [12, 0], 'it said that 12 had no load current');
  const shown = new Map(checkCables(sample.cables, { loads: sample.loads }).map(cable => [cable.tag, cable.checks.find(check => check.name === 'Load')?.value]));
  currentsUsed.forEach(({ tag, amps }) => near(amps, shown.get(tag), 0.06, tag));
});

it('does not pass or fail a feeder on a sum that can be more or less than it carries', () => {
  const tray = { tray_id: 'T1', inside_width: 12, tray_depth: 4 };
  const feeder = power('F', 'XFMR', 'LP', { operating_voltage: 208, conductors: 3, raceway_ids: ['T1'] });
  const lights = kw => [1, 2].map(number => ({ tag: `L${number}`, source: 'LP', kw, powerFactor: 1, voltage: 120, phases: 1 }));
  const rule = loads => {
    const { coverage, findings } = runProjectDesignRules({ trays: [tray], cables: [feeder], loads });
    return { ...coverage.find(item => item.ruleId === 'DRC-03'), findings: findings.filter(item => item.ruleId === 'DRC-03') };
  };
  // #2 copper carries 115 A. Two loads of 5 kW draw 27.8 A evenly and 83 A all on one phase.
  assert.deepEqual([rule(lights(5)).checked, rule(lights(5)).findings.length], [1, 0]);
  // Two of 10 kW draw 55.5 A evenly, but 167 A on one phase.
  assert.deepEqual([rule(lights(10)).checked, rule(lights(10)).notChecked, rule(lights(10)).findings.length], [0, 1, 0]);
  // Two of 30 kW add up to 167 A even when spread, which demand factors can still bring down: no error, a warning.
  assert.deepEqual([rule(lights(30)).checked, rule(lights(30)).findings[0].severity], [0, 'warning']);
  // One motor behind a drive is no estimate.
  const drive = runProjectDesignRules({ trays: [tray], cables: [power('D', 'MCC', 'VFD', { conductors: 3, raceway_ids: ['T1'] }), power('E', 'VFD', 'M')], loads: [{ tag: 'M', source: 'VFD', kw: 100, voltage: 480, phases: 3 }] });
  assert.equal(drive.findings.find(item => item.ruleId === 'DRC-03').severity, 'error');
});

it('asks to look at a feeder whose loads add up to more than it carries, and does not fail it', () => {
  // #2 copper carries 115 A at 75 °C. Two loads of 60 kW at 480 V draw 72.2 A each at power factor 1, 144.3 A together.
  const loads = [1, 2].map(number => ({ tag: `M${number}`, source: 'MCC', kw: 60, powerFactor: 1, voltage: 480, phases: 3 }));
  const answer = describeCableChecks(checkCables([power('F', 'SW', 'MCC', { insulation_rating: 75, length: 20 })], { loads }));
  assert.deepEqual([answer.status, answer.label], ['warn', 'Look at the feeders']);
  assert.match(answer.headline, /^1 feeder may be too small\. The loads it feeds add up to more than the ampacity/);
});

it('says that Load Flow is out of date where that is why a current is missing', () => {
  const checked = checkCables([power('F', 'SW', 'MCC')]);
  const old = 'The saved Load Flow study is out of date, so its values are not used.';
  assert.deepEqual(describeCableChecks(checked, [], old).next[0], { label: 'Run Load Flow again for the missing currents', href: 'loadFlow.html' });
  assert.match(describeCableChecks(checked, [], old).notes[0], /^The saved Load Flow study is out of date/);
  assert.equal(describeCableChecks(checked, [], 'No Load Flow study is saved.').next[0].label, 'Open Voltage Drop');
});
