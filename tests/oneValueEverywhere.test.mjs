/**
 * One value, one source: the pages that show a load's current, its demand or a cable's circuit must show the same
 * number for the same project. Each check goes through the reader the page itself uses.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { buildDemandSchedule } from '../analysis/demandSchedule.mjs';
import { demandBySource } from '../analysis/loadSources.mjs';
import { plantLoad } from '../analysis/loadPower.mjs';
import { buildProjectScopeOptions, normalizeProjectEntities, resolveProjectScope } from '../analysis/projectIntegration.mjs';
import { createProjectValues } from '../analysis/projectValues.mjs';
import { migrateSampleProject, sampleProjectToImportPayload } from '../analysis/sampleGallery.mjs';
import { runVoltageDropStudy } from '../analysis/voltageDropStudy.mjs';
import { calculateDerived } from '../src/pages/loadlist.mjs';
import { loadKva } from '../src/panel-schedule/loadKva.js';

const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 0.006 * Math.max(Math.abs(a), Math.abs(b), 0.01), `${what}: ${a} and ${b}`);

/** @param {string} name @param {{ loads: any[], cables: any[], equipment?: any[] }} project */
function readersAgree(name, project) {
  const { loads, cables, equipment } = normalizeProjectEntities(project);
  const records = { loads, cables, equipment };
  const values = createProjectValues(records);
  loads.forEach(load => {
    const what = `${name} ${load.tag || load.id}, current`;
    const { value } = values.load(`load:${load.id}`).currentA;
    near(value ?? 0, calculateDerived(load).current, `${what} in the Load List`);
    near(value ?? 0, resolveProjectScope(`load:${load.id}`, records).currentA, `${what} in Bus Duct and Voltage Flicker`);
  });
  const drop = cables.length ? runVoltageDropStudy(cables, { loads }).results : [];
  cables.filter(cable => !/control|instrument/i.test(cable.cable_type || '')).forEach(cable => {
    const row = drop.find(item => item.id === cable.id);
    const { currentA, lengthFt } = values.cable(`circuit:${cable.id}`);
    // A feeder has no load of its own. Voltage Drop then adds up what it feeds, which is no value of the cable.
    if (!row.inputSource.feeds) near(currentA.value ?? 0, row.currentA, `${name} ${cable.tag}, current in Voltage Drop`);
    near(lengthFt.value ?? 0, row.lengthFt, `${name} ${cable.tag}, length in Voltage Drop`);
  });
  const plant = plantLoad(loads);
  near(plant.demandKw, loads.reduce((sum, load) => sum + calculateDerived(load).demandKw, 0), `${name}, demand kW on the Dashboard and the Load List`);
  if (loads.length) near(plant.runningKw, buildDemandSchedule(loads).summary.totalConnectedKw, `${name}, running kW in the Demand Schedule`);
  const demandKva = loads.reduce((sum, load) => sum + calculateDerived(load).demandKva, 0);
  near(demandKva, demandBySource(loads).reduce((sum, source) => sum + source.total, 0), `${name}, demand kVA in the Load List's answer`);
  near(demandKva, loads.reduce((sum, load) => sum + (loadKva(load).demand ?? 0), 0), `${name}, demand kVA in the Panel Schedule`);
}

test('every sample gives the same load on every page', () => {
  const folder = new URL('../samples/', import.meta.url);
  readdirSync(folder).filter(file => file.endsWith('.json')).forEach(file => {
    const project = sampleProjectToImportPayload(migrateSampleProject(JSON.parse(readFileSync(new URL(file, folder), 'utf8'))));
    readersAgree(file, { loads: project.loads || [], cables: project.cables || [], equipment: project.equipment || [] });
  });
});

const row = (tag, values) => ({ tag, source: 'MCC-1', voltage: '480', phases: '3', loadType: 'Motor', ...values });
const feeder = tag => ({ tag: `C-${tag}`, from: 'MCC-1', to: tag, cable_type: 'Power', conductors: 3, conductor_size: '#2 AWG', length: 100, operating_voltage: 480 });

