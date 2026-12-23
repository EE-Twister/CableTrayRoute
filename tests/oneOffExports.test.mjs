/**
 * The files a page hands out: the rows under their own headings, with the values the page shows.
 */
import assert from 'node:assert/strict';
import { exportPanelSchedule } from '../exportPanelSchedule.js';
import { buildSegmentRows, buildSummaryRows } from '../resultsExport.mjs';
import { setPanels } from '../dataStore.mjs';
import { it } from 'node:test';
import { pageEntry } from './helpers/oneOffPageList.mjs';
import { openAlone, openOnSample, runPageCases } from './helpers/samplePages.mjs';

/** Presses a page's export button and answers with the lines of the file. */
async function fileOf(page, selector) {
  const blobs = [];
  URL.createObjectURL = blob => { blobs.push(blob); return 'blob:export'; };
  URL.revokeObjectURL = () => {};
  const button = page.document.querySelector(selector);
  assert.equal(button.disabled, false, `${selector} can be pressed`);
  button.click();
  await page.wait(100);
  assert.equal(blobs.length, 1, 'one file was made');
  assert.deepEqual(page.problems, []);
  return (await blobs[0].text()).split(/\r?\n/);
}

async function solve(page, form) {
  page.document.querySelector(form).requestSubmit();
  await page.wait(300);
  return page;
}

await runPageCases(import.meta.url, {
  /** Every row of this file was blank. */
  async 'Differential Protection CSV'() {
    const page = await solve(await openAlone(pageEntry('differentialprotection')), '#diff-form');
    const lines = await fileOf(page, '#export-btn');
    assert.equal(lines[0], 'Parameter,Value');
    assert.ok(lines.includes('CT1 ratio,300'), lines.slice(0, 6).join(' / '));
    assert.ok(lines.includes('Trip determination,NO TRIP'));
  },
  /** The button did nothing: "row.map is not a function". */
  async 'Lightning Protection material list'() {
    const page = await solve(await openAlone(pageEntry('lightningprotection')), '#lp-form');
    const lines = await fileOf(page, '#export-bom-btn');
    assert.match(lines[0], /Lightning Protection Preliminary BOM/);
    assert.ok(lines.some(line => /^Roof support spacing,[\d.]+,ft$/.test(line)));
    assert.ok(lines.some(line => line.startsWith('# calculationVersion,')));
  },
  /** Seventeen lines about the study stood between the headings and the hours. */
  async 'Quasi-Dynamic CSV'() {
    const page = await solve(await openOnSample(pageEntry('quasidynamic')), '#qd-form');
    const lines = await fileOf(page, '#export-csv-btn');
    assert.match(lines[0], /^hour,loadScale,genScale,converged,/);
    assert.match(lines[1], /^0,[\d.]+,[\d.]+,true,/);
    assert.ok(lines.some(line => line.startsWith('"calculationVersion"')));
  },
});

it('names a panel in Excel as the page does, by its tag', () => {
  let name;
  let rows;
  globalThis.XLSX = { utils: { book_new: () => ({}), aoa_to_sheet: data => { rows = data; return {}; }, book_append_sheet() {} }, writeFile: (_book, file) => { name = file; } };
  setPanels([{ id: 'lp-101', tag: 'LP-101', phases: 1, circuitCount: 2 }]);
  exportPanelSchedule('lp-101');
  assert.deepEqual(rows[0], ['Panel', 'LP-101']);
  assert.match(name, /^LP-101_/);
});

it('names each reason for a refused raceway once in the route file', () => {
  const result = { cable: 'C1', exclusions: [{ reason: 'group_mismatch' }, { reason: 'over_capacity' }, ...Array.from({ length: 3000 }, () => ({ reason: 'group_mismatch' }))] };
  assert.equal(buildSegmentRows([result])[0].reason_codes, 'group_mismatch; over_capacity');
  assert.equal(buildSummaryRows([result])[0].reason_codes, 'group_mismatch; over_capacity');
});
