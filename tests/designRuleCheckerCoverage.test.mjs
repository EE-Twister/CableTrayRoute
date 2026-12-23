/** What the Design Rule Checker looks at: schedule assignments, parallel sets, and what it says when it can't look. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatDrcReport, runDRC } from '../analysis/designRuleChecker.mjs';
import { ruleCoverageTableHtml, ruleOutcomeBarHtml } from '../src/components/ruleCoverageView.mjs';

const tray = (id, extra = {}) => ({ tray_id: id, inside_width: 6, tray_depth: 4, tray_type: 'ladder', ...extra });
const cable = (name, extra = {}) => ({
  tag: name, cable_type: 'Power', conductors: 3, conductor_size: '#4 AWG', conductor_material: 'Copper', cable_od: 1.1,
  ground_size: '#8 AWG', ...extra
});
const rules = (result, id) => result.findings.filter(finding => finding.ruleId === id);

describe('trays filled from the Cable Schedule', () => {
  // Fourteen 3/C #4 cables of 1.1 in OD in a 6 in ladder tray: 14 x 0.950 = 13.3 in2, where Table 392.22(A)
  // Column 1 allows 7 in2.
  const cables = Array.from({ length: 14 }, (_, index) => cable(`C${index}`, { raceway_ids: 'T1' }));

  it('checks the assigned cables when nothing has been routed yet', () => {
    const result = runDRC({ trays: [tray('T1')], cables, trayCableMap: {} });
    assert.equal(rules(result, 'DRC-01')[0].severity, 'error');
    assert.equal(rules(result, 'DRC-05').length, 0, 'an assigned cable is not unrouted');
    assert.deepEqual([result.summary.passed, result.summary.status], [false, 'failed']);
  });

  it('keeps the route of a routed cable, and does not change the map it was given', () => {
    const trayCableMap = { T2: cables };
    const result = runDRC({ trays: [tray('T1'), tray('T2', { inside_width: 36 })], cables, trayCableMap });
    assert.deepEqual(rules(result, 'DRC-01').map(finding => finding.severity), ['info'], 'only the note that T1 is empty');
    assert.deepEqual(Object.keys(trayCableMap), ['T2']);
    // The cables have no load current or breaker rating, so those rules could not look at them.
    assert.equal(result.summary.status, 'incomplete');
    assert.equal(result.coverage.find(rule => rule.ruleId === 'DRC-01').status, 'passed');
  });

  it('says the trays were not checked instead of PASSED when no cable is in any of them', () => {
    const result = runDRC({ trays: [tray('T1'), tray('T2')], cables: [cable('C1')], trayCableMap: {} });
    assert.equal(result.summary.errors, 0);
    assert.deepEqual([result.summary.passed, result.summary.status], [false, 'not-checked']);
    assert.match(rules(result, 'DRC-01')[0].message, /2 of 2 trays were not checked .*: T1, T2/);
    assert.match(formatDrcReport(result), /Status: NOT CHECKED/);
  });
});

describe('OCPD against conductor ampacity (DRC-09)', () => {
  const drc09 = row => rules(runDRC({ trays: [], cables: [cable('F1', row)] }), 'DRC-09');

  it('uses the 75 °C column above 100 A: 3/0 on 200 A is 200 A, not 165 A', () => {
    assert.deepEqual(drc09({ conductor_size: '3/0 AWG', ocpd_rating: 200 }), []);
  });

  it('adds up parallel sets', () => {
    // 4 sets of 600 kcmil: 4 x 420 = 1680 A on 1600 A. 4 sets of 500 kcmil: 4 x 380 = 1520 A.
    assert.deepEqual(drc09({ conductor_size: '600 kcmil', parallel_count: 4, ocpd_rating: 1600 }), []);
    const [short] = drc09({ conductor_size: '500 kcmil', parallel_count: 4, ocpd_rating: 1600 });
    assert.match(short.message, /4 sets of 500 kcmil copper has 1520 A/);
    assert.match(short.detail, /380 A for each of 4 parallel sets.*240\.4\(C\)/);
  });

  it('reports a size it cannot look up', () => {
    const [metric] = drc09({ conductor_size: '35 mm²', ocpd_rating: 100 });
    assert.match(metric.message, /was not checked against its 100 A OCPD: 35 mm² is a metric size/);
  });

  it('applies the parallel minimum of 1/0 to any spelling', () => {
    const drc07 = size => rules(runDRC({ trays: [], cables: [cable('P1', { conductor_size: size, parallel_count: 2, length: 50 })] }), 'DRC-07');
    assert.equal(drc07('3-#2 CU')[0].severity, 'error');
    assert.deepEqual(drc07('3-#1/0 CU'), []);
  });
});

describe('a cable in a ductbank', () => {
  it('is no pass when it names the ductbank and no conduit in it', () => {
    // Before: the tray passed, the conduit rule said "No conduits in this project", and the whole run read Passed.
    const project = racewayIds => runDRC({
      trays: [tray('T1', { inside_width: 12 })], ductbanks: [{ tag: 'DB-1', conduits: racewayIds === 'DB-1' ? [] : [{ conduit_id: 'C1', type: 'PVC Sch 40', trade_size: '4' }] }],
      cables: [cable('S1', { cable_type: 'Signal', raceway_ids: 'T1' }), cable('S2', { cable_type: 'Signal', raceway_ids: racewayIds, diameter: 0.5 })],
    });
    const open = project('DB-1');
    const fill = open.coverage.find(entry => entry.ruleId === 'DRC-10');
    assert.equal(fill.status, 'not-checked');
    assert.match(fill.note, /no conduit of it is named: DB-1/);
    assert.equal(open.summary.status, 'incomplete');
    assert.equal(project('C1').coverage.find(entry => entry.ruleId === 'DRC-10').status, 'passed');
  });
});

describe('what each rule could look at', () => {
  // 12 in ladder tray: Table 392.22(A) Column 1 allows 14 in2; one 1.1 in cable is 0.95 in2.
  // #4 copper is 85 A at 75 °C against 60 A of load; 70 A at 60 °C against a 70 A breaker;
  // Table 250.122 asks for #8 copper at 100 A or less.
  const full = extra => cable('C1', {
    raceway_ids: 'T1', cable_group: 'LV Power', est_load: 60, ocpd_rating: 70, length: 100, ...extra
  });
  const run = (rows, options) => runDRC({ trays: [tray('T1', { inside_width: 12 })], cables: rows, trayCableMap: {} }, options);
  const rule = (result, id) => result.coverage.find(entry => entry.ruleId === id);

  it('passes only when every rule with something to check could check it', () => {
    const result = run([full()]);
    assert.equal(result.summary.status, 'passed', formatDrcReport(result));
    assert.deepEqual([rule(result, 'DRC-01').status, rule(result, 'DRC-03').status, rule(result, 'DRC-04').status, rule(result, 'DRC-09').status],
      ['passed', 'passed', 'passed', 'passed']);
    assert.equal(rule(result, 'DRC-10').status, 'none', 'no conduits: nothing to check, which is not a pass');
    assert.equal(result.summary.rules.passed + result.summary.rules.nothingToCheck, result.coverage.length);
    assert.equal(result.summary.rules.notChecked, 0);
  });

  for (const [field, id, reason] of [
    ['est_load', 'DRC-03', /No load current is entered: C1 @ T1\./],
    ['ocpd_rating', 'DRC-09', /No breaker or fuse rating is entered: C1\./],
    ['ocpd_rating', 'DRC-04', /No breaker or fuse rating is entered: C1\./],
  ]) {
    it(`${id} is not checked without ${field}`, () => {
      const result = run([full({ [field]: '' })]);
      assert.equal(result.summary.errors, 0);
      assert.equal(result.summary.status, 'incomplete');
      assert.equal(rule(result, id).status, 'not-checked');
      assert.match(rule(result, id).note, reason);
      assert.match(formatDrcReport(result), new RegExp(`${id}  .*Not checked \\(1 not checked\\)`));
    });
  }

  it('a check that is switched off is not a pass', () => {
    const result = run([full()], { skipGrounding: true });
    assert.equal(rule(result, 'DRC-04').status, 'skipped');
    assert.equal(result.summary.status, 'incomplete');
    assert.equal(result.findings.filter(finding => finding.ruleId === 'DRC-04').length, 0);
  });

  it('counts a cable with no tag instead of leaving it out', () => {
    const result = run([full(), full({ tag: '' })]);
    assert.match(rule(result, 'DRC-09').note, /The cable has no tag: row 2\./);
    assert.equal(result.summary.status, 'incomplete');
  });

  it('a tray with only a typed fill area is not checked against NEC 392.22', () => {
    const result = runDRC({ trays: [tray('T1', { current_fill: 2 })], cables: [], trayCableMap: {} });
    assert.equal(rule(result, 'DRC-01').status, 'not-checked');
    assert.equal(result.summary.status, 'not-checked');
  });

  it('conduits with no cables are not checked', () => {
    const conduits = [{ conduit_id: 'CDT-1', type: 'EMT', trade_size: '2' }];
    const result = runDRC({ trays: [], conduits, cables: [], trayCableMap: {} });
    assert.equal(rule(result, 'DRC-10').status, 'not-checked');
    assert.match(rule(result, 'DRC-10').note, /No cable is assigned to it: CDT-1\./);
  });

  it('keeps an error first and still says what was not checked', () => {
    // #12 copper on a 70 A breaker: NEC 240.4(D) allows 20 A.
    const result = run([full({ conductor_size: '#12 AWG' }), full({ tag: 'C2', ocpd_rating: '' })]);
    const ocpd = rule(result, 'DRC-09');
    assert.deepEqual([ocpd.status, ocpd.errors, ocpd.notChecked], ['failed', 1, 1]);
    assert.equal(result.summary.status, 'failed');
  });

  it('treats an item the reviewer accepted as dealt with', () => {
    const rows = [full({ conductor_size: '35 mm²' })];
    const first = run(rows);
    const open = first.findings.filter(finding => finding.notEvaluated);
    assert.ok(open.length > 0);
    const result = run(rows, { acceptedFindings: open.map(finding => ({ key: finding.acceptedKey, signature: finding.acceptedSignature, note: 'Checked by hand' })) });
    assert.equal(rule(result, 'DRC-09').status, 'accepted');
  });
});

// #4 copper carries 85 A at 75 °C and 30 °C ambient (NEC Table 310.16).
describe('power cables the rules used to pass over', () => {
  const full = (extra = {}) => cable('C1', { raceway_ids: 'T1', conductors: 3, conductor_size: '#4 AWG', conductor_material: 'Copper', cable_od: 1.1, ground_size: '#8 AWG', cable_group: 'P', est_load: 60, ocpd_rating: 70, ...extra });
  const run = (cables, extra = {}) => runDRC({ trays: [tray('T1')], cables, trayCableMap: {}, ...extra });
  const rule = (result, id) => result.coverage.find(entry => entry.ruleId === id);

  it('checks a power cable whatever its type is called', () => {
    assert.equal(run([full()]).summary.status, 'passed');
    for (const type of ['VFD Power', 'MV Power', 'Feeder', '']) {
      assert.equal(rule(run([full(), full({ tag: 'C2', cable_type: type, est_load: 900 })]), 'DRC-03').errors, 1, type);
    }
    for (const type of ['Control', 'Signal', 'Instrument', 'Data', 'Fiber', 'Communication']) {
      assert.equal(rule(run([full({ cable_type: type, est_load: 900 })]), 'DRC-03').status, 'none', type);
    }
  });

  it('does not pass the ampacity of a cable it did not look at', () => {
    // 85 A x 0.75 at 50 °C is 64 A (NEC Table 310.15(B)(1)(1)), less than the 80 A load.
    const hot = run([full({ ambient_temp: 50, est_load: 80 })]);
    assert.deepEqual([rule(hot, 'DRC-03').status, hot.summary.passed], ['not-checked', false]);
    const conduit = run([full(), full({ tag: 'C2', raceway_ids: 'K1', est_load: 900 })], { conduits: [{ conduit_id: 'K1', type: 'EMT', trade_size: '3' }] });
    assert.deepEqual([rule(conduit, 'DRC-03').status, conduit.summary.passed], ['incomplete', false]);
    assert.match(rule(conduit, 'DRC-03').note, /Not in a tray.*C2/);
  });

  it('does not pass a barrier between two groups while a third cable has no group', () => {
    const slots = tray('T1', { num_slots: 2, slot_groups: '{"0":"A","1":"B"}' });
    const cables = [full({ cable_group: 'A' }), full({ tag: 'C2', cable_group: 'B' }), full({ tag: 'C3', cable_group: '', slot_index: 0 })];
    assert.equal(rule(runDRC({ trays: [slots], cables: cables.slice(0, 2), trayCableMap: {} }), 'DRC-02').status, 'passed');
    assert.equal(rule(runDRC({ trays: [slots], cables, trayCableMap: {} }), 'DRC-02').status, 'not-checked');
  });

  // NEC Chapter 9, Table 1: one cable may fill 53%. Table 4, PVC Schedule 40: 4 in has 12.554 in2, 1 in has 0.832 in2.
  // A 1.1 in cable takes 0.950 in2, which is 7.6% of the 4 in conduit and 114% of the 1 in conduit.
  const bank = (tag, conduits) => ({ tag, conduits: conduits.map(([id, size]) => ({ conduit_id: id, type: 'PVC Sch 40', trade_size: size })) });
  const copiesOf = ductbanks => ductbanks.flatMap(db => db.conduits.map(conduit => ({ ...conduit, ductbankTag: db.tag, tray_id: `${db.tag}-${conduit.conduit_id}` })));
  const fillOf = (cables, ductbanks, conduits = []) => rule(run(cables, { ductbanks, conduits }), 'DRC-10');

  it('checks the fill of ductbank conduits, whether or not the conduit list repeats them', () => {
    const ductbanks = [bank('DB1', [['DB1-C1', '4'], ['DB1-C2', '1'], ['DB1-C3', '']])];
    for (const conduits of [[], copiesOf(ductbanks)]) {
      const inside = id => fillOf([full({ raceway_ids: id })], ductbanks, conduits);
      assert.deepEqual([inside('DB1-C1').status, inside('DB1-C1').checkedItems], ['passed', ['DB1-C1']]);
      assert.deepEqual([inside('DB1-C2').status, inside('DB1-C2').errors], ['failed', 1]);
      assert.deepEqual([inside('DB1-C3').status, inside('DB1-C3').missed[0].reason], ['not-checked', 'no listed conduit type and trade size']);
      assert.equal(inside('T1').missed.length, 3, 'as with other conduits, all of them empty is not checked');
      const noOd = fillOf([full({ raceway_ids: 'DB1-C1', cable_od: '' })], ductbanks, conduits);
      assert.deepEqual([noOd.status, noOd.missed.map(entry => entry.item)], ['not-checked', ['DB1-C1']]);
    }
  });

  it('keeps conduit C1 of one ductbank apart from C1 of another', () => {
    const ductbanks = [bank('DB1', [['C1', '4']]), bank('DB2', [['C1', '1']])];
    for (const conduits of [[], copiesOf(ductbanks)]) {
      const both = fillOf([full({ raceway_ids: 'DB1-C1' }), full({ tag: 'C2', raceway_ids: 'db2-c1' })], ductbanks, conduits);
      assert.deepEqual([both.checkedItems, both.errors], [['DB1-C1', 'DB2-C1'], 1]);
      const unclear = fillOf([full({ raceway_ids: 'C1' })], ductbanks, conduits);
      assert.deepEqual([unclear.status, unclear.missed.map(entry => entry.item)], ['not-checked', ['C1']]);
      assert.match(unclear.note, /More than one conduit has this ID/);
    }
    assert.equal(fillOf([full({ raceway_ids: 'DB1-C1' })], ductbanks.slice(0, 1)).checked, 1, 'a full name also fits an ID that occurs once');
  });

  it('takes the Cable Schedule raceway when the routed tray is no longer in the project', () => {
    const cables = [full(), full({ tag: 'C2' })];
    const removed = run(cables, { trayCableMap: { GONE: [cables[1]] }, routedCableNames: new Set(['C2']) });
    // Two cables in T1, so the separation rule has something to look at.
    assert.equal(rule(removed, 'DRC-02').checked, 1);
    const elsewhere = run(cables, { trays: [tray('T1'), tray('T2')], trayCableMap: { T2: [cables[1]] }, routedCableNames: new Set(['C2']) });
    assert.equal(rule(elsewhere, 'DRC-02').status, 'none');
  });
});

describe('the page and its table', () => {
  it('counts a tray with compartments as one tray', () => {
    const divided = tray('T1', { num_slots: 2, inside_width: 24 });
    const cables = [cable('C1', { raceway_ids: 'T1', slot_index: 0 }), cable('C2', { raceway_ids: 'T1', slot_index: 1 }), cable('C3', { raceway_ids: 'T2' })];
    const result = runDRC({ trays: [divided, tray('T2', { inside_width: 24 })], cables, trayCableMap: {} });
    const fill = result.coverage.find(entry => entry.ruleId === 'DRC-01');
    assert.deepEqual([fill.checked, fill.compartments, fill.checkedItems.length], [2, 3, 3]);
    assert.match(ruleCoverageTableHtml(result.coverage), /<td>2 \(3 compartments\)<\/td>/);
    assert.match(formatDrcReport(result), /Cable tray fill: Passed \(2 \(3 compartments\) checked\)/);
  });

  it('shows not checked in grey, never as a pass', () => {
    const { coverage, summary } = runDRC({ trays: [tray('T1')], cables: [cable('C1', { raceway_ids: 'T1' })], trayCableMap: {} });
    const table = ruleCoverageTableHtml(coverage);
    assert.match(table, /Overcurrent protection of conductors[\s\S]*?viz-badge--na[\s\S]*?Not checked[\s\S]*?No breaker or fuse rating is entered: C1\./);
    assert.match(ruleOutcomeBarHtml(summary.rules), /Not checked or partly checked 3/);
  });

  it('escapes what the user typed', () => {
    const { coverage } = runDRC({ trays: [], cables: [cable('<img src=x>')], trayCableMap: {} });
    assert.ok(!ruleCoverageTableHtml(coverage).includes('<img'));
  });
});