test('a load with no power factor, or with horsepower only, has one current too', () => {
  // 50 kW at 480 V and the assumed 0.90: 50,000 / (1.732 x 480 x 0.90) = 66.8 A. The Load List said 60.1 A, at unity.
  near(calculateDerived(row('A', { kw: '50' })).current, 66.82, 'no power factor');
  // 50 / 0.90 = 55.6 kVA, on the panel too.
  near(calculateDerived(row('A', { kw: '50' })).demandKva, 55.56, 'demand kVA');
  near(loadKva(row('A', { kw: '50' })).demand, 55.56, 'demand kVA on the panel');
  // 50 hp x 0.746 = 37.3 kW, / 0.90 efficiency = 41.44 kW. The Load List and the Demand Schedule counted 0.
  near(calculateDerived(row('B', { hp: '50' })).demandKw, 41.44, 'horsepower only');
  const loads = [row('A', { kw: '50' }), row('B', { hp: '50' }), row('C', { hp: '25', kw: '18.6', powerFactor: '0.86', efficiency: '91' })];
  readersAgree('typed loads', { loads, cables: loads.map(load => feeder(load.tag)) });
});

test('a power factor or efficiency that can\'t be is taken as not entered', () => {
  // 1.4 was read as 1.4%: 4,296 A for 50 kW at 480 V.
  near(calculateDerived(row('A', { kw: '50', powerFactor: '1.4' })).current, 66.82, 'power factor 1.4');
  near(calculateDerived(row('A', { kw: '50', powerFactor: '85' })).current, 70.75, 'power factor 85%');
  near(calculateDerived(row('A', { kw: '50', powerFactor: '0.9', efficiency: '2' })).current, 66.82, 'efficiency 2');
});

test('a load without a row in the Equipment List keeps its own cable and current', () => {
  // Two blank links are not a link. The receptacles were read as the lighting load, 42 A in place of 100 A.
  const loads = [row('LTG', { kw: '4.8', powerFactor: '0.95', voltage: '120', phases: '1' }), row('REC', { kw: '10.8', powerFactor: '0.90', voltage: '120', phases: '1' })];
  const cables = ['LTG', 'REC'].map(tag => ({ ...feeder(tag), operating_voltage: 120, conductors: 2 }));
  readersAgree('loads alone', { loads, cables });
  const values = createProjectValues({ loads, cables });
  // 10,800 / (120 x 0.90) = 100 A
  near(values.cable('C-REC').currentA.value, 100, 'by the cable');
  assert.equal(values.load('REC').cableTag, 'C-REC');
});

test('a load is itself among several on one panel, and fed by its power cable', () => {
  const equipment = [{ id: 'lp', tag: 'LP-1', voltage: '480' }, { id: 'fan', tag: 'FAN-1', voltage: '480' }];
  const loads = [row('L-1', { id: 'l1', equipmentId: 'lp', kw: '10' }), row('L-2', { id: 'l2', equipmentId: 'lp', kw: '30' }), row('FAN-1', { id: 'l3', equipmentId: 'fan', kw: '20' })];
  const cables = [{ ...feeder('FAN-1'), id: 'ctl', tag: 'CTL-1', cable_type: 'Control', est_load: 1.5 }, { ...feeder('FAN-1'), id: 'pwr' }, { ...feeder('LP-1'), id: 'lpc' }];
  const records = { equipment, loads, cables };
  assert.deepEqual(['l1', 'l2'].map(id => resolveProjectScope(`load:${id}`, records).loadKw), [10, 30]);
  assert.equal(resolveProjectScope('load:l3', records).cable.tag, 'C-FAN-1');
  assert.ok(resolveProjectScope('equipment:fan', records).currentA > 20, 'not the 1.5 A of the control cable');
  assert.ok(buildProjectScopeOptions(records).length > 0);
});

