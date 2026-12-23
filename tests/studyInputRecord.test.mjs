/**
 * The input record behind "Out of date": what sets a study off, how a change is put in words, and how the rows are
 * kept small. A stale result that reads as current is the one thing that must never happen, so each field that is
 * left out of the comparison is listed here by name, and everything else has to set the study off.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureInputRecord, changedInputParts, fingerprintText, forgetSeenRows, listInputChanges, PART_BUDGET, readRowSet, STORE_BUDGET, updateRecordStore } from '../analysis/studyInputRecord.mjs';
import { captureStudyRunContext, buildStudyProvenance, assessStudyRun } from '../analysis/studyLifecycle.mjs';
import { describeInputField } from '../analysis/studyInputFields.mjs';
import { describeStudyChanges, namedSettingChanges } from '../analysis/studyChanges.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const project = () => ({
  projectMeta: { name: 'Plant', client: 'Old client', altitudeFt: 0, maxAmbientTempC: 40 },
  designBasis: { sizingDefaults: { defaultPowerFactor: 0.9, voltageDropLimitPct: 3 }, updatedAt: '2026-01-01' },
  equipment: [{ id: 'mcc', tag: 'MCC-101', voltage: '480', cyberZone: '' }],
  loads: [{ id: 'l1', tag: 'PMP-101', kw: '18.6', description: 'Pump motor' }],
  panels: [{ id: 'p1', tag: 'LP-1', busRating: '225', circuits: [{ circuit: 1, load: 'LTG' }, { circuit: 3, load: 'REC' }] }],
  cables: ['1', '2', '3', '4', '5'].map(n => ({ id: `c${n}`, tag: `CBL-${n}`, length: 95, conductor_size: '4/0 AWG', raceway_ids: ['TR-1'], operating_voltage: 480 })),
  trays: [{ tray_id: 'TR-1', inside_width: 12, tray_depth: 4 }],
  conduits: [{ conduit_id: 'CND-1', trade_size: '2' }],
  ductbanks: [{ tag: 'DB-1', soilThermalResistivity: 90, conduits: [{ conduit_id: 'C1', trade_size: '4' }, { conduit_id: 'C2', trade_size: '4' }] }],
  oneLine: { activeSheet: 0, sheets: [{ name: 'Main', layers: [], components: [
    { id: 'src', type: 'source', label: 'UTIL', x: 10, y: 10, props: { thevenin_mva: 20 }, connections: [{ target: 'brk', length: 40, cable: { tag: 'CBL-1', length: 95 } }] },
    { id: 'brk', type: 'breaker', label: 'BKR-1', x: 10, y: 90, closed: true, props: { rating_a: 400 }, connections: [{ target: 'bus' }] },
    { id: 'bus', type: 'bus', label: 'SWBD-1', x: 10, y: 170, connections: [] },
  ], connections: [] }] },
});
/** Assess a run made on `before` against `after`. Older rows come from the stored records only, as after opening a page. */
function assess(studyKey, before, after, { legacy = false, context = {}, now = {} } = {}) {
  // A study without revisions of its own, so that one nobody listed can be assessed too.
  const revisions = studyKey === 'aStudyNobodyListed' ? { modelRevision: 'm1', calculationRevision: 'c1' } : {};
  const base = { ...revisions, scenario: 'base', projectIdentity: { projectName: 'Plant' }, inputs: {}, ...context };
  const run = captureStudyRunContext(studyKey, { ...base, projectSnapshot: clone(before) });
  const result = { status: 'pass', value: 1 };
  const provenance = clone(buildStudyProvenance(studyKey, result, run));
  if (legacy) delete provenance.inputRecord;
  const store = clone(updateRecordStore(null, [provenance]));
  forgetSeenRows();
  const current = captureStudyRunContext(studyKey, { ...base, ...now, projectSnapshot: clone(after) });
  return assessStudyRun(studyKey, result, provenance, current, now.dependencyAssessments, store);
}
const edited = change => { const next = project(); change(next); return next; };
const wordsFor = (studyKey, change, options) => describeStudyChanges(assess(studyKey, project(), edited(change), options)).items;
const STUDIES = ['shortCircuit', 'loadFlow', 'arcFlash', 'voltageDropStudy', 'iec60287', 'motorStart', 'generatorSizing', 'batterySizing', 'cyberCompliance', 'sustainabilityFootprint', 'aStudyNobodyListed'];

