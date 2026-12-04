// @ts-check
// Import a vector PDF drawing (page 1) into the One-Line, by its text and its lines. A text label
// that names a device (breaker, transformer, bus, motor and so on) becomes a component at that
// spot, other nearby text becomes the label, and a line that ends beside two components becomes a
// connection. It reuses the DXF conversion (dxfImportModel.mjs), so the same guesses and notes apply.
//
// What it cannot do: it does not recognise a drawn symbol, only the text beside it, and it cannot
// read a scan or a photo, which have no text or lines to read. Every drawing therefore needs a
// look and a clean-up after import, which the notes list.

import { classifySymbol, importEntities } from './dxfImportModel.mjs';

/**
 * @typedef {{ str: string, x: number, y: number }} PdfText centre of the text, PDF user space (y up)
 * @typedef {{ x1: number, y1: number, x2: number, y2: number }} PdfSegment
 * @typedef {{ texts: PdfText[], segments: PdfSegment[] }} PdfGeometry
 */

/** @param {number[]} m @param {number[]} n 2D affine matrices [a b c d e f], n applied first then m (PDF concatenation) */
function multiply(m, n) {
  return [
    n[0] * m[0] + n[1] * m[2], n[0] * m[1] + n[1] * m[3],
    n[2] * m[0] + n[3] * m[2], n[2] * m[1] + n[3] * m[3],
    n[4] * m[0] + n[5] * m[2] + m[4], n[4] * m[1] + n[5] * m[3] + m[5]
  ];
}

/** @param {number[]} m @param {number} x @param {number} y */
const apply = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

/**
 * Text and stroked straight lines from one page of a PDF.
 *
 * @param {any} pdfjs the PDF.js module
 * @param {ArrayBuffer | Uint8Array} data
 * @param {{ pageNumber?: number }} [options]
 * @returns {Promise<PdfGeometry>}
 */
export async function extractPdfGeometry(pdfjs, data, { pageNumber = 1 } = {}) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const pdf = await pdfjs.getDocument({ data: bytes, useSystemFonts: true, disableFontFace: true, verbosity: 0 }).promise;
  try {
    const page = await pdf.getPage(Math.min(Math.max(1, pageNumber), pdf.numPages));
    const content = await page.getTextContent();
    /** @type {PdfText[]} */
    const texts = content.items
      .filter(/** @param {any} item */ item => typeof item.str === 'string' && item.str.trim())
      .map(/** @param {any} item */ item => ({ str: item.str.trim(), x: item.transform[4] + (item.width || 0) / 2, y: item.transform[5] + (item.height || 0) / 2 }));

    const { OPS } = pdfjs;
    const operators = await page.getOperatorList();
    const strokes = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    /** @type {PdfSegment[]} */
    const segments = [];
    /** @type {number[][]} */
    const stack = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    /** @type {PdfSegment[]} */
    let pending = [];
    operators.fnArray.forEach((fn, index) => {
      const args = operators.argsArray[index];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = multiply(ctm, args);
      else if (fn === OPS.constructPath) {
        const [subOps, coords] = args;
        let c = 0;
        /** @type {{ x: number, y: number } | null} */
        let current = null;
        for (const op of subOps) {
          if (op === OPS.moveTo) { current = apply(ctm, coords[c], coords[c + 1]); c += 2; }
          else if (op === OPS.lineTo) {
            const next = apply(ctm, coords[c], coords[c + 1]);
            c += 2;
            if (current) pending.push({ x1: current.x, y1: current.y, x2: next.x, y2: next.y });
            current = next;
          } else if (op === OPS.rectangle) { c += 4; current = null; }
          else if (op === OPS.curveTo) { c += 6; current = null; }
          else if (op === OPS.curveTo2 || op === OPS.curveTo3) { c += 4; current = null; }
        }
      } else if (strokes.has(fn)) { segments.push(...pending); pending = []; }
      else if (fn === OPS.endPath || fn === OPS.fill || fn === OPS.eoFill) pending = [];
    });
    return { texts, segments };
  } finally {
    await pdf.destroy();
  }
}

/**
 * @param {PdfGeometry} geometry
 * @returns {import('./dxfImportModel.mjs').DxfImportResult}
 */
export function importPdfGeometry({ texts, segments }) {
  /** @type {import('./dxfImportModel.mjs').DxfEntity[]} */
  const entities = [];
  for (const item of texts) {
    const point = { x: item.x, y: item.y };
    if (classifySymbol(item.str, '')) entities.push({ type: 'INSERT', layer: '0', name: item.str, points: [point] });
    else entities.push({ type: 'TEXT', layer: 'TEXT', text: item.str, points: [point] });
  }
  for (const segment of segments) entities.push({ type: 'LINE', layer: 'WIRE', points: [{ x: segment.x1, y: segment.y1 }, { x: segment.x2, y: segment.y2 }] });
  const result = importEntities(entities, { idPrefix: 'PDF' });
  if (!result.components.length) {
    return { ...result, warnings: ['No text naming a device (breaker, transformer, bus, motor, ...) was found on page 1, so nothing could be imported. A scanned or image-only PDF has no text to read.'] };
  }
  return { ...result, warnings: ['PDF import places a component at each text label that names a device and connects lines that end beside two of them. Drawn symbols are not recognised, so check every component and connection.', ...result.warnings] };
}

/**
 * Read a PDF and import it, telling the user what came in. Nothing is imported when no device
 * label is found.
 *
 * @param {ArrayBuffer | Uint8Array} data
 * @param {string} fileName
 * @param {{ loadPdfJs: () => Promise<any>, importDiagram: (diagram: any) => Promise<void> | void, showToast: (message: string) => void, log?: (...args: any[]) => void }} deps
 */
export async function applyPdfImport(data, fileName, { loadPdfJs, importDiagram, showToast, log = () => {} }) {
  const geometry = await extractPdfGeometry(await loadPdfJs(), data);
  const result = importPdfGeometry(geometry);
  if (!result.components.length) {
    showToast(result.warnings[0]);
    return;
  }
  await importDiagram({ activeSheet: 0, sheets: [{ name: fileName.replace(/\.pdf$/i, ''), components: result.components, connections: [] }] });
  const notes = result.warnings.length;
  showToast(`Imported ${result.components.length} components and ${result.connectionCount} connections from the PDF, with ${notes} note${notes === 1 ? '' : 's'} (see the console). Review them before relying on the drawing.`);
  result.warnings.forEach(warning => log('PDF import:', warning));
}
