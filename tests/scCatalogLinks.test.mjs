import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { readOrderingPage } from '../analysis/scOrderingTables.mjs';
import { resolveCurveLink, seriesCoversKv } from '../analysis/scCatalogLinks.mjs';
import { applyCurveLinks } from '../scripts/linkScCatalogCurves.mjs';
import { withLinkedCurve } from '../src/protectiveDevices/linkedCurve.mjs';
import { createTccCatalogHydrator } from '../src/protectiveDevices/tccCatalogHydrator.mjs';

// Positions are invented; the layout mimics S&C's ordering tables (a banner, header cells that give the TCC
// number under the word TCC, and rows of a rating followed by catalog numbers).
const word = (text, x, y) => ({ text, x, y, width: text.length * 5 });
const syntheticPage = () => [
  word('14', 200, 700), word('4', 214, 700), word('kV', 224, 700), word('Nominal,', 240, 700),
  word('TCC', 160, 660), word('TCC', 260, 660),
  word('153-2', 160, 650), word('119-2', 260, 650),
  word('25E', 100, 600), word('612025', 160, 600), word('712025', 260, 600),
  word('—', 100, 585), word('5E', 100, 570), word('612005', 160, 570), word('—', 260, 570),
  word('50E', 100, 555), word('612050●', 160, 555), word('712050', 260, 555)
];

describe('reading an S&C ordering table by position', () => {
  const entries = readOrderingPage(syntheticPage());
  const byNumber = Object.fromEntries(entries.map(entry => [entry.catalogNumber, entry]));

  it('pairs each catalog number with its row rating and the header cell above its column', () => {
    assert.deepEqual(entries.map(entry => entry.catalogNumber), ['612025', '712025', '612005', '612050', '712050']);
    assert.equal(byNumber['612025'].rating, '25E');
    assert.equal(byNumber['612025'].tcc, '153-2');
    assert.equal(byNumber['712025'].tcc, '119-2');
    assert.equal(byNumber['612005'].rating, '5E');
  });

  it('reads a split decimal in the voltage banner and keeps the not-E-rated mark', () => {
    assert.equal(byNumber['612025'].nominalKv, 14.4);
    assert.equal(byNumber['612050'].notERated, true);
    assert.equal(byNumber['612025'].notERated, false);
  });
});

const curveRecord = (id, tcc, series, rating) => ({
  id, name: `S&C ${series} ${rating} (TCC ${tcc})`, series, settings: { ratingLabel: rating }, curveProfiles: [{ curve: [{ current: 1, time: 1 }, { current: 2, time: 0.5 }] }]
});
const curves = [
  curveRecord('sc_tcc_153_2_2_25e', '153-2-2', 'Type SMU-20 (14.4 kV)', '25E'),
  curveRecord('sc_tcc_153_2_3_4_25e', '153-2-3-4', 'Type SMU-40 (14.4 and 25 kV)', '25E'),
  curveRecord('sc_tcc_153_2_4_25e', '153-2-4', 'Type SMU-20 (25 and 34.5 kV)', '25E')
];

describe('resolving a curve record', () => {
  it('reads the voltages a series names, as lists and as inclusive ranges', () => {
    assert.ok(seriesCoversKv('Type SMU-20 (14.4, 25, and 34.5 kV)', 25));
    assert.ok(!seriesCoversKv('Type SMU-20 (14.4, 25, and 34.5 kV)', 7.2));
    assert.ok(seriesCoversKv('Type SM-4 and SM-5', 7.2), 'a series with no voltage covers any');
    assert.ok(seriesCoversKv('Type SM-4 and SM-5 (4.16-14.4 kV)', 7.2));
    assert.ok(seriesCoversKv('Type SMU-40 (14.4-25 kV)', 25) && !seriesCoversKv('Type SMU-40 (14.4-25 kV)', 4.8));
    assert.ok(seriesCoversKv('Type SM-4 (7.2-14.4 kV) and SM-5 (4.16, 7.2, and 14.4 kV)', 4.16));
  });

  it('uses the voltage class and, when two product groups share a TCC number, the product', () => {
    const entry = { tcc: '153-2', rating: '25E', nominalKv: 14.4 };
    assert.equal(resolveCurveLink(entry, curves).status, 'ambiguous');
    assert.equal(resolveCurveLink(entry, curves, 'SMU-20').record.id, 'sc_tcc_153_2_2_25e');
    assert.equal(resolveCurveLink(entry, curves, 'SMU-40').record.id, 'sc_tcc_153_2_3_4_25e');
  });

  it('does not borrow the curve published for another product, even as the only match', () => {
    const only = [curveRecord('sc_tcc_153_2_2_30e', '153-2-2', 'Type SMU-20 (14.4 kV)', '30E')];
    const entry = { tcc: '153-2', rating: '30E', nominalKv: 14.4 };
    assert.equal(resolveCurveLink(entry, only, 'SMU-20').status, 'linked');
    assert.equal(resolveCurveLink(entry, only, 'SM-5').status, 'none');
  });

  it('finds nothing for a rating or voltage no curve covers', () => {
    assert.equal(resolveCurveLink({ tcc: '153-2', rating: '30E', nominalKv: 14.4 }, curves).status, 'none');
    assert.equal(resolveCurveLink({ tcc: '153-2', rating: '25E', nominalKv: 4.8 }, curves).status, 'none');
    assert.equal(resolveCurveLink({ tcc: null, rating: '25E', nominalKv: 14.4 }, curves).status, 'none');
  });
});

