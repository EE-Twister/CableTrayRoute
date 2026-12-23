import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { buildLoadFlowSection, renderPackageHTML } from '../analysis/projectReport.mjs';
import { buildStudyCasesSection } from '../analysis/studyCaseReport.mjs';
import { reviewBeforeRunText } from '../analysis/reviewAge.mjs';
import { buildReportPackage } from '../analysis/reportPackage.mjs';

const anchors = html => [...html.matchAll(/<(?:header|nav|section) class="report-[^"]*" id="rpt-([^"]+)"/g)].map(match => match[1]);
const columnsOf = (html, id) => (html.split(`id="rpt-${id}"`)[1].match(/<thead>(.*?)<\/thead>/s)?.[1].match(/<th>/g) || []).length;
const savedStudy = {
  studyKey: 'loadFlow', label: 'Out of date', statusReason: 'Out of date. CBL-1 length went from 95 to 1200 ft.', eligible: false,
  runAt: '2026-12-23T04:41:21.944Z', calculationVersion: '7', units: { voltage: 'pu' }, studyOptions: { baseMVA: 100 }
};

describe('The project report on paper', () => {
  it('prints the sections in the order of its table of contents, saved studies included', () => {
    const plain = key => ({ key, title: key, headers: [{ key: 'a', label: 'A' }], rows: [{ a: 1 }] });
    const pkg = buildReportPackage({
      sections: ['cover', 'toc', 'revisions', 'assumptions', 'siteData', 'equipment', 'loads', 'raceways', 'routing', 'drc', 'loadFlow', 'studyCases'],
      studyContextIndex: { loadFlow: savedStudy }
    }, {
      siteData: plain('siteData'), equipment: plain('equipment'), loads: plain('loads'), raceways: plain('raceways'), routing: plain('routing'),
      drc: { key: 'drc', status: 'passed', rows: [], coverage: [] }, loadFlow: { key: 'loadFlow', empty: true }, studyCases: plain('studyCases')
    });
    const html = renderPackageHTML(pkg, {});
    const contents = [...html.matchAll(/<li><a href="#rpt-([^"]+)">/g)].map(match => match[1]);
    assert.deepEqual(anchors(html), ['cover', 'toc', ...contents]);
    assert.ok(contents.includes('study-index'), 'Saved Studies is in the contents');
  });

  it('keeps the two wide tables to six columns, with nothing dropped', () => {
    const row = {
      studyKey: 'loadFlow', study: 'Load Flow', case: 'Case 1', shown: 'Yes', results: 'Lowest 0.961 pu', state: 'Current', why: '',
      runAt: '2026-12-23 04:41 UTC', review: 'Reviewed by A', note: 'Summer', verdict: 'Near the limit', answer: 'Every bus is in range.', nearest: null
    };
    const pkg = buildReportPackage({ sections: ['studyCases'], studyContextIndex: { loadFlow: savedStudy } }, { studyCases: buildStudyCasesSection([row]) });
    const html = renderPackageHTML(pkg, {});
    assert.ok(columnsOf(html, 'study-index') <= 6);
    assert.ok(columnsOf(html, 'studyCases') <= 6);
    ['Load Flow, Case 1', 'active case', 'Summer', 'Near the limit', 'Lowest 0.961 pu', 'Reviewed by A', 'base mva: 100', 'voltage: pu'].forEach(text => assert.ok(html.includes(text), text));
    assert.ok(!html.includes('2026-12-23T04:41:21.944Z'), 'a time, not program text');
    assert.ok((html.match(/None recorded/g) || []).length === 0, 'what is missing is named once');
    assert.equal(pkg.sections.studyCases.headers.length, 11, 'the workbook keeps its columns');
  });

  it('rounds load flow as the study page does and gives the same loading', () => {
    const line = { id: 'c1', componentLabel: 'CBL-1', from: 'A', to: 'B', P: -61.1371, Q: -34.1565 };
    const data = { buses: [{ id: 'MCC-101', Vm: 0.997926, Va: -0.0466606, voltageKV: 0.479004, Pd: 20.2174, Qd: 12.5296 }, { id: 'S', Vm: 1, Va: -0.0007, voltageKV: 0.48, Pd: 0, Qd: 0 }], lines: [line] };
    const section = {
      ...buildLoadFlowSection({ loadFlow: data }, {}, {
        withholdIneligible: false,
        precomputedAssessments: { loadFlow: { present: true, eligible: true, validity: 'evaluated', freshness: 'current', label: 'Up to date' } },
        branchLoadings: result => [{ line: result.lines[0], loadingPct: 27.4, checked: false, basis: 'NEC Table 310.16' }]
      })
    };
    const html = renderPackageHTML(buildReportPackage({ sections: ['loadFlow'] }, { loadFlow: section }), {});
    const cells = html.replace(/\s+/g, '');
    assert.ok(cells.includes('<td>MCC-101</td><td>0.9979</td><td>0.479</td><td>-0.05</td><td>20.2</td><td>12.5</td>'));
    assert.ok(cells.includes('<td>1.0000</td><td>0.480</td><td>0.00</td>'), 'no minus sign on a rounded zero');
    assert.ok(cells.includes('<td>-61.1</td><td>-34.2</td><td>27</td>'));
    assert.match(html, /held against: NEC Table 310\.16/);
  });

  it('says when a review is older than the result it stands under', () => {
    // The sample's review of 16 July stood under a result of 23 December as if that person had seen it.
    const approval = { reviewedBy: 'Sample Engineer', approvedAt: '2026-07-16', status: 'pending' };
    assert.match(reviewBeforeRunText(approval, '2026-12-23T12:00:00.000Z'), /run again on 2026-12-23, after the review of 2026-07-16\. The new result has not been reviewed\./);
    assert.equal(reviewBeforeRunText({ ...approval, approvedAt: '2026-12-23' }, '2026-12-23T12:00:00.000Z'), '');
    assert.equal(reviewBeforeRunText({ ...approval, reviewedBy: '' }, '2026-12-23T12:00:00.000Z'), '');
    const html = renderPackageHTML(buildReportPackage({ sections: ['loadFlow'] }, { loadFlow: { key: 'loadFlow', empty: true, approval, studyMetadata: { runAt: '2026-12-23T12:00:00.000Z' } } }), {});
    assert.match(html, /The new result has not been reviewed/);
  });

  it('lets cells wrap in columns as wide as their words', () => {
    // Fixed equal columns with "nowrap" printed long names over the next columns.
    const page = readFileSync(new URL('../projectreport.html', import.meta.url), 'utf8');
    const rule = page.match(/\.report-preview \.report-table td \{([^}]*)\}/)[1];
    assert.match(rule, /white-space: normal/);
    assert.doesNotMatch(page, /\.report-table \{[^}]*table-layout: fixed/);
  });
});