test('text no study reads never puts a result out of date', () => {
  const harmless = {
    'cover sheet': p => Object.assign(p.projectMeta, { name: 'New name', client: 'New client', engineer: 'A. Person', revision: '7', issueDate: '2026-12-22', coverNotes: 'x', site: 'North', location: 'Here' }),
    notes: p => { p.cables[0].notes = 'Checked'; p.cables[0].last_modified = '2026-12-22'; p.cables[0].review_status = 'approved'; p.loads[0].notes = 'x'; p.equipment[0].notes = 'x'; },
    'symbol positions': p => p.oneLine.sheets[0].components.forEach(c => Object.assign(c, { x: c.x + 60, y: c.y + 20, rotation: 90, flipped: true, layer: 'l2', labelOffset: { x: 4 }, width: 80 })),
    'the drawn path of a wire': p => Object.assign(p.oneLine.sheets[0].components[0].connections[0], { length: 71.5, points: [{ x: 1, y: 2 }], dir: 'v' }),
    'the sheet itself': p => Object.assign(p.oneLine.sheets[0], { name: 'Renamed', layers: [{ id: 'l2' }] }),
    'results drawn on wires': p => Object.assign(p.oneLine.sheets[0].components[0].connections[0], { loading_kW: 5, voltage_drop_pct: 1.2, faultKA: 9, voltage_from_v: 480 }),
    'a blank cell instead of none': p => { p.cables[0].insulation_type = ''; p.cables[1].shield = null; p.loads[0].phases = ''; p.cables.push({ tag: '', length: '' }); },
    'dates and approval rules': p => { p.designBasis.updatedAt = '2027'; p.designBasis.approvalRules = { reviewer: 'B' }; p.projectMeta.updatedAt = '2027'; },
  };
  Object.entries(harmless).forEach(([what, change]) => STUDIES.forEach(study => {
    assert.equal(assess(study, project(), edited(change)).freshness, 'current', `${what} set off ${study}`);
  }));
});

test('what the app writes down by itself is no change', () => {
  // The first edit of any cable writes these columns on every row, and Load Flow then blamed 13 cables for it.
  const columns = p => p.cables.forEach(cable => Object.assign(cable, { calc_ampacity: '230.00', voltage_drop_pct: '0.4', sizing_warning: 'Requires 250 kcmil', code_reference: 'NEC' }));
  // Optimal Route writes down the tray that each cable was in already.
  const routed = tray => p => p.cables.forEach(cable => { cable.route_segments = [{ type: 'field', length: 4 }, { type: 'tray', tray_id: tray, length: 91 }]; cable.voltage_drop_pct = 0.31; });
  [...STUDIES, 'windLoad', 'tcc'].forEach(study => {
    assert.equal(assess(study, project(), edited(columns)).freshness, 'current', `the worked-out columns set off ${study}`);
    assert.equal(assess(study, project(), edited(routed('TR-1'))).freshness, 'current', `a route through the same tray set off ${study}`);
  });
  assert.deepEqual(wordsFor('loadFlow', p => { columns(p); routed('TR-1')(p); p.cables[2].length = 1200; }), ['CBL-3 length went from 95 to 1200 ft.'], 'the one real change, and nothing else');
  // A cable that no row puts in a tray is in the one of its route, and that decides weights and derating.
  const open = p => { p.cables[0].raceway_ids = []; };
  const words = describeStudyChanges(assess('windLoad', edited(open), edited(p => { open(p); p.cables[0].route_segments = [{ type: 'tray', tray_id: 'TR-2', length: 91 }]; }))).items;
  assert.deepEqual(words, ['CBL-1 raceway from Optimal Route was blank and is now TR-2.']);
});

