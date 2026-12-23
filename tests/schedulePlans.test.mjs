import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { checkCables, chipText, describeCableChecks } from '../analysis/cableChecks.mjs';
import { changeText, decidedOn, decisionState, describeCoach } from '../analysis/coachDecisions.mjs';
import { fieldName, pairAnswers, pairedRows } from '../analysis/scenarioReport.mjs';
import { exportSwitchingProcedureCsv, extractSwitchingDevices, validateSwitchingProcedure } from '../analysis/switchingProcedures.mjs';
import { changingEquipment, checkAgainstDrawing, switchingStates } from '../analysis/switchingStates.mjs';
import { narrowestChart, switchingChartNode } from '../src/components/switchingChart.mjs';
import { buildRacewayPlan, describeRacewayPlan, gapText } from '../analysis/racewayPlan.mjs';
import { racewayPlanNode } from '../src/components/racewayPlan.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';

const run = (idField, id, start, end, more = {}) => ({ [idField]: id, start_x: start[0], start_y: start[1], start_z: start[2], end_x: end[0], end_y: end[1], end_z: end[2], ...more });
const tray = (...args) => run('tray_id', ...args);
const WIDTHS = [280, 320, 500, 640, 960];

test('trays that touch, cross or stop short are told apart', () => {
  const plan = buildRacewayPlan({ trays: [
    tray('A', [0, 0, 10], [100, 0, 10]),
    tray('B', [100, 0.05, 10], [100, 50, 10]),
    tray('C', [50, -20, 10], [50, 20, 10]),
    tray('D', [102, 50, 10], [150, 50, 10]),
    tray('E', [150, 50, 12], [150, 90, 12]),
    tray('F', [300, 0, 10], [300, 0, 10]),
    tray('G', [1, 2, ''], [3, 4, 5]),
    tray('', ['', '', ''], ['', '', '']),
  ] });
  assert.equal(plan.runs.length, 5);
  // A, B and C connect. B stops 2 ft short of D, and E is 2 ft above D.
  assert.equal(plan.groups, 3);
  assert.deepEqual(plan.gaps.map(gap => [gap.run.tag, gap.to.tag, Math.round(gap.gap * 100) / 100]), [['B', 'D', 2], ['D', 'E', 2]]);
  assert.equal(gapText(plan.gaps[0]), 'The end of B is 2 ft short of D');
  assert.equal(gapText(plan.gaps[1]), 'The end of D is 2 ft below E');
  assert.deepEqual(plan.zero.map(row => row.tag), ['F']);
  assert.deepEqual(plan.missing.map(row => [row.tag, row.missing]), [['G', ['start_z']]]);
  const answer = buildAnswer(describeRacewayPlan(plan));
  assert.equal(answer.status, 'warn');
  assert.match(answer.headline, /^2 raceway ends stop just short of another raceway\. 5 raceways form 3 separate runs\.$/);
  assert.equal(answer.coverage.done, 5);
  assert.equal(answer.coverage.total, 7);
});

test('two ends that face each other are one gap, and a conduit in its bank is not drawn twice', () => {
  const plan = buildRacewayPlan({ trays: [tray('A', [0, 0, 0], [10, 0, 0]), tray('B', [13, 0, 0], [30, 0, 0])] });
  assert.equal(plan.gaps.length, 1);
  // The Core sample: one tray ends 4 ft below the start of the next, with 15 ft where they pass. That was counted as 2 gaps.
  const passing = buildRacewayPlan({ trays: [tray('TR-PWR-101', [0, 0, 12], [160, 0, 12]), tray('TR-PWR-103', [145, 0, 16], [285, 0, 16])] });
  assert.deepEqual(passing.gaps.map(gapText), ['The end of TR-PWR-101 is 4 ft below TR-PWR-103']);
  const bank = run('tag', 'DB-1', [0, 0, -4], [100, 0, -4]);
  const inside = run('conduit_id', 'C-1', [0, 0, -4], [100, 0, -4], { __ductbankIndex: 0 });
  const away = run('conduit_id', 'C-2', [0, 0, -4], [50, 30, 10], { __ductbankIndex: 0 });
  const alone = run('conduit_id', 'C-3', [100, 0, -4], [100, 0, 8]);
  const banks = buildRacewayPlan({ ductbanks: [bank], conduits: [inside, away, alone] });
  assert.deepEqual(banks.runs.map(item => [item.tag, item.table, item.row]), [['DB-1', 'ductbank', 0], ['C-2', 'ductbank', 0], ['C-3', 'conduit', 0]]);
  assert.equal(banks.groups, 1);
  assert.equal(describeRacewayPlan(banks).label, 'Connected');
  assert.equal(describeRacewayPlan(buildRacewayPlan({})), null);
});

