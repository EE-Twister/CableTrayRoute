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

describe('the page and its table', () => {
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