test('a result saved while those columns still counted stays up to date', () => {
  const provenance = clone(buildStudyProvenance('windLoad', { status: 'pass' }, captureStudyRunContext('windLoad', { scenario: 'base', projectIdentity: { projectName: 'Plant' }, inputs: {}, projectSnapshot: project() })));
  const store = clone(updateRecordStore(null, [provenance]));
  // The record as the older version kept it: with the columns, and under another fingerprint.
  const { [provenance.inputRecord.parts.cables]: cables, ...others } = store.parts;
  Object.assign(cables.rows.f, { calc_ampacity: { v: '230.00' }, sizing_warning: { v: 'x' }, 'route_segments.1.#': { v: 1 }, 'route_segments.1.tray_id': { v: 'TR-1' } });
  store.parts = { ...others, old: cables };
  provenance.inputRecord.parts.cables = 'old';
  const now = after => captureStudyRunContext('windLoad', { scenario: 'base', projectIdentity: { projectName: 'Plant' }, inputs: {}, projectSnapshot: after });
  const verdict = (after, kept) => { forgetSeenRows(); return assessStudyRun('windLoad', { status: 'pass' }, provenance, now(after), {}, kept); };
  assert.equal(verdict(project(), store).freshness, 'current');
  assert.deepEqual(describeStudyChanges(verdict(edited(p => { p.cables[0].length = 96; }), store)).items, ['CBL-1 length went from 95 to 96 ft.']);
  assert.equal(verdict(project(), null).freshness, 'stale', 'without the rows nobody can tell');
});

test('every other field sets off each study that reads that part, also one nobody has thought of', () => {
  const parts = {
    cables: ['length', 'conductor_size', 'raceway_ids', 'operating_voltage', 'someNewField'],
    loads: ['kw', 'description', 'someNewField'],
    equipment: ['voltage', 'someNewField'],
    trays: ['inside_width', 'someNewField'],
  };
  const reads = { cables: ['shortCircuit', 'loadFlow', 'arcFlash', 'voltageDropStudy', 'iec60287', 'sustainabilityFootprint'], loads: ['voltageDropStudy', 'generatorSizing', 'batterySizing', 'motorStart'], equipment: ['generatorSizing', 'motorStart', 'cyberCompliance'], trays: ['iec60287', 'sustainabilityFootprint'] };
  Object.entries(parts).forEach(([part, fields]) => fields.forEach(field => [...reads[part], 'aStudyNobodyListed'].forEach(study => {
    const assessment = assess(study, project(), edited(p => { p[part][0][field] = 'changed'; }));
    assert.equal(assessment.freshness, 'stale', `${part}.${field} did not set off ${study}`);
    assert.equal(assessment.eligible, false);
    assert.ok(describeStudyChanges(assessment).items.length, 'and it says what changed');
  })));
  const drawing = [
    c => { c[1].closed = false; }, c => { c[1].props.rating_a = 600; }, c => { c[0].connections[0].cable.length = 96; },
    c => { c[1].connections = []; }, c => { c.pop(); }, c => { c[0].connections[0].targetPort = 1; }, c => { c[2].impedance = { r: 1, x: 2 }; },
  ];
  drawing.forEach((change, index) => ['shortCircuit', 'loadFlow', 'arcFlash', 'motorStart'].forEach(study => {
    assert.equal(assess(study, project(), edited(p => change(p.oneLine.sheets[0].components))).freshness, 'stale', `drawing change ${index} did not set off ${study}`);
  }));
});

test('a study is left alone by data it does not read', () => {
  const load = p => { p.loads[0].kw = '99'; };
  assert.equal(assess('sustainabilityFootprint', project(), edited(load)).freshness, 'current');
  assert.equal(assess('sagTension', project(), edited(load)).freshness, 'current');
  assert.equal(assess('voltageDropStudy', project(), edited(p => { p.trays[0].inside_width = 24; })).freshness, 'current');
  assert.equal(assess('shortCircuit', project(), edited(p => { p.equipment[0].cyberZone = 'DMZ'; })).freshness, 'current');
  assert.deepEqual(wordsFor('cyberCompliance', p => { p.equipment[0].cyberZone = 'DMZ'; }), ['MCC-101 cyber zone was blank and is now DMZ.']);
  assert.equal(assess('batterySizing', project(), edited(p => { p.projectMeta.maxAmbientTempC = 50; })).freshness, 'current');
  assert.deepEqual(wordsFor('generatorSizing', p => { p.projectMeta.maxAmbientTempC = 50; }), ['The highest ambient in the site data went from 40 to 50 °C.']);
});