const table = { file: 'sb252-31.pdf', url: 'https://example.test/252-31.pdf', title: 'Bulletin', accessedOn: '2026-12-05', sha256: 'abc', entries: [
  { page: 10, catalogNumber: '612025', nominalKv: 14.4, rating: '25E', tcc: '153-2', notERated: false },
  { page: 10, catalogNumber: '612030', nominalKv: 14.4, rating: '30E', tcc: '153-2', notERated: false },
  { page: 10, catalogNumber: '999999', nominalKv: 14.4, rating: '25E', tcc: '153-2', notERated: false },
  { page: 11, catalogNumber: '999999', nominalKv: 25, rating: '25E', tcc: '153-2', notERated: false }
] };
const catalog = number => ({ id: `sc_${number}`, manufacturer: 'S&C Electric', series: 'SMU-20', catalogNumber: number, curve: null, curveProfiles: null, sourceDocuments: [], fieldSources: {}, fieldStatus: {} });

describe('linking catalog numbers to curve records', () => {
  const devices = [...curves, catalog('612025'), catalog('612030'), catalog('999999'), { ...catalog('612025'), id: 'has_curve', curve: [{ current: 1, time: 1 }] }];
  const { devices: linked, report } = applyCurveLinks(devices, [table]);
  const byId = Object.fromEntries(linked.map(device => [device.id, device]));

  it('links a catalog number to its curve and records where the link came from', () => {
    assert.deepEqual(byId.sc_612025.curveLink, { recordId: 'sc_tcc_153_2_2_25e', tcc: '153-2', rating: '25E', nominalKv: 14.4, sourceDocumentId: 'sc_612025_sc_bulletin_252_31', page: 10 });
    assert.equal(byId.sc_612025.fieldStatus['/curveLink'], 'derived');
    assert.deepEqual(byId.sc_612025.fieldSources['/curveLink'], ['sc_612025_sc_bulletin_252_31']);
    assert.match(byId.sc_612025.sourceDocuments[0].notes, /rating 25E, TCC 153-2, 14.4 kV nominal/);
    assert.equal(byId.sc_612025.libraryStatus, undefined);
  });

  it('leaves alone a number with no curve, conflicting rows, or a curve of its own', () => {
    assert.equal(byId.sc_612030.curveLink, undefined);
    assert.equal(byId.sc_999999.curveLink, undefined);
    assert.equal(byId.has_curve.curveLink, undefined);
    assert.deepEqual(report.noCurve, ['612030']);
    assert.deepEqual(report.conflicting, ['999999']);
    assert.equal(report.linked, 1);
  });

  it('removes a link that no longer resolves, with its source document and field entries', () => {
    const stale = applyCurveLinks(linked, [{ ...table, entries: table.entries.filter(entry => entry.catalogNumber !== '612025') }]);
    const device = stale.devices.find(item => item.id === 'sc_612025');
    assert.equal(stale.report.removed, 1);
    assert.equal(device.curveLink, undefined);
    assert.deepEqual(device.sourceDocuments, []);
    assert.equal(device.fieldStatus['/curveLink'], undefined);
  });

  it('changes nothing the second time', () => {
    assert.equal(applyCurveLinks(linked, [table]).report.linked, 0);
  });
});

describe('a linked record in the TCC picker', () => {
  const source = curves[0];
  const linkedRecord = { ...catalog('612025'), curveLink: { recordId: source.id } };

  it('takes the curve of the record it points at and keeps its own identity', () => {
    const merged = withLinkedCurve(linkedRecord, source);
    assert.equal(merged.id, 'sc_612025');
    assert.equal(merged.curveSourceRecordId, source.id);
    assert.equal(merged.curveProfiles.length, 1);
    assert.equal(withLinkedCurve(catalog('1'), source).curveProfiles, null);
  });

  it('loads the linked curve when the record is selected', async () => {
    const requested = [];
    let library = [{ id: 'sc_612025', catalogShard: '1' }];
    const hydrate = createTccCatalogHydrator({
      catalog: { loadDevices: async ids => { requested.push(ids); return ids.map(id => (id === 'sc_612025' ? linkedRecord : source)); } },
      getBaseDevices: () => [],
      getLibraryDevices: () => library,
      setBaseDevices: () => {},
      setLibraryDevices: next => { library = next; },
      getDeviceEntries: () => [],
      getReviews: () => ({}),
      mergeReview: device => device,
      assess: () => ({})
    });
    const loaded = await hydrate(['sc_612025']);
    assert.deepEqual(requested, [['sc_612025'], [source.id]]);
    assert.equal(loaded[0].curveSourceRecordId, source.id);
    assert.equal(library[0].curveProfiles.length, 1);
  });
});

describe('the S&C library as shipped', () => {
  const library = JSON.parse(fs.readFileSync(new URL('../data/protectiveDevices.json', import.meta.url), 'utf8'));
  const byId = new Map(library.map(device => [device.id, device]));
  const linked = library.filter(device => device.curveLink);
  const tables = ['252-31', '242-31'].map(name => JSON.parse(fs.readFileSync(new URL(`../docs/protective-device-sc-ordering-tables-${name}.json`, import.meta.url), 'utf8')));

  it('links S&C catalog numbers, and every link points at a curve record with the same rating', () => {
    assert.ok(linked.length >= 215, `only ${linked.length} records are linked`);
    for (const device of linked) {
      const source = byId.get(device.curveLink.recordId);
      assert.ok(source?.curveProfiles?.length, `${device.id} points at ${device.curveLink.recordId}, which has no curve`);
      assert.equal(String(source.settings.ratingLabel).toUpperCase(), String(device.curveLink.rating).toUpperCase());
      assert.ok(device.sourceDocuments.some(doc => doc.id === device.curveLink.sourceDocumentId));
    }
  });

  it('is up to date with the extracted ordering tables', () => {
    assert.equal(applyCurveLinks(library, tables).report.linked, 0);
  });
});
