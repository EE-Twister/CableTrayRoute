export const requiredLoadFields = ['source', 'kw', 'voltage', 'powerFactor', 'phases'];

function hasValue(value) {
  if (Array.isArray(value)) return value.some(hasValue);
  if (value && typeof value === 'object') return Object.keys(value).some(key => hasValue(value[key]));
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function normalize(value) {
  return String(value || '').trim().toLowerCase();
}

function identityValue(row) {
  for (const key of ['ref', 'id', 'tag', 'description']) {
    const value = normalize(row?.[key]);
    if (value) return value;
  }
  return '';
}

function mergeRow(existing = {}, incoming = {}) {
  const merged = { ...existing };
  Object.entries(incoming || {}).forEach(([key, value]) => {
    if (!hasValue(value)) return;
    merged[key] = value;
  });
  return merged;
}

function rowChanged(existing = {}, incoming = {}) {
  return Object.entries(incoming || {}).some(([key, value]) => {
    if (!hasValue(value)) return false;
    return String(existing?.[key] ?? '') !== String(value);
  });
}

export function isMeaningfulLoad(row) {
  if (!row || typeof row !== 'object') return false;
  return Object.entries(row).some(([key, value]) => {
    if (key.startsWith('_')) return false;
    return hasValue(value);
  });
}

export function missingLoadFields(load = {}) {
  return {
    source: !hasValue(load.source),
    kw: !hasValue(load.kw),
    voltage: !hasValue(load.voltage),
    powerFactor: !hasValue(load.powerFactor),
    phases: !hasValue(load.phases)
  };
}

/**
 * Flag values that are present but cannot be right. A power factor typed as 85
 * (percent) or a voltage of 0 passes a presence check yet silently corrupts kVA,
 * current and every study that reads the load.
 */
export function invalidLoadFields(load = {}) {
  const number = value => (hasValue(value) ? Number(String(value).trim()) : NaN);
  const kw = number(load.kw);
  const voltage = number(load.voltage);
  const powerFactor = number(load.powerFactor);
  const phases = number(load.phases);
  return {
    kw: hasValue(load.kw) && !(Number.isFinite(kw) && kw >= 0),
    voltage: hasValue(load.voltage) && !(Number.isFinite(voltage) && voltage > 0),
    powerFactor: hasValue(load.powerFactor) && !(Number.isFinite(powerFactor) && powerFactor > 0 && powerFactor <= 1),
    phases: hasValue(load.phases) && !(phases === 1 || phases === 2 || phases === 3),
  };
}

/** A continuous load, or the largest motor of a feeder, counts 125%. */
export const MAX_DEMAND_FACTOR_PCT = 125;

const NUMERIC_ENTRY_FIELDS = Object.freeze({
  voltage: { label: 'Voltage' },
  kw: { label: 'kW' },
  hp: { label: 'HP', min: 0 },
  breakerTripA: { label: 'Breaker Trip (A)', min: 0 },
  breakerFrameA: { label: 'Breaker Frame (A)', min: 0 },
  powerFactor: { label: 'Power Factor', min: 0, max: 1 },
  loadFactor: { label: 'Load Factor (%)', min: 0, max: 100 },
  efficiency: { label: 'Efficiency (%)', min: 0, max: 100 },
  demandFactor: { label: 'Demand Factor (%)', min: 0, max: MAX_DEMAND_FACTOR_PCT },
  phases: { label: 'Phases' }
});

/**
 * Values typed in a Load List row that cannot be saved, as field → message.
 * The other fields of the row are still saved.
 * @param {Record<string, any>} load
 * @param {string[]} [unreadable] number fields holding text the browser cannot read
 * @returns {Record<string, string>}
 */
export function rejectedLoadEntries(load = {}, unreadable = []) {
  /** @type {Record<string, string>} */
  const rejected = {};
  Object.entries(NUMERIC_ENTRY_FIELDS).forEach(([field, { label, min, max }]) => {
    if (!unreadable.includes(field) && !hasValue(load[field])) return;
    const value = Number(String(load[field]).trim());
    if (unreadable.includes(field) || !Number.isFinite(value)) rejected[field] = `${label} must be a number.`;
    else if (max !== undefined && (value < min || value > max)) rejected[field] = `${label} must be between ${min} and ${max}.`;
    else if (min !== undefined && value < min) rejected[field] = `${label} must be zero or greater.`;
  });
  const { breakerTripA: trip, breakerFrameA: frame } = load;
  if (!rejected.breakerTripA && !rejected.breakerFrameA && hasValue(trip) && hasValue(frame) && Number(trip) > Number(frame)) {
    rejected.breakerTripA = 'Breaker Trip (A) cannot exceed Breaker Frame (A).';
    rejected.breakerFrameA = rejected.breakerTripA;
  }
  return rejected;
}

/**
 * The values of a Load List row. A cell that shows what it showed when the row was drawn was not
 * changed, so the stored value stays, also one the cell cannot show: "480/277" in a number cell, or
 * a duty its list does not offer. Leaving any cell of the row used to store those as blank.
 *
 * @param {Array<{ name: string, value: string, shown?: string }>} cells
 * @param {Record<string, any>} [stored] the row the project holds
 * @returns {Record<string, any>}
 */
export function loadRowEntries(cells, stored = {}) {
  return Object.fromEntries(cells.map(({ name, value, shown }) => [name, value === shown ? stored[name] ?? '' : value.trim()]));
}

/**
 * What to tell the user about a row that was not saved completely.
 * @param {Record<string, string>} rejected from `rejectedLoadEntries`
 * @param {Record<string, any>} typed
 * @param {Record<string, any>} stored the row the project holds
 * @returns {string}
 */
export function rejectedEntriesMessage(rejected, typed = {}, stored = {}) {
  const fields = Object.keys(rejected);
  if (!fields.length) return '';
  const reasons = [...new Set(Object.values(rejected))].join(' ');
  const kept = fields
    .filter(field => String(typed[field] ?? '').trim() !== String(stored[field] ?? '').trim())
    .map(field => `${NUMERIC_ENTRY_FIELDS[field]?.label || field} ${hasValue(stored[field]) ? `stays ${stored[field]}` : 'stays blank'}`);
  const name = String(typed.tag || typed.description || '').trim() || 'This load';
  return `${name}: ${reasons} ${kept.length ? `Not saved: ${kept.join(', ')} in the project. ` : ''}The other values in the row are saved.`;
}

export function summarizeLoadValidation(loads = []) {
  const meaningful = Array.isArray(loads) ? loads.filter(isMeaningfulLoad) : [];
  const summary = {
    total: meaningful.length,
    complete: 0,
    incomplete: 0,
    missingSource: 0,
    missingKw: 0,
    missingVoltage: 0,
    missingPowerFactor: 0,
    missingPhases: 0,
    invalidKw: 0,
    invalidVoltage: 0,
    invalidPowerFactor: 0,
    invalidPhases: 0
  };
  meaningful.forEach(load => {
    const missing = missingLoadFields(load);
    if (missing.source) summary.missingSource += 1;
    if (missing.kw) summary.missingKw += 1;
    if (missing.voltage) summary.missingVoltage += 1;
    if (missing.powerFactor) summary.missingPowerFactor += 1;
    if (missing.phases) summary.missingPhases += 1;
    const invalid = invalidLoadFields(load);
    if (invalid.kw) summary.invalidKw += 1;
    if (invalid.voltage) summary.invalidVoltage += 1;
    if (invalid.powerFactor) summary.invalidPowerFactor += 1;
    if (invalid.phases) summary.invalidPhases += 1;
    if (Object.values(missing).some(Boolean) || Object.values(invalid).some(Boolean)) summary.incomplete += 1;
    else summary.complete += 1;
  });
  return summary;
}

export function getEquipmentSourceOptions(equipment = []) {
  const values = new Set();
  (Array.isArray(equipment) ? equipment : []).forEach(row => {
    ['tag', 'ref', 'id'].forEach(key => {
      const value = String(row?.[key] || '').trim();
      if (value) values.add(value);
    });
  });
  return Array.from(values).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** Names of an import column that says how many of a load there are. */
const QUANTITY_FIELDS = ['quantity', 'qty', 'count', 'noofunits', 'numberofunits', 'noofloads', 'numberofloads'];

/** @param {unknown} name */
export const isQuantityField = name => QUANTITY_FIELDS.includes(String(name ?? '').toLowerCase().replace(/[^a-z]/g, ''));

/**
 * Takes the quantity off imported loads, because one row of the Load List is one load, and says which rows had one that
 * was not 1. A row for 3 pumps of 15 kW comes in as one 15 kW load, so its name has to be shown before the import.
 * @param {Record<string, any>[]} rows
 * @returns {{ loads: Record<string, any>[], dropped: Array<{ name: string, quantity: string }> }}
 */
export function takeImportQuantities(rows) {
  /** @type {Array<{ name: string, quantity: string }>} */
  const dropped = [];
  const loads = rows.map((row, index) => {
    if (!row || typeof row !== 'object') return row;
    const fields = Object.keys(row).filter(isQuantityField);
    const quantity = fields.map(field => String(row[field] ?? '').trim()).find(Boolean) ?? '';
    if (quantity && Number.parseFloat(quantity) !== 1) {
      dropped.push({ name: String(row.tag || row.ref || row.id || row.description || '').trim() || `Row ${index + 1}`, quantity });
    }
    return fields.length ? Object.fromEntries(Object.entries(row).filter(([field]) => !fields.includes(field))) : row;
  });
  return { loads, dropped };
}

export function previewLoadImport(currentRows = [], incomingRows = []) {
  const current = Array.isArray(currentRows) ? currentRows.filter(isMeaningfulLoad) : [];
  const incoming = Array.isArray(incomingRows) ? incomingRows.filter(isMeaningfulLoad) : [];
  const index = new Map();
  current.forEach(row => {
    const id = identityValue(row);
    if (id) index.set(id, row);
  });

  let mergeCreates = 0;
  let mergeUpdates = 0;
  let mergeUnchanged = 0;
  incoming.forEach(row => {
    const id = identityValue(row);
    const existing = id ? index.get(id) : null;
    if (!existing) {
      mergeCreates += 1;
    } else if (rowChanged(existing, row)) {
      mergeUpdates += 1;
    } else {
      mergeUnchanged += 1;
    }
  });

  return {
    current: current.length,
    incoming: incoming.length,
    replaceCount: incoming.length,
    mergeCreates,
    mergeUpdates,
    mergeUnchanged
  };
}

export function mergeLoadRows(currentRows = [], incomingRows = []) {
  const result = (Array.isArray(currentRows) ? currentRows : []).map(row => ({ ...row }));
  const index = new Map();
  result.forEach((row, idx) => {
    const id = identityValue(row);
    if (id) index.set(id, idx);
  });

  (Array.isArray(incomingRows) ? incomingRows : []).filter(isMeaningfulLoad).forEach(row => {
    const id = identityValue(row);
    const matchIndex = id ? index.get(id) : undefined;
    if (matchIndex === undefined) {
      result.push({ ...row });
      if (id) index.set(id, result.length - 1);
      return;
    }
    result[matchIndex] = mergeRow(result[matchIndex], row);
  });
  return result;
}