test('names each change in words', () => {
  assert.deepEqual(wordsFor('shortCircuit', p => { p.cables[0].length = 300; p.oneLine.sheets[0].components[0].connections[0].cable.length = 300; }), ['CBL-1 length went from 95 to 300 ft.'], 'told once, though the One-Line shows it too');
  assert.deepEqual(wordsFor('voltageDropStudy', p => { p.cables[1].conductor_size = '350 kcmil'; }), ['CBL-2 conductor size went from 4/0 AWG to 350 kcmil.']);
  assert.deepEqual(wordsFor('voltageDropStudy', p => { p.cables[1].length = ''; }), ['CBL-2 length went from 95 ft to blank.']);
  assert.deepEqual(wordsFor('voltageDropStudy', p => { p.cables[1].length = '95'; }), ['CBL-2 length was entered again as 95 ft.'], 'text and a number can be read differently, so it counts');
  assert.deepEqual(wordsFor('voltageDropStudy', p => { p.cables[1].tag = 'CBL-2A'; }), ['CBL-2 is now called CBL-2A.']);
  assert.deepEqual(wordsFor('voltageDropStudy', p => { p.cables.pop(); p.cables.push({ id: 'c9', tag: 'CBL-9', length: 5 }); }), ['CBL-9 was added to the Cable Schedule.', 'CBL-5 was removed from the Cable Schedule.']);
  assert.deepEqual(wordsFor('voltageDropStudy', p => { p.cables.reverse(); }), ['The order of the cables in the Cable Schedule changed.'], 'a reader can take the first match, so the order counts');
  assert.deepEqual(wordsFor('sustainabilityFootprint', p => { p.ductbanks[0].conduits[1].trade_size = '6'; }), ['DB-1 conduit C2 trade size went from 4 to 6 in.']);
  assert.deepEqual(wordsFor('sustainabilityFootprint', p => { p.ductbanks[0].conduits.shift(); }), ['DB-1: conduit C1 was removed.']);
  assert.deepEqual(wordsFor('loadFlow', p => { p.oneLine.sheets[0].components[1].closed = false; }), ['BKR-1 closed went from yes to no.']);
  assert.deepEqual(wordsFor('loadFlow', p => { p.oneLine.sheets[0].components.pop(); p.oneLine.sheets[0].components[1].connections = []; }), ['SWBD-1 was removed from the One-Line.'], 'its wire goes with it');
  assert.deepEqual(wordsFor('loadFlow', p => { p.oneLine.sheets[0].components[1].connections = []; }), ['The line from BKR-1 to SWBD-1 was removed from the One-Line.']);
  assert.deepEqual(describeInputField('props.short_circuit_rating_ka'), { label: 'short circuit rating', unit: 'kA', known: false });
});

test('tells one change on many rows once, and counts what it leaves out', () => {
  assert.deepEqual(wordsFor('voltageDropStudy', p => p.cables.forEach(cable => { cable.length = 10; })), ['The length changed on 5 cables: CBL-1, CBL-2, CBL-3 and 2 more.']);
  const assessment = assess('voltageDropStudy', project(), edited(p => { Object.assign(p.cables[0], { length: 1, conductor_size: '#2 AWG', operating_voltage: 208, phases: 3, power_factor: 0.8 }); }));
  const words = describeStudyChanges(assessment);
  assert.equal(words.first.length, 3);
  assert.equal(words.more, 2);
  assert.equal(words.text, 'Out of date. CBL-1 length went from 95 to 1 ft. CBL-1 conductor size went from 4/0 AWG to #2 AWG. CBL-1 operating voltage went from 480 to 208 V. And 2 more changes.');
});

