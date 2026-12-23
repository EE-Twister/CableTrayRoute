/** The Submittal Package states compliance only from this project's own checks. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildComplianceStatements, complianceRows } from '../analysis/complianceStatements.mjs';
import { complianceSectionHtml } from '../src/components/complianceStatementView.mjs';
import { runProjectDesignRules } from '../analysis/projectDesignRules.mjs';

const tray = (id, extra = {}) => ({ tray_id: id, inside_width: 12, tray_depth: 4, tray_type: 'ladder', ...extra });
// #4 copper: 85 A at 75 °C against a 60 A load, 70 A at 60 °C against a 70 A breaker, #8 EGC per Table 250.122.
// One 1.1 in cable is 0.95 in2 of the 14 in2 that Table 392.22(A) Column 1 allows in a 12 in ladder tray.
const cable = (tag, extra = {}) => ({
  tag, cable_type: 'Power', conductors: 3, conductor_size: '#4 AWG', conductor_material: 'Copper', cable_od: 1.1,
  ground_size: '#8 AWG', raceway_ids: 'T1', cable_group: 'LV Power', est_load: 60, ocpd_rating: 70, length: 100,
  cable_rating: 600, operating_voltage: 480, ...extra
});
const build = (project, options) => buildComplianceStatements({ trays: [tray('T1')], cables: [cable('C1'), cable('C2')], ...project }, options);
const row = (compliance, subject) => compliance.statements.find(statement => statement.subject === subject);
const noClaim = text => assert.ok(!/fill does not exceed|spans comply|All cables are selected|in accordance with/.test(text), text);

describe('code compliance statements', () => {
  it('complies where every item was checked and none failed', () => {
    const compliance = build({});
    for (const subject of ['Cable tray fill', 'Cable ampacity', 'Cable voltage rating', 'Overcurrent protection of conductors', 'Equipment grounding conductors', 'Separation of cable groups']) {
      assert.equal(row(compliance, subject).status, 'complies', `${subject}: ${row(compliance, subject).text}`);
    }
    assert.equal(compliance.openErrors.length, 0);
  });

  it('counts trays, and names the compartments beside them', () => {
    const divided = { trays: [tray('T1', { num_slots: 2 })], cables: [cable('C1', { slot_index: 0 }), cable('C2', { slot_index: 1 })] };
    assert.match(row(build(divided), 'Cable tray fill').text, /^1 tray with 2 compartments checked\./);
  });

  it('states support spans from the saved Support Span result, and only for the trays it checked', () => {
    const none = row(build({}), 'Support spans');
    assert.equal(none.status, 'not-checked');
    assert.match(none.text, /No Support Span study is saved\..*Support Span page/);
    const current = { supportSpan: { eligible: true, freshness: 'current', validity: { state: 'evaluated' } } };
    const say = (trays, inputs = {}, studyAssessments = current) => row(build({}, { studyAssessments, studies: { supportSpan: { mode: 'schedule', inputs: { loadClass: '16A', plannedSpan_ft: 12, ...inputs }, trays } } }), 'Support spans');
    // Class 16A is 50 lb/ft on 16 ft. 25 lb/ft: 50% of the rating, 16 x sqrt(50 / 25) = 22.6 ft.
    const good = { tray_id: 'T1', maxSpan: 22.6, utilizationRatio: 0.5, status: 'pass', reason: '' };
    assert.deepEqual([say([good]).status, say([good]).text], ['complies', '1 tray checked as class 16A, for cable load only. Supports every 12 ft are close enough.']);
    assert.equal(say([good], { plannedSpan_ft: null }).status, 'not-confirmed', 'no span was planned');
    assert.match(say([{ ...good, maxSpan: 10, status: 'fail' }]).text, /^T1: supports every 12 ft, and the longest span allowed is 10 ft\./);
    assert.equal(say([{ ...good, maxSpan: 10, status: 'fail' }]).status, 'does-not-comply');
    assert.equal(say([{ ...good, maxSpan: 14.6, utilizationRatio: 1.2, status: 'warn' }]).status, 'not-confirmed');
    assert.deepEqual([say([{ ...good, tray_id: 'T9' }]).status, say([{ ...good, maxSpan: null, reason: 'A cable weight is missing.' }]).status], ['not-checked', 'not-checked']);
    assert.match(say([good], {}, { supportSpan: { eligible: false, freshness: 'stale', present: true } }).text, /out of date|not confirmed/);
  });

  it('does not say that something complies because a reviewer accepted the finding', () => {
    const acceptAll = project => runProjectDesignRules(project).findings
      .map(finding => ({ key: finding.acceptedKey, signature: finding.acceptedSignature, note: 'Accepted' }));
    // No EGC on the only cable, a 100 A breaker on a #4 (70 A at 60 °C), and a tray with no width.
    const noEgc = { trays: [tray('T1')], cables: [cable('C1', { ground_size: '' })] };
    const overBreaker = { trays: [tray('T1')], cables: [cable('C1', { ocpd_rating: 100 })] };
    const noWidth = { trays: [tray('T1'), tray('T2', { inside_width: '' })], cables: [cable('C1'), cable('C2', { raceway_ids: 'T2' })] };
    for (const [project, subject] of [[noEgc, 'Equipment grounding conductors'], [overBreaker, 'Overcurrent protection of conductors'], [noWidth, 'Cable tray fill']]) {
      const statement = row(buildComplianceStatements(project, { acceptedFindings: acceptAll(project) }), subject);
      assert.equal(statement.status, 'not-confirmed', `${subject}: ${statement.text}`);
      assert.match(statement.text, /Accepted by a reviewer, not confirmed by the app/);
    }
  });

  it('does not confirm tray fill or separation while a cable has no raceway', () => {
    const compliance = build({ cables: [cable('C1'), cable('C2'), cable('C3', { raceway_ids: '' })] });
    for (const subject of ['Cable tray fill', 'Separation of cable groups']) {
      assert.equal(row(compliance, subject).status, 'not-confirmed');
      assert.match(row(compliance, subject).text, /Not counted, because it has no raceway: C3\./);
    }
    assert.equal(row(compliance, 'Overcurrent protection of conductors').status, 'complies');
  });

  it('claims nothing for an empty project', () => {
    const compliance = buildComplianceStatements({});
    assert.deepEqual([...new Set(compliance.statements.map(statement => statement.status))], ['not-checked']);
    const html = complianceSectionHtml(compliance, '2023');
    noClaim(html);
    assert.ok(!html.includes('>Complies<'));
    assert.match(html, /Nothing was checked, so no errors are listed\./);
  });

  it('names the tray that is over its fill, in the page and in the spreadsheet', () => {
    // Sixteen 1.1 in cables: 16 x 0.950 = 15.2 in2 of 14 in2, which is 108.6%.
    const cables = Array.from({ length: 16 }, (_, index) => cable(`C${index}`));
    const compliance = build({ cables });
    assert.equal(row(compliance, 'Cable tray fill').status, 'does-not-comply');
    assert.match(row(compliance, 'Cable tray fill').text, /T1.*108\.6%/);
    assert.equal(compliance.openErrors[0].ruleId, 'DRC-01');
    assert.match(complianceSectionHtml(compliance, '2023'), /DRC-01, T1/);
    const rows = complianceRows(compliance);
    assert.deepEqual(rows.find(cells => cells[0] === 'Cable tray fill').slice(1, 3), ['NEC 392.22', 'Does not comply']);
    assert.ok(rows.some(cells => cells[0] === 'DRC-01' && cells[1] === 'T1'));
  });

  it('names what is missing', () => {
    const compliance = build({ cables: [cable('C1'), cable('C2', { cable_od: '', diameter: '', est_load: '', ocpd_rating: '', cable_rating: '' })] });
    assert.deepEqual(['Cable tray fill', 'Cable ampacity', 'Overcurrent protection of conductors', 'Cable voltage rating'].map(subject => row(compliance, subject).status),
      ['not-checked', 'not-checked', 'not-checked', 'not-checked']);
    assert.match(row(compliance, 'Cable ampacity').text, /No load current is entered: C2 @ T1\./);
    assert.match(row(compliance, 'Overcurrent protection of conductors').text, /No breaker or fuse rating is entered: C2\./);
    assert.match(row(compliance, 'Cable voltage rating').text, /No cable rating is entered: C2\./);
  });

  it('does not vouch for the ampacity of cables outside a tray or above 30 °C', () => {
    const text = row(build({ cables: [cable('C1'), cable('C2', { raceway_ids: '' }), cable('C3', { ambient_temp: 45 })] }), 'Cable ampacity');
    assert.equal(text.status, 'not-checked');
    assert.match(text.text, /not in a tray, so its ampacity is not checked here: C2/i);
    assert.match(text.text, /Ambient above 30 °C.*: C3/);
  });

  it('fails a cable rated below its circuit voltage', () => {
    const compliance = build({ cables: [cable('C1', { operating_voltage: 4160 })] });
    assert.deepEqual([row(compliance, 'Cable voltage rating').status, row(compliance, 'Cable voltage rating').text],
      ['does-not-comply', 'C1: rated 600 V on a 4160 V circuit.']);
  });

  it('an open warning is not compliance', () => {
    const compliance = build({ cables: [cable('C1', { ground_size: '' })] });
    assert.equal(row(compliance, 'Equipment grounding conductors').status, 'not-confirmed');
  });

  it('an accepted error is still not compliance, and carries its reason', () => {
    const project = { trays: [tray('T1')], cables: [cable('C1', { operating_voltage: 480, est_load: 200 })] };
    const open = runProjectDesignRules(project).findings.find(finding => finding.ruleId === 'DRC-03');
    const compliance = buildComplianceStatements(project, {
      acceptedFindings: [{ key: open.acceptedKey, signature: open.acceptedSignature, note: 'Load is diversified', reviewedBy: 'J. Smith' }]
    });
    assert.equal(compliance.openErrors.length, 0);
    assert.equal(row(compliance, 'Cable ampacity').status, 'does-not-comply');
    assert.match(row(compliance, 'Cable ampacity').text, /Accepted as a risk by J\. Smith.*Reason: Load is diversified/);
  });

  it('fails a tray that fails in the package\'s own Tray Fill Summary even when the saved route avoids it', () => {
    const cables = Array.from({ length: 16 }, (_, index) => cable(`C${index}`));
    const routeResults = cables.map(({ tag }) => ({ cable: tag, status: 'Routed', total_length: 10, breakdown: [{ segment: 1, tray_id: 'T2', length: 10 }] }));
    const compliance = build({ trays: [tray('T1'), tray('T2', { inside_width: 36 })], cables, routeResults });
    assert.equal(row(compliance, 'Cable tray fill').status, 'does-not-comply');
    assert.match(row(compliance, 'Cable tray fill').text, /T1: with the cables that the Cable Schedule puts in it/);
  });

  it('says when the package names another edition than the checks use', () => {
    assert.equal(build({}, { necEdition: '2023' }).editionNote, '');
    assert.match(build({}, { necEdition: '2020' }).editionNote, /checks use NEC 2023\. This package names NEC 2020/);
  });

  it('matches the design rule check of the workflow sample: two grounding errors, spans not checked', () => {
    const sample = JSON.parse(readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));
    const compliance = buildComplianceStatements({ ...sample, routeResults: sample.settings.latestRouteResults });
    assert.deepEqual(compliance.openErrors.map(finding => finding.location), ['CBL-SWBD-XFMR-101', 'CBL-XFMR-LP-102']);
    assert.equal(row(compliance, 'Equipment grounding conductors').status, 'does-not-comply');
    // The currents come from the Load List, as in the Cable Schedule. The rows of the schedule hold none.
    assert.equal(row(compliance, 'Cable ampacity').status, 'complies');
    assert.match(row(compliance, 'Cable ampacity').text, /^12 power cable runs checked/);
    noClaim(complianceSectionHtml(compliance, '2023'));
  });

  it('the page builds the section and the sheet from these statements, with no fixed claim left', () => {
    const page = readFileSync(new URL('../src/pages/submittal.js', import.meta.url), 'utf8');
    noClaim(page);
    assert.match(page, /complianceSectionHtml\(currentCompliance\(info\)/);
    assert.match(page, /addSheet\('Compliance', complianceRows\(currentCompliance\(info\)\)\)/);
  });
});
