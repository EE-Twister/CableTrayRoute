// The XLSX export skipped Clash Detection and Spool Sheets: their rows live in the base report, and the
// report package marks both sections unavailable, so the generic sheet writer passed over them.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const store = {};
globalThis.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = String(value); },
  removeItem: key => { delete store[key]; }
};

const { generateProjectReport, constructionWorkbookSheets } = await import('../analysis/projectReport.mjs');
const { buildReportPackage } = await import('../analysis/reportPackage.mjs');

const trays = [
  { tray_id: 'T1', start_x: 0, start_y: 0, start_z: 10, end_x: 20, end_y: 0, end_z: 10, inside_width: 12, tray_depth: 4, width: 12, height: 4 },
  { tray_id: 'T2', start_x: 10, start_y: -5, start_z: 10, end_x: 10, end_y: 5, end_z: 10, inside_width: 12, tray_depth: 4, width: 12, height: 4 }
];
const baseReport = generateProjectReport({ trays, cables: [], projectName: 'X' });

describe('construction tables in the report workbook', () => {
  it('writes the clash and spool rows the printed report shows', () => {
    const pkg = buildReportPackage({ sections: ['clashes', 'spools'] }, {});
    assert.equal(pkg.sections.clashes.unavailable, true, 'the package itself has no rows for them');
    const sheets = constructionWorkbookSheets(pkg.sections, baseReport);
    assert.deepEqual(sheets.map(sheet => sheet.sheetName), ['Clashes', 'Spools']);

    const [clashes, spools] = sheets;
    assert.deepEqual(clashes.aoa[0], ['Tray A', 'Tray B', 'Severity', 'Min Gap (ft)', 'Description']);
    assert.equal(clashes.aoa.length - 1, baseReport.clashes.clashes.length);
    assert.ok(baseReport.clashes.clashes.length > 0, 'the crossing trays clash');
    assert.deepEqual(clashes.aoa[1].slice(0, 2), [baseReport.clashes.clashes[0].trayA, baseReport.clashes.clashes[0].trayB]);

    assert.equal(spools.aoa[0][0], 'Spool');
    assert.equal(spools.aoa.length - 1, baseReport.spools.spools.length);
    assert.ok(spools.aoa.slice(1).every(row => row.every(value => value !== undefined && value !== null)));
  });

  it('writes only the sections the user selected', () => {
    const pkg = buildReportPackage({ sections: ['spools'] }, {});
    assert.deepEqual(constructionWorkbookSheets(pkg.sections, baseReport).map(sheet => sheet.sheetName), ['Spools']);
    assert.deepEqual(constructionWorkbookSheets({}, baseReport), []);
  });

  it('writes a header row when no trays clash', () => {
    const apart = generateProjectReport({ trays: [trays[0]], cables: [], projectName: 'X' });
    const [clashes] = constructionWorkbookSheets({ clashes: {} }, apart);
    assert.equal(clashes.aoa.length, 1);
  });
});