test('a result saved before records were kept is compared as before, and says it cannot name the change', () => {
  assert.equal(assess('shortCircuit', project(), project(), { legacy: true }).freshness, 'current', 'nothing changed at all');
  const renamed = assess('shortCircuit', project(), edited(p => { p.projectMeta.client = 'New'; }), { legacy: true });
  assert.equal(renamed.freshness, 'stale', 'the old record can\'t tell this from a real change, so it stays careful');
  assert.match(describeStudyChanges(renamed).text, /^Out of date\. The project data changed after this result was saved\. The app kept no list/);
  const other = assess('sagTension', project(), edited(p => { p.loads[0].kw = 1; }), { legacy: true });
  assert.equal(other.freshness, 'stale');
  // A record of a later format is not guessed at either.
  const run = captureStudyRunContext('shortCircuit', { projectSnapshot: project(), scenario: 'base', projectIdentity: { projectName: 'Plant' } });
  const saved = { ...buildStudyProvenance('shortCircuit', { value: 1 }, run), inputRecord: { version: 99, parts: {}, values: {} } };
  const now = captureStudyRunContext('shortCircuit', { projectSnapshot: edited(p => { p.cables[0].length = 1; }), scenario: 'base', projectIdentity: { projectName: 'Plant' } });
  assert.equal(assessStudyRun('shortCircuit', { value: 1 }, saved, now).freshness, 'stale');
  assert.equal(changedInputParts('shortCircuit', null, now.inputRecord), null);
});

test('a renamed project keeps its results, but another scenario does not', () => {
  assert.equal(assess('shortCircuit', project(), project(), { now: { projectIdentity: { projectName: 'Plant 2' } } }).freshness, 'current');
  assert.equal(assess('shortCircuit', project(), project(), { legacy: true, now: { projectIdentity: { projectName: 'Plant 2' } } }).freshness, 'stale');
  const other = assess('shortCircuit', project(), project(), { now: { scenario: 'B' } });
  assert.equal(other.freshness, 'stale');
  assert.deepEqual(describeStudyChanges(other).items, ['This result was run in another scenario, base.']);
});

test('names a changed setting, a study that was run again, and a corrected calculation', () => {
  const settings = method => ({ studySettings: { loadFlow: { baseMVA: 100 }, shortCircuit: { method } }, tccSettings: { settings: { 'MAIN-1': { pickup: 160 } }, componentOverrides: {} }, trayHardwareCatalogCustomProducts: null });
  const change = (study, saved, current) => describeStudyChanges(assess(study, project(), project(), { context: { settings: saved }, now: { settings: current } }));
  assert.deepEqual(change('shortCircuit', settings('IEC'), settings('ANSI')).items, ['The Short Circuit method went from IEC to ANSI.']);
  const otherBase = settings('IEC'); otherBase.studySettings.loadFlow.baseMVA = 10;
  assert.equal(change('shortCircuit', settings('IEC'), otherBase).state, 'current', 'the Load Flow base is not a Short Circuit setting');
  const pickup = settings('IEC'); pickup.tccSettings.settings['MAIN-1'].pickup = 125;
  assert.deepEqual(change('shortCircuit', settings('IEC'), pickup).items, ['The trip setting pickup of MAIN-1 went from 160 to 125.']);
  assert.equal(namedSettingChanges('shortCircuit', null, settings('IEC')), null);

  const used = hash => ({ dependencies: [{ studyKey: 'shortCircuit', resultHash: hash, provenanceHash: `p-${hash}-${Math.random()}` }] });
  const current = { shortCircuit: { freshness: 'current', eligible: true, validity: { state: 'evaluated' } } };
  const rerun = (before, after) => assess('arcFlash', project(), project(), { context: used(before), now: { ...used(after), dependencyAssessments: current } });
  assert.deepEqual(describeStudyChanges(rerun('a', 'b')).items, ['Short Circuit was run again after this study.']);
  assert.equal(rerun('a', 'a').freshness, 'current', 'run again with the same result: nothing this study used is different');
  const gone = assess('arcFlash', project(), project(), { context: used('a'), now: { dependencies: [] } });
  assert.deepEqual(describeStudyChanges(gone).items, ['The Short Circuit result this study used is gone.']);

  const corrected = assess('loadFlow', project(), project(), { context: { calculationRevision: 'load-flow-calculation-v1' }, now: { calculationRevision: undefined } });
  assert.deepEqual(describeStudyChanges(corrected).items, ['The app\'s calculation for this study was corrected after this result was saved.']);
});

