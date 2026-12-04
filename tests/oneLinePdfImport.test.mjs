import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { jsPDF } from 'jspdf';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPdfGeometry, importPdfGeometry } from '../src/one-line/pdfImportModel.mjs';

/** A one-line drawn as a CAD export would be: device labels and wires, no symbol recognition possible. */
function drawing() {
  const doc = new jsPDF({ unit: 'pt', format: [612, 792] });
  doc.setFontSize(12);
  const label = (text, x, y) => doc.text(text, x, y, { align: 'center' });
  label('UTILITY', 300, 60);
  label('CB-MAIN', 300, 190);
  label('MCC-1 BUS', 300, 320);
  label('MOTOR M-1', 300, 520);
  label('Main 800A', 380, 190);
  doc.setLineWidth(1);
  doc.line(300, 70, 300, 170);
  doc.line(300, 200, 300, 300);
  doc.line(300, 330, 300, 500);
  return new Uint8Array(doc.output('arraybuffer'));
}

describe('PDF import', () => {
  it('reads text and stroked lines from a vector PDF', async () => {
    const geometry = await extractPdfGeometry(pdfjs, drawing());
    assert.deepEqual(geometry.texts.map(item => item.str).sort(), ['CB-MAIN', 'MCC-1 BUS', 'MOTOR M-1', 'Main 800A', 'UTILITY']);
    assert.equal(geometry.segments.length, 3);
    // The three vertical wires run down the page, so their x is constant.
    geometry.segments.forEach(segment => assert.ok(Math.abs(segment.x1 - 300) < 1 && Math.abs(segment.x2 - 300) < 1));
  });

  it('turns device labels into components and joins them with the lines', async () => {
    const result = importPdfGeometry(await extractPdfGeometry(pdfjs, drawing()));
    assert.deepEqual(result.components.map(component => component.type).sort(), ['breaker', 'bus', 'motor_load', 'utility_source']);
    assert.equal(result.connectionCount, 3);
    const byType = Object.fromEntries(result.components.map(component => [component.type, component]));
    assert.ok(byType.utility_source.y < byType.breaker.y && byType.breaker.y < byType.bus.y && byType.bus.y < byType.motor_load.y, 'the page is read top to bottom');
    assert.ok(result.warnings.some(warning => /Drawn symbols are not recognised/.test(warning)));
  });

  it('names a component from the text beside it', async () => {
    const result = importPdfGeometry(await extractPdfGeometry(pdfjs, drawing()));
    const breaker = result.components.find(component => component.type === 'breaker');
    assert.equal(breaker.label, 'Main 800A');
  });

  it('says so when there is nothing to read, as in a scan', async () => {
    const blank = new jsPDF({ unit: 'pt', format: [612, 792] });
    blank.line(10, 10, 200, 200);
    const result = importPdfGeometry(await extractPdfGeometry(pdfjs, new Uint8Array(blank.output('arraybuffer'))));
    assert.deepEqual(result.components, []);
    assert.match(result.warnings[0], /scanned or image-only PDF has no text/);
  });

  it('still joins labels when a small drawing is scaled up to the canvas', async () => {
    // Only 270 points tall, so it is scaled well above 1 and the wire ends stay a few points short of each label.
    const doc = new jsPDF({ unit: 'pt', format: [612, 792] });
    doc.setFontSize(12);
    doc.text('UTILITY', 300, 60, { align: 'center' });
    doc.text('CB-MAIN', 300, 190, { align: 'center' });
    doc.text('MOTOR M-1', 300, 330, { align: 'center' });
    doc.line(300, 70, 300, 170);
    doc.line(300, 200, 300, 310);
    const result = importPdfGeometry(await extractPdfGeometry(pdfjs, new Uint8Array(doc.output('arraybuffer'))));
    assert.ok(result.warnings.some(warning => /scaled/.test(warning)), 'the drawing is scaled up');
    assert.equal(result.connectionCount, 2);
  });
});
