// @ts-check
import { csvCell } from '../utils/csv.mjs';

let jsPdfPromise = null;
const dynamicImport = specifier => Function('s', 'return import(s);')(specifier);

function getJsPdfNamespace() {
  const globalScope = typeof window !== 'undefined' ? window : globalThis;
  const namespace = globalScope.jspdf || {};
  globalScope.jspdf = namespace;
  return namespace;
}

async function ensureJsPDF() {
  const namespace = getJsPdfNamespace();
  if (namespace.jsPDF) {
    return namespace.jsPDF;
  }
  if (!jsPdfPromise) {
    jsPdfPromise = (typeof document === 'undefined'
      ? dynamicImport('jspdf')
      : new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'dist/vendor/jspdf.umd.min.js';
        script.onload = () => resolve(getJsPdfNamespace());
        script.onerror = reject;
        document.head.appendChild(script);
      }))
      .then(ns => {
        const ctor = ns?.jsPDF || ns?.default || ns;
        if (!ctor) {
          throw new Error('jsPDF library did not provide a constructor');
        }
        namespace.jsPDF = ctor;
        return ctor;
      })
      .catch(err => {
        console.error('Failed to load jsPDF module', err);
        jsPdfPromise = null;
        throw err;
      });
  }
  return jsPdfPromise;
}

function sanitizeCsvCell(value) {
  // Lifecycle metadata cells can hold objects; serialize them before the
  // shared CSV formatting (formula neutralising and quoting) is applied.
  if (value && typeof value === 'object') {
    let text;
    try { text = JSON.stringify(value); } catch (_) { text = String(value); }
    return csvCell(text);
  }
  return csvCell(value);
}

/**
 * Read the cell for a header from a row. Rows may be objects keyed by header
 * name or positional arrays aligned with `headers`; both shapes are used by
 * study pages, and reading an array by header name silently yields blanks.
 */
function rowCell(row, header, index) {
  if (Array.isArray(row)) return row[index];
  return row?.[header];
}

export function toCSV(headers = [], rows = []) {
  const lines = [headers.map(h => sanitizeCsvCell(h)).join(',')];
  rows.forEach(r => {
    const line = headers.map((h, i) => sanitizeCsvCell(rowCell(r, h, i))).join(',');
    lines.push(line);
  });
  return lines.join('\n');
}

/**
 * Build a simple PDF from tabular data.
 * @param {string} title
 * @param {string[]} headers
 * @param {Array<Object>} rows
 * @returns {Promise<ArrayBuffer>}
 */
export async function toPDF(title = 'Report', headers = [], rows = []) {
  const jsPDF = await ensureJsPDF();
  const doc = new jsPDF();
  doc.setFontSize(16);
  doc.text(title, 10, 10);
  let y = 20;
  doc.setFontSize(10);
  const drawWrapped = line => {
    const wrapped = typeof doc.splitTextToSize === 'function'
      ? doc.splitTextToSize(String(line), 180)
      : [String(line)];
    wrapped.forEach(textLine => {
      if (y + 5 > 280) {
        doc.addPage();
        y = 20;
      }
      doc.text(textLine, 10, y);
      y += 5;
    });
    y += 5;
  };
  drawWrapped(headers.join(' | '));
  const pdfCell = value => {
    if (value == null) return '';
    if (typeof value !== 'object') return String(value);
    try { return JSON.stringify(value); } catch (_) { return String(value); }
  };
  rows.forEach(r => {
    const line = headers.map((h, i) => pdfCell(rowCell(r, h, i))).join(' | ');
    drawWrapped(line);
  });
  return doc.output('arraybuffer');
}

/**
 * Convenience helper to export data as CSV file in browser.
 */
/**
 * Download rows as a CSV file.
 * @param {string[]} headers - column headers / keys
 * @param {Array<Object>} rows
 * @param {string} [filename]
 * @param {{ bom?: boolean }} [options]
 */
