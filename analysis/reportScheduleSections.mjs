// @ts-check
/**
 * The Equipment, Load and Raceway Schedules of the Project Report: the columns with their names and units, and each
 * value where the schedule pages keep it. The printed table leaves out a column that is empty on every row and says so;
 * the workbook keeps them all.
 */
import { loadPower } from './loadPower.mjs';
import { conduitFacts, trayFacts } from './scheduleFacts.mjs';

/** @typedef {{ key: string, label: string }} Column */

/** @param {any} record @param {string[]} fields */
const first = (record, fields) => fields.map(field => record?.[field]).find(value => value !== undefined && value !== null && String(value).trim() !== '') ?? '';
/** @param {number} value @param {number} [digits] */
const rounded = (value, digits = 2) => Number(value.toFixed(digits));
/** @param {Record<string, string>} labels @returns {Column[]} */
const columns = labels => Object.entries(labels).map(([key, label]) => ({ key, label }));

/** @param {string} key @param {string} title @param {Column[]} headers @param {any[]} rows */
function section(key, title, headers, rows) {
  const empty = headers.filter(({ key: field }) => rows.length && rows.every(row => row[field] === '' || row[field] === null || row[field] === undefined));
  return {
    key, title, headers, rows,
    ...(empty.length ? { pageHeaders: headers.filter(header => !empty.includes(header)), summary: { 'Not entered on any row': empty.map(header => header.label).join(', ') } } : {}),
  };
}

/** @param {any[]} equipment */
export const equipmentScheduleSection = (equipment = []) => section('equipment', 'Equipment Schedule',
  columns({ tag: 'Tag', type: 'Type', description: 'Description', voltage: 'Voltage (V)', rating: 'Rating', location: 'Location' }),
  equipment.map(row => {
    const kw = first(row, ['rating_kw', 'kw']);
    const kva = first(row, ['rating_kva', 'kva']);
    return {
      tag: first(row, ['tag', 'equipment_tag', 'id']),
      type: first(row, ['subCategory', 'type', 'subtype', 'category']),
      description: first(row, ['description', 'label', 'name']),
      voltage: first(row, ['voltage', 'voltage_v']) || (first(row, ['voltage_kv']) !== '' ? Number(first(row, ['voltage_kv'])) * 1000 : ''),
      rating: first(row, ['rating']) || (kva !== '' ? `${kva} kVA` : kw !== '' ? `${kw} kW` : ''),
      location: first(row, ['location', 'area', 'arrangement']),
    };
  }));

/** @param {any[]} loads */
export const loadScheduleSection = (loads = []) => section('loads', 'Load Schedule',
  columns({ tag: 'Tag', description: 'Description', source: 'Fed from', kW: 'Load (kW)', kVA: 'Connected (kVA)', demand: 'Demand factor (%)' }),
  loads.map(row => {
    // As the Load List works it out: kW / efficiency / power factor, times the load factor.
    const power = loadPower({ ...row, kva: '' });
    const saved = first(row, ['kva', 'load_kva']);
    return {
      tag: first(row, ['tag', 'load_tag', 'id']),
      description: first(row, ['description', 'name', 'label']),
      source: first(row, ['source', 'source_tag', 'panel']),
      kW: first(row, ['kw', 'load_kw', 'connected_kw']),
      kVA: saved !== '' ? (Number.isFinite(Number(saved)) ? rounded(Number(saved)) : saved) : power.inputKw > 0 ? rounded(power.runningKw / power.usedPowerFactor) : '',
      demand: first(row, ['demand_factor', 'demandFactor']) === '' ? '' : rounded(loadPower({ ...row, demandFactor: first(row, ['demandFactor', 'demand_factor']) }).demandFactor * 100, 1),
    };
  }));

/** @param {{ trays?: any[], conduits?: any[], ductbanks?: any[] }} raceways */
export const racewayScheduleSection = ({ trays = [], conduits = [], ductbanks = [] } = {}) => section('raceways', 'Raceway Schedule',
  columns({ kind: 'Raceway', id: 'Tag', type: 'Type', widthIn: 'Width (in)', depthIn: 'Depth (in)', size: 'Size (in)', material: 'Material', from: 'From', to: 'To', lengthFt: 'Length (ft)' }),
  [
    ...trays.map(row => ({ kind: 'Tray', ...trayFacts(row) })),
    ...conduits.map(row => ({ kind: 'Conduit', ...conduitFacts(row) })),
    ...ductbanks.map(row => ({
      kind: 'Ductbank',
      id: first(row, ['ductbank_id', 'id', 'tag']),
      type: first(row, ['type', 'configuration', 'encasement']),
      size: first(row, ['size', 'dimensions']),
      material: first(row, ['material']),
      from: first(row, ['from', 'start']),
      to: first(row, ['to', 'end']),
      lengthFt: first(row, ['length', 'length_ft']),
    })),
  ]);