test('a big schedule is planned quickly', () => {
  const trays = Array.from({ length: 1500 }, (_, index) => tray(`T-${index}`, [index * 10, (index % 40) * 12, 10], [index * 10 + 10, (index % 40) * 12, 10]));
  const started = performance.now();
  buildRacewayPlan({ trays });
  assert.ok(performance.now() - started < 3000);
});

test('the plan is clean at every width', () => {
  const cases = {
    one: { trays: [tray('A', [5, 5, 5], [25, 5, 5])] },
    riser: { conduits: [run('conduit_id', 'C-RISER', [5, 5, 0], [5, 5, 40])] },
    sample: { trays: [tray('TR-PWR-101', [0, 0, 12], [160, 0, 12]), tray('TR-PWR-102', [210, 56, 14], [430, 56, 14]), tray('TR-PWR-103', [145, 0, 16], [285, 0, 16])], ductbanks: [run('tag', 'DB-101', [0, 32, -4], [120, 32, -4]), run('tag', 'DB-102', [0, 56, -4], [210, 56, -4])] },
    grid: { trays: Array.from({ length: 60 }, (_, index) => tray(`TRAY-LONG-NAME-${index}`, index % 2 ? [index * 10, 0, 10] : [0, index * 10, 10], index % 2 ? [index * 10, 600, 10] : [598, index * 10, 10])) },
    far: { trays: [tray('A', [1e6, 1e6, 0], [1.0001e6, 1.00005e6, 0]), tray('B', [1.0001e6 + 3, 1.00005e6, 0], [1.0004e6, 1.00005e6, 0])] },
  };
  Object.entries(cases).forEach(([name, schedule]) => WIDTHS.forEach(width => {
    const plan = buildRacewayPlan(schedule);
    assert.deepEqual(findLayoutProblems(racewayPlanNode(plan, { width })), [], `${name} at ${width}`);
  }));
});

test('a cable is checked for its load and its voltage drop, and a missing value is no pass', () => {
  const base = { cable_type: 'Power', conductors: 3, conductor_size: '#4 AWG', conductor_material: 'Copper', insulation_type: 'THWN-2', operating_voltage: 480, phases: 3 };
  const [good, hot, long, blank, signal] = checkCables([
    { ...base, tag: 'GOOD', from_tag: 'A', to_tag: 'B', est_load: 40, length: 100 },
    { ...base, tag: 'HOT', from_tag: 'A', to_tag: 'C', est_load: 120, length: 50 },
    { ...base, tag: 'LONG', from_tag: 'A', to_tag: 'D', est_load: 60, length: 900, length_assumed_ft: 900 },
    { ...base, tag: 'BLANK', from_tag: 'A', to_tag: 'E', est_load: 10, length: '' },
    { tag: 'SIG', cable_type: 'Signal', conductor_size: '#18 AWG' },
  ]);
  assert.equal(good.status, 'pass');
  assert.equal(hot.status, 'fail');
  assert.equal(hot.worst.name, 'Load');
  assert.equal(long.worst.name, 'Voltage drop');
  assert.equal(long.assumedLength, true);
  assert.equal(blank.status, 'na');
  assert.equal(chipText(blank), 'No length');
  assert.equal(signal.status, 'na');
  const answer = buildAnswer(describeCableChecks([good, hot, long, blank, signal]));
  assert.match(answer.headline, /^2 cables of 4 are too small/);
  assert.deepEqual([answer.coverage.done, answer.coverage.total], [3, 4]);
  assert.equal(buildAnswer(describeCableChecks([blank])).status, 'na');
});

test('a decision holds until the finding gets worse', () => {
  const at41 = { id: 'af:B1', severity: 'safety', level: 41, detail: '41 cal/cm²', location: 'B1', title: 'Reduce', studyPage: 'arcFlash.html' };
  const decision = { id: 'af:B1', action: 'dismiss', ...decidedOn(at41) };
  assert.deepEqual(decisionState(at41, decision), { state: 'dismiss', worse: false });
  assert.equal(decisionState({ ...at41, level: 38, detail: '38 cal/cm²' }, decision).state, 'dismiss');
  const at55 = { ...at41, level: 55, detail: '55 cal/cm²' };
  assert.deepEqual(decisionState(at55, decision), { state: 'open', worse: true });
  assert.equal(changeText(at55, decision), 'It went from 41 to 55.');
  // Saved before the value was kept: it stays decided.
  assert.equal(decisionState(at55, { id: 'af:B1', action: 'dismiss', note: '' }).state, 'dismiss');
  const answer = describeCoach({ recommendations: [at55], notChecked: [], basedOn: [{ state: 'current' }] }, [decision]);
  assert.equal(answer.status, 'fail');
  assert.match(answer.meaning, /1 item came back/);
  assert.equal(describeCoach({ recommendations: [], notChecked: [{ area: 'Arc Flash', reason: 'No saved result.', href: 'arcFlash.html' }], basedOn: [{ state: 'none' }] }, []).status, 'na');
});

