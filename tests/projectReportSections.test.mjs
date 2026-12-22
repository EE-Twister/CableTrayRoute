import assert from 'assert';
import { buildReportPackage } from '../analysis/reportPackage.mjs';
import { runProjectDesignRules } from '../analysis/projectDesignRules.mjs';
import { buildStudyProvenance, captureStudyRunContext } from '../analysis/studyLifecycle.mjs';
import {
  buildDRCSection,
  generateProjectReport,
  buildHarmonicsSection,
  buildShortCircuitSection,
  renderPackageHTML,
  renderReportHTML,
} from '../analysis/projectReport.mjs';

function lifecycleOptions(studyKey, result) {
  const context = captureStudyRunContext(studyKey, {
    projectSnapshot: { project: 'report-test' },
    inputs: { studyKey, revision: 1 },
    options: { mode: 'test' },
    scenario: 'Base',
    projectIdentity: { projectId: 'report-test', projectName: 'Report Test' },
  });
  return {
    studyProvenance: { [studyKey]: buildStudyProvenance(studyKey, result, context, { validity: 'evaluated' }) },
    currentStudyContext: context,
  };
}

const shortCircuitData = {
  'bus-1': {
    equipmentTag: 'SWBD-101',
    threePhaseKA: 25.26,
    lineToGroundKA: 18.4,
    lineToLineKA: 21.9,
    doubleLineGroundKA: 20.1,
    prefaultKV: 0.48,
  },
};
const shortCircuit = buildShortCircuitSection(
  { shortCircuit: shortCircuitData },
  {},
  lifecycleOptions('shortCircuit', shortCircuitData),
);

assert.equal(shortCircuit.rows[0].id, 'SWBD-101');
assert.equal(shortCircuit.rows[0].i3ph_kA, 25.26);
assert.equal(shortCircuit.rows[0].resultValidity, 'evaluated');
assert.equal(shortCircuit.rows[0].freshness, 'current');
assert.equal(shortCircuit.rows[0].resultEligibility, 'eligible');

const shortCircuitSummary = buildShortCircuitSection({
  shortCircuit: {
    status: 'Run',
    availableFaultKa: 22.4,
    updatedAt: '2026-05-01T12:05:00.000Z',
  },
});

assert.deepStrictEqual(shortCircuitSummary.rows, []);
assert.equal(shortCircuitSummary.summary.status, 'Freshness unknown');
assert.equal(shortCircuitSummary.summary.availableFaultKa, undefined);
assert.equal(shortCircuitSummary.summary.updatedAt, '2026-05-01T12:05:00.000Z');

const harmonicsData = {
    'BUS-H1': {
      ithd: 12.4,
      vthd: 6.2,
      limit: 5,
      warning: true,
      calculationStatus: 'screening-only',
    },
    'BUS-H2': {
      ithd: 9.1,
      vthd: null,
      limit: 5,
      warning: null,
      calculationStatus: 'screening-only',
    },
};
const harmonics = buildHarmonicsSection(
  { harmonics: harmonicsData },
  {},
  lifecycleOptions('harmonics', harmonicsData),
);
assert.equal(harmonics.rows[0].warning, 'Above screening threshold — PCC study required');
assert.equal(harmonics.rows[1].warning, 'Not evaluated');
assert.ok(harmonics.rows.every(row => row.calculationStatus === 'screening-only'));
assert.equal(shortCircuitSummary.empty, false);

const drc = buildDRCSection([{
  ruleId: 'DRC-04',
  severity: 'error',
  location: 'CBL-SWBD-XFMR-101',
  message: 'Equipment grounding conductor is undersized.',
  remediation: 'Increase the grounding conductor size.'
}]);
assert.equal(drc.rows[0].component, 'CBL-SWBD-XFMR-101');

const drcPkg = buildReportPackage({ sections: ['drc'] }, { drc });
const drcHtml = renderPackageHTML(drcPkg, {});
assert.match(drcHtml, /report-finding-list/);
assert.match(drcHtml, /CBL-SWBD-XFMR-101/);
assert.doesNotMatch(drcHtml, /<th>Remediation<\/th>/);
assert.doesNotMatch(drcHtml, /all rules passed/);

{
  const html = section => renderPackageHTML(buildReportPackage({ sections: ['drc'] }, { drc: section }), {});
  const none = buildDRCSection([]);
  assert.deepEqual([none.pass, none.status], [false, 'not-checked'], 'no findings and no run is not a pass');
  assert.match(html(none), /Not checked\. No design rule had anything to work with\./);

  const tray = { tray_id: 'T1', inside_width: 12, tray_depth: 4, tray_type: 'ladder' };
  const cable = { tag: 'C1', cable_type: 'Power', conductors: 3, conductor_size: '#4 AWG', cable_od: 1.1, ground_size: '#8 AWG', raceway_ids: 'T1', cable_group: 'LV', est_load: 60, ocpd_rating: 70 };
  const full = runProjectDesignRules({ trays: [tray], cables: [cable] });
  assert.equal(buildDRCSection(full.findings, full).pass, true);
  assert.match(html(buildDRCSection(full.findings, full)), /Every rule could check everything it applies to/);
  const partly = runProjectDesignRules({ trays: [tray], cables: [{ ...cable, ocpd_rating: '' }] });
  assert.equal(buildDRCSection(partly.findings, partly).pass, false);
  assert.match(html(buildDRCSection(partly.findings, partly)), /not everything was checked[\s\S]*No breaker or fuse rating is entered: C1\./);

  // An accepted error was printed as "Accepted: No".
  const project = { trays: [tray], cables: [{ ...cable, est_load: 200 }] };
  const open = runProjectDesignRules(project).findings.find(finding => finding.severity === 'error');
  const accepted = runProjectDesignRules(project, { acceptedFindings: [{ key: open.acceptedKey, signature: open.acceptedSignature, note: 'x' }] });
  const section = buildDRCSection(accepted.findings, accepted);
  assert.deepEqual([section.errors, section.accepted, section.rows.find(row => row.severity === 'error').accepted], [0, 1, 'Yes']);
}

