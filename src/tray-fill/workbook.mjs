/** The cable list of Tray Fill as an Excel file, out and in. The first sheet and the sheet Compartments are what an import reads. */
import { blankCable, cablesForCheck } from './cableTable.mjs';
import { buildTrayFillAnalysisRows, TRAY_FILL_ANALYSIS_SHEET } from './fillAnalysisSheet.mjs';

const HEADINGS = ['Tag', 'Cable Type', 'Conductors', 'Conductor Size', 'Cable Rating (V)', 'Operating Voltage (V)', 'OD', 'Weight', 'Compartment', 'Circuit Group'];
const FIELDS = ['tag', 'cableType', 'count', 'size', 'rating', 'voltage', 'od', 'weight', 'zone', 'circuitGroup'];
const NEEDED = HEADINGS.slice(0, 8);

/** @param {any} XLSX the library @param {any} tray with cables as they stand in the table */
export function exportTrayWorkbook(XLSX, tray) {
  const book = XLSX.utils.book_new();
  const sheet = (name, rows) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  sheet('Cables', [HEADINGS, ...tray.cables.map(cable => FIELDS.map(name => `${cable[name] ?? ''}`.trim()))]);
  sheet('Compartments', [['Compartment ID', 'Width (in)', 'Depth (in)', 'Label'], ...tray.compartments.map(item => [item.id, item.width, item.depth, item.label || ''])]);
  sheet(TRAY_FILL_ANALYSIS_SHEET, buildTrayFillAnalysisRows({ ...tray, cables: cablesForCheck(tray.cables) }));
  XLSX.writeFile(book, 'CableList.xlsx');
}

/**
 * @param {any} XLSX @param {ArrayBuffer} data
 * @returns {{ cables: any[], compartments: any[] | null, problem: string }}
 */
export function readTrayWorkbook(XLSX, data) {
  const book = XLSX.read(data, { type: 'array' });
  const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { defval: '' });
  const fail = problem => ({ cables: [], compartments: null, problem });
  if (!rows.length) return fail('The first sheet is empty.');
  const missing = NEEDED.filter(heading => !Object.hasOwn(rows[0], heading));
  if (missing.length) return fail(`The first sheet has no column ${missing.join(', ')}. Export the table to see the headings.`);
  const name = book.SheetNames.find(item => item.toLowerCase() === 'compartments');
  const compartments = name ? XLSX.utils.sheet_to_json(book.Sheets[name], { defval: '' }).map(row => ({
    id: parseInt(row['Compartment ID'], 10) || 1, width: parseFloat(row['Width (in)']) || 12, depth: parseFloat(row['Depth (in)']) || 3, label: String(row.Label || ''),
  })).filter(item => item.id >= 1 && item.id <= 5) : [];
  return {
    problem: '', compartments: compartments.length ? compartments : null,
    // Older files say Zone for Compartment.
    cables: rows.map(row => ({ ...blankCable(), ...Object.fromEntries(FIELDS.map((field, index) => [field, `${row[HEADINGS[index]] ?? ''}`.trim()])), zone: row.Compartment || row.Zone || 1 })),
  };
}