test('keeps the rows once, as differences from the newest, and drops what no run needs', () => {
  forgetSeenRows();
  const run = (studyKey, record, capturedAt) => ({ studyKey, capturedAt, inputRecord: record });
  const rows = p => { p.cables = Array.from({ length: 40 }, (_, i) => ({ ...p.cables[0], id: `c${i}`, tag: `CBL-${i}`, length: 95 + i })); return p; };
  const first = captureInputRecord(rows(project()));
  let store = updateRecordStore(null, [run('voltageDropStudy', first, '1'), run('loadFlow', first, '1')]);
  assert.deepEqual(Object.values(store.parts).map(entry => entry.part).sort(), ['cables', 'conduits', 'ductbanks', 'loads', 'oneLine'], 'one copy for both studies, and no part they don\'t read');
  assert.equal(updateRecordStore(store, [run('voltageDropStudy', first, '1'), run('loadFlow', first, '1')]), store, 'nothing is written when nothing changes');
  const second = captureInputRecord(edited(p => { rows(p).cables[2].length = 7; p.cables.splice(3, 1); }));
  store = clone(updateRecordStore(store, [run('voltageDropStudy', second, '2'), run('loadFlow', first, '1')]));
  assert.ok(store.parts[first.parts.cables].base, 'the older rows are a difference');
  forgetSeenRows();
  assert.deepEqual(readRowSet(store, first.parts.cables).rows.map(row => [row.id, row.fields.length]), Array.from({ length: 40 }, (_, i) => [`c${i}`, 95 + i]), 'the same rows in the same order');
  store = updateRecordStore(store, [run('voltageDropStudy', second, '2')]);
  // The voltage drop study reads the conduits too: a cable's conduit decides its resistance and reactance.
  assert.deepEqual(Object.keys(store.parts).sort(), [...new Set([second.parts.cables, second.parts.conduits, second.parts.ductbanks, second.parts.loads])].sort());
  // A damaged or missing store costs the names, never the verdict.
  forgetSeenRows();
  const now = captureInputRecord(project());
  [null, {}, { version: 1, parts: { [second.parts.cables]: { part: 'cables', rows: null } } }].forEach(broken => {
    assert.deepEqual(listInputChanges('voltageDropStudy', second, now, broken), [{ kind: 'changed', part: 'cables' }]);
  });
});