{
  const report = generateProjectReport({});
  const html = renderReportHTML(report);
  assert.doesNotMatch(html, /No clashes detected|No issues found/);
  assert.match(html, /Not checked\. Clash detection needs two or more trays/);
}

const summaryPkg = buildReportPackage({ sections: ['shortCircuit'] }, { shortCircuit: shortCircuitSummary });
const summaryHtml = renderPackageHTML(summaryPkg, {});
assert.match(summaryHtml, /Freshness unknown/);
assert.doesNotMatch(summaryHtml, /22\.4 kA/);
assert.doesNotMatch(summaryHtml, />status<\/td>/i);

const pkg = buildReportPackage({
  sections: ['toc', 'cables', 'shortCircuit', 'lighting'],
}, { shortCircuit });
const html = renderPackageHTML(pkg, {});

assert.match(html, /SWBD-101/);
assert.match(html, /25\.26/);
for (const entry of pkg.sections.toc.entries) {
  assert.match(html, new RegExp(`id="rpt-${entry.key}"`), `missing rendered anchor for ${entry.key}`);
}

console.log('project report section tests passed');

// Conduit fill in the report uses the shared NEC area table, fractional trade sizes and count-based limits
(function testReportConduitFill() {
  const cables = ['A', 'B', 'C'].map(n => ({ id: n, cable_area: 0.12, route_preference: 'CND-1' }));
  const report = generateProjectReport({
    cables,
    conduits: [{ conduit_id: 'CND-1', conduit_type: 'EMT', trade_size: '3/4' }],
  });
  const row = report.fill.conduits[0];
  assert.strictEqual(row.areaIn2, 0.53, 'EMT 3/4 internal area is 0.533 in2 (not a 3 inch pipe)');
  assert.strictEqual(row.tradeSizeIn, 0.75);
  assert.strictEqual(row.limitPct, 40, 'three cables use the 40% limit');
  assert.ok(Math.abs(row.fillIn2 - 0.36) < 1e-9);
  assert.strictEqual(row.status, 'over', '0.36 / 0.533 = 67.5% exceeds 40%');

  const single = generateProjectReport({
    cables: [{ id: 'S', cable_area: 0.2, route_preference: 'CND-2' }],
    conduits: [{ conduit_id: 'CND-2', conduit_type: 'EMT', trade_size: '1' }],
  }).fill.conduits[0];
  assert.strictEqual(single.limitPct, 53, 'one cable uses the 53% limit');
  assert.strictEqual(single.status, 'ok');
  console.log('✓ report conduit fill');
})();

// Report tray fill follows the Tray Fill study (NEC 392.22(A) table areas), not width x depth x 50 %
(function testReportTrayFill() {
  const cables = Array.from({ length: 6 }, (_, i) => ({
    id: `C${i}`, conductors: 3, conductor_size: '#12 AWG', cable_area: 0.5, route_preference: 'T-1',
  }));
  const tray = { tray_id: 'T-1', tray_type: 'Ladder', inside_width: 12, tray_depth: 4 };
  const row = generateProjectReport({ cables, trays: [tray] }).fill.trays[0];
  // 6 x 0.5 = 3.0 in2 against the 392.22(A)(1)(b) allowance for a 12 in ladder tray (Table 392.22(A)(1), 14.0 in2)
  assert.strictEqual(row.limitPct, 100);
  assert.ok(Math.abs(row.usedPct - (3.0 / 14.0) * 100) < 0.1, `used ${row.usedPct}%`);
  assert.strictEqual(row.status, 'ok');
  const overloaded = generateProjectReport({
    cables: Array.from({ length: 35 }, (_, i) => ({ id: `D${i}`, conductors: 3, conductor_size: '#12 AWG', cable_area: 0.5, raceway_ids: ['T-2'] })),
    trays: [{ ...tray, tray_id: 'T-2' }],
  }).fill.trays[0];
  assert.strictEqual(overloaded.status, 'over');
  console.log('✓ report tray fill');
})();

// An accepted error is not an open one, but it is still there.
{
  const finding = { ruleId: 'DRC-04', severity: 'error', location: 'C1', message: 'EGC too small', isAccepted: true };
  const section = buildDRCSection([finding], { summary: { status: 'passed' }, coverage: [] });
  const text = renderPackageHTML(buildReportPackage({ sections: ['drc'] }, { drc: section }), {});
  assert.ok(text.includes('No open errors. A reviewer accepted some findings as a risk'));
  assert.ok(!text.includes('Every rule could check everything it applies to'));
}
console.log('accepted design rule errors in the report');