test('two scenarios are compared by the same named results', () => {
  const answer = (drop, volts) => buildAnswer({ headline: 'x', measures: [{ label: 'Largest drop', value: drop, unit: '%', max: 3 }, { label: 'Lowest voltage', value: volts, unit: '%', min: 95 }, { label: 'Losses', value: drop * 2, unit: 'kW' }] });
  const pairs = pairAnswers('Voltage Drop', answer(2, 97), answer(1.5, 96));
  assert.deepEqual(pairs.map(pair => [pair.name, pair.verdict]), [['Largest drop', 'better'], ['Lowest voltage', 'worse'], ['Losses', 'other']]);
  const [row] = pairedRows(pairs, 'base', 'future');
  // On one scale up to the limit of 3%: 2% fills 67% and 1.5% half of it.
  assert.deepEqual(row.bars.map(bar => Math.round(bar.share)), [67, 50]);
  assert.equal(row.badgeText, 'Better −0.5%');
  assert.equal(pairAnswers('x', answer(2, 97), null).length, 0);
  assert.equal(fieldName('conductor_size', 'cables'), 'Conductor Size');
  assert.equal(fieldName('someNew_field'), 'Some New field');
});

const oneLine = { sheets: [{ components: [
  { id: 'u', type: 'source', subtype: 'utility_source', label: 'UTILITY', connections: [{ target: 'cb1' }] },
  { id: 'cb1', type: 'breaker', label: '52-1', connections: [{ target: 'swgr' }] },
  { id: 'swgr', type: 'bus', subtype: 'switchgear', label: 'SWGR-1', connections: [{ target: 'cb2' }] },
  { id: 'cb2', type: 'breaker', label: '52-2', connections: [{ target: 'mcc' }] },
  { id: 'mcc', type: 'mcc', label: 'MCC-1', connections: [] },
] }] };

test('each step shows what is open and what the drawing still connects to a source', () => {
  const isolate = { title: 'Isolate MCC-1', steps: [{ type: 'operate', deviceId: 'cb2', action: 'open' }, { type: 'verify' }, { type: 'ground', deviceLabel: 'MCC-1' }] };
  const result = switchingStates(isolate, oneLine);
  assert.deepEqual(result.devices.map(row => [row.label, row.states]), [['52-2', ['closed', 'open', 'open', 'open']]]);
  assert.deepEqual(result.equipment.map(row => [row.label, row.fed]), [['SWGR-1', [true, true, true, true]], ['MCC-1', [true, false, false, false]]]);
  assert.deepEqual(changingEquipment(result).map(row => row.label), ['MCC-1']);
  assert.equal(checkAgainstDrawing(validateSwitchingProcedure(isolate), result).ready, true);
  // Grounding what the drawing still feeds is stopped.
  const wrong = { title: 'Wrong breaker', steps: [{ type: 'operate', deviceLabel: 'typed 99', action: 'open' }, { type: 'verify' }, { type: 'ground', deviceLabel: 'MCC-1' }] };
  const wrongResult = switchingStates(wrong, oneLine);
  assert.deepEqual(wrongResult.devices[0].states, ['unknown', 'open', 'open', 'open']);
  const checked = checkAgainstDrawing(validateSwitchingProcedure(wrong), wrongResult);
  assert.equal(checked.ready, false);
  assert.match(checked.issues[0].message, /still connects MCC-1 to a source/);
  // A typed tag is a device, and switchgear is not one.
  assert.equal(validateSwitchingProcedure(wrong).ready, true);
  assert.deepEqual(extractSwitchingDevices(oneLine).map(device => device.label), ['52-1', '52-2']);
  assert.match(exportSwitchingProcedureCsv({ ...isolate, preparedBy: 'A. Lee', notes: 'x' }), /prepared_by.*\r\n.*,A\. Lee,,x/);
});

test('the switching chart is clean at every width', () => {
  const long = { title: 'Long', steps: Array.from({ length: 14 }, (_, index) => ({ type: ['operate', 'verify', 'ground', 'remove_ground'][index % 4], deviceLabel: ['52-1', '', 'MCC-1', ''][index % 4], action: index % 8 ? 'close' : 'open' })) };
  [long, { title: 'One', steps: [{ type: 'operate', deviceLabel: 'A breaker with a very long name 52-1234', action: 'close' }] }].forEach(procedure => WIDTHS.forEach(width => {
    const result = switchingStates(procedure, oneLine);
    assert.deepEqual(findLayoutProblems(switchingChartNode(result, { width: Math.max(width, narrowestChart(result)) })), [], `${procedure.title} at ${width}`);
  }));
});