export function downloadCSV(headers, rows, filename = 'report.csv', { bom = false } = {}) {
  const csv = toCSV(headers, rows);
  // Opt-in UTF-8 byte-order mark so Excel reads units such as "cal/cm²"
  // correctly; off by default for CSVs other tools may parse.
  const blob = new Blob(bom ? ['﻿', csv] : [csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}

/**
 * Convenience helper to export data as PDF file in browser.
 * Resolves true once the PDF was handed to the browser, false if generation
 * failed, so callers do not report an export that never happened.
 */
export async function downloadPDF(title, headers, rows, filename = 'report.pdf') {
  try {
    const pdf = await toPDF(title, headers, rows);
    const blob = new Blob([pdf], { type: 'application/pdf' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
    return true;
  } catch (err) {
    console.error('Failed to download PDF', err);
    return false;
  }
}

/**
 * Build rows for reliability study results.
 * @param {Object} result
 * @returns {Array<Object>}
 */
export function buildReliabilityRows(result = {}) {
  const rows = [];
  const stats = result.componentStats || {};
  Object.entries(stats).forEach(([id, s]) => {
    rows.push({ id, availability: s.availability, downtime_hours: s.downtime });
  });
  return rows;
}

/** Build rows for harmonic analysis */
export function buildHarmonicsRows(result = {}) {
  const rows = [];
  Object.entries(result).forEach(([id, r]) => {
    rows.push({ id, ithd: r.ithd, vthd: r.vthd, limit: r.limit, warning: r.warning });
  });
  return rows;
}

/** Build rows for motor starting study */
export function buildMotorStartRows(result = {}) {
  if (Array.isArray(result?.results)) {
    return result.results.map(entry => ({
      id: entry.label || entry.id,
      inrushKA: entry.inrushKA,
      voltageSagPct: entry.voltageSagPct,
      accelTime: entry.reachedSpeed === false ? 'Did not reach speed' : entry.accelTime ?? 'Not checked',
      starterType: entry.starterType,
      status: entry.status
    }));
  }
  return Object.entries(result || {})
    .filter(([id, entry]) => !id.startsWith('_') && entry && typeof entry === 'object')
    .map(([id, entry]) => ({
    id,
    inrushKA: entry.inrushKA,
    voltageSagPct: entry.voltageSagPct,
    accelTime: entry.reachedSpeed === false ? 'Did not reach speed' : entry.accelTime
  }));
}

/**
 * Render a Handlebars template into a PDF document using PDFKit. This is a
 * lightweight helper intended for server-side or Node based generation of
 * richer reports where jsPDF is not available. The function lazily imports the
 * `handlebars` and `pdfkit` packages so they remain optional dependencies for
 * environments that do not need template rendering.
 *
 * @param {string|Function} template - Handlebars template string or precompiled
 *   function. When a string is provided it will be compiled with Handlebars.
 * @param {Object} context - Data passed to the template.
 * @returns {Promise<ArrayBuffer>} - Resolves with the generated PDF bytes.
 */
export async function renderTemplatePDF(template = '', context = {}) {
  const [HandlebarsMod, PDFKitMod] = await Promise.all([
    dynamicImport('handlebars').catch(() => null),
    dynamicImport('pdfkit').catch(() => null)
  ]);
  if (!HandlebarsMod || !PDFKitMod) {
    throw new Error('handlebars and pdfkit are required for template based PDF generation');
  }
  const Handlebars = HandlebarsMod.default || HandlebarsMod;
  const PDFDocument = PDFKitMod.default || PDFKitMod;
  const compile = typeof template === 'function' ? template : Handlebars.compile(template);
  const doc = new PDFDocument();
  const chunks = [];
  doc.on('data', c => chunks.push(c));
  doc.on('end', () => {});
  doc.text(compile(context));
  doc.end();
  await new Promise(res => doc.on('end', res));
  return Buffer.concat(chunks).buffer;
}
