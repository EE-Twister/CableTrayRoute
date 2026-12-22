// CSV files written by the Load List, Raceway Schedule and Admin pages: a value
// must come back as it was typed, and text from an imported file must not run
// as a formula when a spreadsheet opens the export.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { installFakeTableDom } from './helpers/fakeTableDom.mjs';
import { csvRow, parseDelimitedRows } from '../utils/csv.mjs';

const { loadsToCSV } = await import('../src/pages/loadlist.mjs');
installFakeTableDom();
const dataStore = await import('../dataStore.mjs');
const source = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const load = {
  source: 'MCC-1', tag: 'P-101', description: '12" pump', manufacturer: 'Acme, Inc.', model: '=HYPERLINK("http://x.test","open")',
  voltage: '480', kw: '10', powerFactor: '0.85', efficiency: '92', loadFactor: '80', demandFactor: '100', phases: '3',
  notes: 'Check seal\nBefore start-up', panelId: '-5', breaker: '-LP1'
};

for (const [name, delimiter] of [['CSV file', ','], ['copied table', '\t']]) {
  test(`Load List ${name}: inch marks, line breaks and formulas come back as typed`, () => {
    const text = loadsToCSV([load, { ...load, tag: 'P-102', notes: 'tab\there' }], delimiter);
    const [header, first, second, ...rest] = parseDelimitedRows(text, delimiter);
    assert.equal(rest.length, 0, 'one row per load');
    assert.equal(first.length, header.length);
    const cell = (row, key) => row[header.indexOf(key)];
    ['tag', 'description', 'manufacturer', 'model', 'notes', 'panelId', 'breaker'].forEach(key => assert.equal(cell(first, key), load[key], key));
    assert.equal(cell(second, 'notes'), 'tab\there');
    // As a spreadsheet sees it: text, not a formula; a negative number stays a number.
    assert.ok(text.includes(`"'=HYPERLINK(""http://x.test"",""open"")"`));
    assert.ok(text.includes(`${delimiter}-5${delimiter}'-LP1${delimiter}`));
  });
}

test('reads the files other programs and older versions wrote', () => {
  // An older Load List export doubled the inch mark without quoting the cell.
  assert.deepEqual(parseDelimitedRows('tag,description\r\nP-1,12"" pump\r\nP-2,24" fan\r\n\r\nP-3,"a, ""b"""\r\n'),
    [['tag', 'description'], ['P-1', '12" pump'], ['P-2', '24" fan'], ['P-3', 'a, "b"']]);
  assert.deepEqual(parseDelimitedRows(''), []);
  assert.equal(csvRow(['a\tb', -5, '=x', 'c,d'], '\t'), '"a\tb"\t-5\t\'=x\t"c,d"');
});

test('raceway CSV for CAD guards text and keeps negative coordinates as numbers', () => {
  dataStore.setTrays([{ tray_id: '=cmd', start_x: -5, start_y: '-1.5', start_z: 0, end_x: 10, end_y: 0, end_z: 0, inside_width: 24, tray_depth: 4, material: 'Steel, HDG' }]);
  dataStore.setConduits([{ conduit_id: '@C1', type: 'EMT', material: 'Steel', trade_size: '1 1/2"', start_x: -2, start_y: 0, start_z: 0, end_x: 1, end_y: 0, end_z: 0, capacity: '' }]);
  const lines = dataStore.exportToCad('csv').split('\n');
  assert.equal(lines[2], `'=cmd,-5,-1.5,0,10,0,0,24,4,"Steel, HDG"`);
  assert.equal(lines[5], `'@C1,EMT,Steel,"1 1/2""",-2,0,0,1,0,0,`);
});

test('the audit log and BIM difference exports use the shared cell writer', () => {
  const audit = source('src/admin.js');
  const auditExport = audit.slice(audit.indexOf('function exportAuditCsv()'), audit.indexOf('// ── Modal helper'));
  assert.match(auditExport, /csvRow\(headers\.map/);
  const raceway = source('src/racewayschedule.js');
  const bimExport = raceway.slice(raceway.indexOf('function downloadBimCsv('), raceway.indexOf('function createModalField('));
  assert.match(bimExport, /map\(values => csvRow\(values\)\)/);
  [auditExport, bimExport].forEach(text => assert.doesNotMatch(text, /replace(All)?\(/));
});
