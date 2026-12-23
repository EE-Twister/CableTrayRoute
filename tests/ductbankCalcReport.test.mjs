import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCalcExport, buildCalcReport, reportNumber } from '../src/ductbank-route/calcReportModel.mjs';
import { createCalcReportDocument } from '../src/ductbank-route/calcReportView.mjs';

const terms = { Rdc: 0.0001234, Yc: 0.01, deltaTd: 0, Rcond: 0.1, Rins: 0.2, Rduct: 0.3, Rsoil: 0.4, Rca: 0.7 };
const calls = [];
const input = {
  version: '1.0.0',
  timestamp: '2026-01-02T03:04:05.000Z',
  params: { ductbankTag: 'DB-01', ductbankDepth: 36, earthTemp: 68, airTemp: 86, soilResistivity: 90 },
  conduits: [{ conduit_id: 'C1' }, { conduit_id: 'C2' }],
  cables: [
    { tag: 'A', conduit_id: 'C1', est_load: '120' },
    { tag: 'B', conduit_id: 'C1', est_load: '120' },
    { tag: 'C', conduit_id: 'C2', est_load: '' },
    { tag: 'D', conduit_id: 'C2', est_load: '50' }
  ],
  ampacityDetails(cable, params, count, total) {
    calls.push({ tag: cable.tag, earth: params.earthTemp, air: params.airTemp, count, total });
    return cable.tag === 'D'
      ? { ...terms, Rdc: NaN, ampacity: NaN, rating: 90, conductorFactor: 3, problem: 'unknown size' }
      : { ...terms, ampacity: 200, rating: 90, conductorFactor: 3 };
  }
};

describe('ductbank calculation report', () => {
  it('gives the ampacity model Celsius temperatures and the cables per conduit', () => {
    calls.length = 0;
    buildCalcReport(input);
    assert.deepEqual(calls.map(call => [call.tag, call.count, call.total]), [['A', 2, 4], ['B', 2, 4], ['C', 2, 4], ['D', 2, 4]]);
    assert.ok(calls.every(call => Math.abs(call.earth - 20) < 1e-9 && Math.abs(call.air - 30) < 1e-9));
  });

  it('lists inputs in the units they were entered in', () => {
    assert.deepEqual(buildCalcReport(input).parameters, [
      'ductbankTag: DB-01', 'ductbankDepth: 36 in', 'earthTemp: 68 °F', 'airTemp: 86 °F', 'soilResistivity: 90 °C·cm/W'
    ]);
  });

  it('marks a cable overloaded by either ampacity, and one that has no rating as not checked', () => {
    const { resultHeaders, resultRows } = buildCalcReport({ ...input, finiteAmpacity: { A: '100', B: '150', C: 'N/A' } });
    assert.deepEqual(resultRows.map(row => row.slice(-2)), [['100.0', 'Yes'], ['150.0', 'No'], ['N/A', 'Not checked'], ['N/A', 'Not checked']], 'C has no load, D no rating');
    assert.ok(resultRows.every(row => row.length === resultHeaders.length));
    assert.deepEqual(resultRows[0].slice(0, 6), ['A', '120.0', '90', '3', '0.000123', '0.010']);
    assert.equal(resultRows[3][4], 'N/A');
    assert.equal(reportNumber(undefined, 1), 'N/A');
  });

  it('exports the inputs with each result under its cable tag', () => {
    const { analysis, csv } = buildCalcExport(input);
    assert.deepEqual(Object.keys(analysis), ['version', 'timestamp', 'inputs', 'results']);
    assert.deepEqual(analysis.results.map(result => result.tag), ['A', 'B', 'C', 'D']);
    assert.equal(csv.rows, analysis.results);
    assert.ok(csv.headers.every(header => header in csv.rows[0]));
    assert.deepEqual(JSON.parse(csv.meta.inputs), input.params);
  });

  it('lays the report out in order, with the drawing and the unrated note only when there are any', () => {
    const texts = [];
    class Node { constructor(value) { this.value = value; } }
    const docx = Object.fromEntries(['Paragraph', 'TableRow', 'TableCell', 'Table', 'ImageRun', 'Math', 'MathRadical', 'MathFraction', 'MathRun']
      .map(name => [name, class extends Node {}]));
    docx.HeadingLevel = { HEADING_1: 'h1' };
    docx.Document = class { addSection(section) { this.section = section; } };
    const read = (report, layout) => {
      texts.length = 0;
      createCalcReportDocument(docx, report, layout).section.children.forEach(child => {
        if (child instanceof docx.Table) texts.push(`table ${child.value.rows.length}`);
        else if (typeof child.value === 'string') texts.push(child.value);
        else if (child.value.children?.[0] instanceof docx.ImageRun) texts.push('image');
      });
      return texts.join('\n');
    };
    const plain = read(buildCalcReport(input), null);
    assert.ok(!plain.includes('image'));
    const full = read(buildCalcReport({ ...input, unratedMessage: 'Not rated: D' }), { buffer: new Uint8Array(), width: 1, height: 1 });
    assert.match(full, /Cables: 4\n\nimage\n\nAmpacity Results\n-+\ntable 5\nNot rated: D\n\n/);
    assert.ok(full.indexOf('Variable Legend') > full.indexOf('Not rated: D'));
  });
});