test('a project of 2,000 cables stays within its budget and still names a change', () => {
  forgetSeenRows();
  const big = project();
  big.cables = Array.from({ length: 2000 }, (_, i) => ({
    id: `cbl-${i}`, circuitId: `cbl-${i}`, tag: `CBL-${i}`, name: `CBL-${i}`, from_tag: `MCC-${i % 60}`, to_tag: `PMP-${i}`, length: 20 + ((i * 7919) % 900),
    est_load: ((i * 104729) % 3000) / 10, conductor_size: ['4/0 AWG', '#2 AWG', '350 kcmil'][i % 3], raceway_ids: [`TR-${i % 200}`, `CND-${i}`],
    service_description: `Feeder to pump motor ${i} in process unit ${i % 7}`, conductors: 3, operating_voltage: 480, insulation_type: 'THHN', cable_type: 'Power',
  }));
  const run = (record, capturedAt) => ({ studyKey: 'voltageDropStudy', capturedAt, inputRecord: record });
  const states = Array.from({ length: 12 }, (_, i) => {
    const next = clone(big);
    for (let n = 0; n <= i; n += 1) next.cables[n * 11].length += 5;
    return run(captureInputRecord(next), String(i + 10));
  });
  const store = clone(updateRecordStore(null, states));
  const size = JSON.stringify(store).length;
  assert.ok(size < STORE_BUDGET && size < PART_BUDGET * 1.5, `12 runs on 12 different states take ${size} characters`);
  assert.ok(size < JSON.stringify(big.cables).length / 3);
  forgetSeenRows();
  const now = captureInputRecord(big);
  const changes = listInputChanges('voltageDropStudy', states[1].inputRecord, now, store);
  // 0: 20 + 0 = 20 ft, saved as 25. 11: 20 + (87109 mod 900 = 709) = 729 ft, saved as 734.
  assert.deepEqual(changes.map(({ name, field, before, after }) => [name, field, before, after]), [['CBL-0', 'length', 25, 20], ['CBL-11', 'length', 734, 729]]);
  // A change in a column that was left out is still noticed, and said to be unnamed.
  const described = clone(big); described.cables[5].service_description = 'Another motor';
  assert.ok(listInputChanges('voltageDropStudy', run(now, '1').inputRecord, captureInputRecord(described), store).length);
  // Far past any budget only the verdict is left, and it holds.
  const huge = { cables: Array.from({ length: 40000 }, (_, i) => ({ id: `c${i}`, tag: `CABLE-NUMBER-${i}`, length: i, to_tag: `LOAD-${i}` })) };
  const hugeRecord = captureInputRecord(huge);
  assert.ok(JSON.stringify(updateRecordStore(null, [run(hugeRecord, '1')])).length < STORE_BUDGET + 100);
  huge.cables[39999].length = 0;
  assert.deepEqual(changedInputParts('voltageDropStudy', hugeRecord, captureInputRecord(huge)), ['cables']);
});

test('fingerprints differ for inputs that differ', () => {
  const seen = new Set();
  for (let i = 0; i < 200000; i += 1) seen.add(fingerprintText(`length ${i}`));
  assert.equal(seen.size, 200000);
});

test('leaves an old report assessment readable', () => {
  assert.equal(describeStudyChanges(null).state, 'none');
  assert.equal(describeStudyChanges({ freshness: 'stale', reasons: ['project_inputs_changed'] }).text, 'Out of date. The project data changed after this result was saved.');
  assert.equal(describeStudyChanges({ freshness: 'stale', reasons: [] }).text, 'Out of date.');
  assert.equal(describeStudyChanges({ freshness: 'unknown', reasons: ['missing_provenance'] }).state, 'unknown');
  assert.equal(describeStudyChanges({ freshness: 'current', eligible: true, provenance: { capturedAt: '2026-12-22T10:00:00Z' } }).ranAt, '2026-12-22T10:00:00Z');
  assert.equal(describeStudyChanges({ freshness: 'current', eligible: false, reasons: [] }).text, 'Not complete. The saved result is not complete.');
});

test('a cable that moves to another conduit is not told as a conduit with a new name', () => {
  const inConduit = edited(p => { p.cables[0].conduit_id = 'CND-1'; });
  const { items } = describeStudyChanges(assess('loadFlow', inConduit, edited(p => { p.cables[0].conduit_id = 'CND-2'; })));
  assert.deepEqual(items, ['CBL-1 conduit went from CND-1 to CND-2.']);
  assert.deepEqual(wordsFor('iec60287', p => { p.conduits[0].id = 'x'; p.conduits[0].conduit_id = 'CND-9'; }).slice(0, 1), ['CND-9 was added to the Raceway Schedule.']);
  assert.deepEqual(wordsFor('iec60287', p => { p.ductbanks[0].conduits[1].type = 'PVC Sch 80'; }), ['DB-1 conduit C2 type was blank and is now PVC Sch 80.'], 'the conduit by its own tag, not in small letters');
  assert.equal(describeInputField('props.rated_hp').label, 'rating');
});

test('the default conductor material puts a DC fault study out of date, because a cable that names none takes it', () => {
  assert.deepEqual(wordsFor('dcShortCircuit', p => { p.designBasis.sizingDefaults.conductorMaterial = 'aluminum'; }), ['The default conductor material in the Design Basis was blank and is now aluminum.']);
  assert.deepEqual(wordsFor('dcShortCircuit', p => { p.designBasis.sizingDefaults.voltageDropLimitPct = 5; }), []);
});
