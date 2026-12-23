// @ts-check
/**
 * The schedules of a submittal, once, for the printed document and the workbook. Every fact is read through the
 * shared reader (scheduleFacts.mjs), so a column is blank only when nobody entered the value.
 */
import { buildBomCatalogFields } from './manufacturerCatalog.mjs';
import { fieldValue } from './racewayAssignments.mjs';
import { cableFacts, conduitFacts, trayFacts } from './scheduleFacts.mjs';

/** @typedef {{ title: string, name: string, headers: string[], rows: any[][], needed: number[] }} SubmittalTable `needed` are the columns that a schedule for issue can't leave blank */

/** @param {any} record @param {string[]} names */
const read = (record, names) => String(fieldValue(record, names) ?? '').trim();

/** Maker, catalog number and approval. The record's own name is not a catalog number. @param {any} record */
function catalogCells(record) {
  const fields = buildBomCatalogFields(record || {});
  const own = ['tag', 'id', 'name', 'ref', 'cable_id', 'tray_id', 'conduit_id'].map(name => String(record?.[name] ?? '').trim().toLowerCase()).filter(Boolean);
  const number = String(fields.catalogNumber || '').trim();
  return [fields.manufacturer || '', number && !own.includes(number.toLowerCase()) ? number : 'Not chosen', fields.approvedPart ? 'Approved' : (fields.approvalStatus || 'unreviewed')];
}

const CATALOG = ['Manufacturer', 'Catalog No.', 'Approval'];

/** @param {any[]} equipment @returns {SubmittalTable} */
export function equipmentTable(equipment) {
  return {
    title: 'Equipment Schedule', name: 'Equipment', needed: [0, 5],
    headers: ['Tag', 'Description', ...CATALOG, 'Voltage (V)', 'Rating (kVA/kW)', 'Phase', 'Location'],
    rows: equipment.map(item => [
      read(item, ['tag', 'ref', 'id']), read(item, ['description', 'name']), ...catalogCells(item), read(item, ['voltage', 'volts', 'voltage_rating']),
      read(item, ['kva', 'kVA', 'kw', 'kW', 'load', 'rating']), read(item, ['phases', 'phase']), read(item, ['location', 'arrangement', 'area', 'room']),
    ]),
  };
}

/** @param {any[]} cables @param {(cable: any) => number | null} [routedLengthFt] @returns {SubmittalTable} */
export function cableTable(cables, routedLengthFt = () => null) {
  return {
    title: 'Cable Schedule', name: 'Cables', needed: [0, 1, 2, 6, 7, 8, 9, 11],
    headers: ['Tag', 'From', 'To', ...CATALOG, 'Rating (V)', 'Conductors', 'Size', 'Insulation', 'Group', 'Schedule length (ft)', 'Routed length (ft)', 'Raceways'],
    rows: cables.map(cable => {
      const facts = cableFacts(cable);
      return [
        facts.id, facts.from, facts.to, ...catalogCells(cable), facts.voltageRatingV || '', facts.conductors || '', facts.sets > 1 ? `${facts.sets} × ${facts.size}` : facts.size,
        facts.insulation, read(cable, ['cable_group', 'group', 'cable_type']), facts.lengthFt ?? '', routedLengthFt(cable) ?? '', facts.raceways.join(', '),
      ];
    }),
  };
}

/** @param {any[]} trays @returns {SubmittalTable} */
export function trayTable(trays) {
  return {
    title: 'Cable Trays', name: 'Trays', needed: [0, 2, 3, 8],
    headers: ['Tray ID', 'Type', 'Width (in)', 'Depth (in)', 'Material', ...CATALOG, 'Length (ft)'],
    rows: trays.map(tray => { const facts = trayFacts(tray); return [facts.id, facts.type, facts.widthIn ?? '', facts.depthIn ?? '', facts.material, ...catalogCells(tray), facts.lengthFt ?? '']; }),
  };
}

/** @param {any[]} conduits @returns {SubmittalTable} */
export function conduitTable(conduits) {
  return {
    title: 'Conduits', name: 'Conduits', needed: [0, 1, 2],
    headers: ['Conduit ID', 'Type', 'Trade Size (in)', ...CATALOG, 'Length (ft)'],
    rows: conduits.map(conduit => { const facts = conduitFacts(conduit); return [facts.id, facts.type, facts.size, ...catalogCells(conduit), facts.lengthFt ?? '']; }),
  };
}

/** Rows that lack a value a schedule for issue needs, with the headings of what is missing. @param {SubmittalTable} table */
export function rowsWithGaps(table) {
  return table.rows.flatMap(row => {
    const missing = table.needed.filter(index => String(row[index] ?? '').trim() === '').map(index => table.headers[index]);
    return missing.length ? [{ item: String(row[0] || 'A row without a name'), missing }] : [];
  });
}
