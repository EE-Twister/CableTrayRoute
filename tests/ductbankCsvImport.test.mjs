/**
 * The Ductbank Route page could not read its own CSV files. An export and the
 * template start with "# version" lines; the import took the first one as the
 * header, cleared the table and saved blank rows: one 4 in PVC conduit became
 * three 1/2 in EMT rows. Cells were not quoted either, so a tag with a comma
 * moved every later column.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildDuctbankCsv,
  DUCTBANK_CABLE_CSV,
  DUCTBANK_CONDUIT_CSV,
  importDuctbankCsv,
  readDuctbankCsv
} from '../src/ductbank-route/csvModel.mjs';

const META = { version: '1.0.0', timestamp: '2026-12-21T00:00:00.000Z' };
const C1 = { conduit_id: 'C1', conduit_type: 'PVC Sch 40', trade_size: '4', x: '0', y: '0' };
const CABLE = {
  tag: 'CBL01', cable_type: 'Power', diameter: '1.3', conductors: '3', conductor_size: '#2 AWG', insulation_thickness: '0.05',
  weight: '3.5', est_load: '115', conduit_id: 'C1', conductor_material: 'Copper', insulation_type: 'THHN', insulation_rating: '90',
  voltage_rating: '600V', shielding_jacket: ''
};
const conduitCsv = rows => buildDuctbankCsv(DUCTBANK_CONDUIT_CSV.headers, rows, META);
const cableCsv = rows => buildDuctbankCsv(DUCTBANK_CABLE_CSV.headers, rows, META);

/** Import text into a table that already has a row; returns the table and the messages shown. */
async function importInto(source, table) {
  const state = { rows: ['row already entered'], messages: [] };
  state.replaced = await importDuctbankCsv({ text: async () => source }, table, {
    replaceRows: rows => { state.rows = rows; },
    report: message => { state.messages.push(message); }
  });
  return state;
}

describe('ductbank CSV import', () => {
  it('reads the page\'s own conduit export', async () => {
    const source = conduitCsv([C1]);
    assert.match(source, /^# version: 1\.0\.0\n# timestamp: [^\n]+\nconduit_id,conduit_type,trade_size,x,y\nC1,PVC Sch 40,4,0,0$/);
    const state = await importInto(source, DUCTBANK_CONDUIT_CSV);
    assert.deepEqual(state, { rows: [C1], messages: [], replaced: true });
  });

  it('reads the page\'s own cable export, with commas, quotes and # in it', async () => {
    const rows = [
      { ...CABLE, tag: 'P-101, spare' },
      { ...CABLE, tag: '#1 "main" 6" pump' },
      { ...CABLE, tag: '=A1', conductor_size: '4/0 AWG' }
    ];
    const state = await importInto(cableCsv(rows), DUCTBANK_CABLE_CSV);
    assert.deepEqual(state.rows, rows);
    assert.deepEqual(state.messages, []);
  });

  it('reads a file saved again by a spreadsheet', async () => {
    const source = '\uFEFF# version: 1.0.0,,,,\r\n"# timestamp: 2026-12-21, 8:00",,,,\r\n,,,,\r\nconduit_id,conduit_type,trade_size,x,y\r\nC1,PVC Sch 40,4,0,0\r\n,,,,\r\n';
    assert.deepEqual((await importInto(source, DUCTBANK_CONDUIT_CSV)).rows, [C1]);
  });

  it('keeps the table when the file cannot be used', async () => {
    const cases = [
      ['', DUCTBANK_CONDUIT_CSV, /The file is empty/],
      ['# version: 1.0.0\n# type: note', DUCTBANK_CONDUIT_CSV, /The file is empty/],
      ['tag,length\nA,1', DUCTBANK_CONDUIT_CSV, /no conduit_id, conduit_type, trade_size columns/],
      // The cable file picked for the conduit table, and the other way round.
      [cableCsv([CABLE]), DUCTBANK_CONDUIT_CSV, /no conduit_type, trade_size columns/],
      [conduitCsv([C1]), DUCTBANK_CABLE_CSV, /no tag, cable_type/],
      ['conduit_id;conduit_type;trade_size\nC1;EMT;1', DUCTBANK_CONDUIT_CSV, /no conduit_id/],
      [conduitCsv([]), DUCTBANK_CONDUIT_CSV, /no conduit rows/],
      [conduitCsv([C1, { ...C1, conduit_type: 'HDPE' }]), DUCTBANK_CONDUIT_CSV, /Row 2: conduit type "HDPE"/],
      // A spreadsheet turns 1/2 into a date; it must not become a 1/2 in EMT row.
      [conduitCsv([{ ...C1, trade_size: '2-Jan' }]), DUCTBANK_CONDUIT_CSV, /Row 1: trade size "2-Jan" is not available for PVC Sch 40/],
      [conduitCsv([{ ...C1, conduit_type: '', trade_size: '' }]), DUCTBANK_CONDUIT_CSV, /Row 1: conduit type ""/],
      [cableCsv([CABLE]).replace('CBL01', '6" pump'), DUCTBANK_CABLE_CSV, /quotation mark/]
    ];
    for (const [source, table, message] of cases) {
      const state = await importInto(source, table);
      assert.equal(state.replaced, false, String(message));
      assert.deepEqual(state.rows, ['row already entered'], String(message));
      assert.equal(state.messages.length, 1);
      assert.match(state.messages[0], message);
      assert.match(state.messages[0], /table was not changed\.$/);
    }
    const unreadable = await importDuctbankCsv({ text: async () => { throw new Error('gone'); } }, DUCTBANK_CONDUIT_CSV, {
      replaceRows: () => assert.fail('the table must stay'), report: () => {}
    });
    assert.equal(unreadable, false);
  });

  it('names the values a cable list does not have', async () => {
    const state = await importInto(cableCsv([CABLE, { ...CABLE, conductor_material: 'CU', est_load: 'n/a' }]), DUCTBANK_CABLE_CSV);
    assert.equal(state.replaced, true);
    assert.match(state.messages[0], /Row 2: conductor_material "CU"; Row 2: est_load "n\/a"/);
  });

  it('accepts a hand-made file without x, y and the optional cable columns', () => {
    assert.equal(readDuctbankCsv('trade_size,conduit_id,conduit_type\n1/2,C1,EMT', DUCTBANK_CONDUIT_CSV).error, '');
    const { voltage_rating: _voltage, shielding_jacket: _jacket, ...rest } = CABLE;
    assert.equal(readDuctbankCsv(buildDuctbankCsv(Object.keys(rest), [rest]), DUCTBANK_CABLE_CSV).error, '');
  });
});

describe('Ductbank Route page', () => {
  const page = fs.readFileSync(new URL('../src/pages/ductbankroute.js', import.meta.url), 'utf8');

  it('replaces its tables only through the checked import', () => {
    assert.match(page, /wireDuctbankCsvImport\('importConduits',DUCTBANK_CONDUIT_CSV/);
    assert.match(page, /wireDuctbankCsvImport\('importCables',DUCTBANK_CABLE_CSV/);
    assert.match(page, /new Blob\(\[buildDuctbankCsv\(headers,rows,meta\)\]/);
    assert.doesNotMatch(page, /split\(','\)\)/, 'no hand-made CSV splitting');
  });
});