test('Design Coach and the Design Rule Checker read the typed fill of a divided tray alike', async () => {
  const { extractTrayFillRecs } = await import('../analysis/designCoach.mjs');
  // 12 x 6 in in two halves of 36 in², with 18 and 10 in² typed: the fuller half is 50% full. The Coach added both to one half, 78%.
  const tray = { tray_id: 'TR-1', inside_width: 12, tray_depth: 6, num_slots: 2, current_fill: 28, slotFills: [18, 10] };
  assert.equal(extractTrayFillRecs([tray], [], 40)[0].level, 50);
  assert.deepEqual(extractTrayFillRecs([tray], [], 60), []);
});

test('Home compares the demand with what the loads draw, not with what they deliver', async () => {
  const { projectHeadlines } = await import('../analysis/projectHeadlines.mjs');
  const { loads } = JSON.parse(readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));
  const [load] = projectHeadlines({ plant: createProjectValues({ loads }).plant() });
  // 164.1 kW delivered are 175.0 kW drawn. The demand is 144.4 with the motors at 100%; at 125% it was 165.8,
  // which read as "165.8 kW, 164.1 kW connected".
  assert.deepEqual([load.value, load.note], ['144.4 kW', '175.0 kW drawn with every load at full load']);
  const [motor] = projectHeadlines({ plant: createProjectValues({ loads: [row('M', { kw: '10', efficiency: '100', demandFactor: '125' })] }).plant() });
  assert.deepEqual([motor.value, motor.note], ['12.5 kW', '10.0 kW drawn with every load at full load. Some loads have a demand factor above 100%']);
});

test('the Load List is green only for sources that have a rating', async () => {
  const { describeLoadList } = await import('../analysis/loadSources.mjs');
  const { buildAnswer } = await import('../analysis/answerModel.mjs');
  const { loads, panels, equipment } = JSON.parse(readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));
  const answer = project => buildAnswer(describeLoadList(loads, demandBySource(loads, project), []));
  // Only the two lighting panels have one. The MCCs carry 92% of the demand.
  assert.deepEqual([answer({ panels, equipment }).status, answer({ panels, equipment }).label], ['warn', 'Partly checked']);
  assert.match(answer({ panels, equipment }).coverage.text, /^2 of 5 sources have a rating to compare with\. All 10 loads have a kW\.$/);
  assert.deepEqual([answer({}).status, answer({}).label], ['info', 'For information'], 'it said Not checked above a sum of every load');
});

test('Home shows the highest fault current, not the one nearest to its rating', async () => {
  const { projectHeadlines } = await import('../analysis/projectHeadlines.mjs');
  const shortCircuit = { main: { equipmentTag: 'SWBD-1', threePhaseKA: 26.49, lineToGroundKA: 20, prefaultKV: 0.48 }, panel: { equipmentTag: 'LP-1', threePhaseKA: 4.39, lineToGroundKA: 4, prefaultKV: 0.48 } };
  const components = [
    { id: 'main', type: 'bus', label: 'SWBD-1' },
    { id: 'panel', type: 'panel', label: 'LP-1', props: { tag: 'LP-1', main_interrupting_ka: 22, rated_voltage_kv: 0.48 } },
  ];
  const headline = projectHeadlines({ studies: { shortCircuit }, components }).find(item => item.label === 'Highest fault current');
  assert.equal(headline.value, '26.5 kA');
  assert.match(headline.note, /^SWBD-1\. Nearest to its rating: LP-1, 4\.4 kA/);
  // An old result is told by the same number. It said "The last run said 4.4 kA".
  const old = projectHeadlines({ studies: { shortCircuit }, components, assessments: { shortCircuit: { present: true, freshness: 'stale', reasons: [] } } }).find(item => item.label === 'Highest fault current');
  assert.deepEqual([old.value, old.note], ['Out of date', 'The last run said 26.5 kA at SWBD-1. Run it again.']);
});
