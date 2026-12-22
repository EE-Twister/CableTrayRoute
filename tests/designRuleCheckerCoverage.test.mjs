/** What the Design Rule Checker looks at: schedule assignments, parallel sets, and what it says when it can't look. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatDrcReport, runDRC } from '../analysis/designRuleChecker.mjs';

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
    assert.equal(result.summary.status, 'passed');
  });

  it('says the trays were not checked instead of PASSED when no cable is in any of them', () => {
    const result = runDRC({ trays: [tray('T1'), tray('T2')], cables: [cable('C1')], trayCableMap: {} });
    assert.equal(result.summary.errors, 0);
    assert.deepEqual([result.summary.passed, result.summary.status], [false, 'incomplete']);
    assert.match(rules(result, 'DRC-01')[0].message, /2 of 2 trays were not checked .*: T1, T2/);
    assert.match(formatDrcReport(result), /Status: NOT FULLY CHECKED/);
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
