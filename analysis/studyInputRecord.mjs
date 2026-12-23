// @ts-check
/**
 * What a study ran on, kept small, so that a change can be found and named.
 *
 * Each run's provenance holds an input record: one fingerprint for each part of the project (the cables, the
 * loads, the One-Line, ...) and the few values of the project details and the Design Basis. Comparing those
 * fingerprints, for the parts the study reads, decides whether a result is out of date. That needs nothing else.
 *
 * To name a change, the rows behind a fingerprint are kept once, whatever the number of studies that ran on
 * them, in the project setting `studyInputRecords`. The newest rows of each part are kept in full and older ones
 * as their difference from those. When rows take too much room, the longest columns (descriptions first) are left
 * out, and then all but one short fingerprint of each row: the app then still says which rows changed. Losing the
 * rows never makes a result read as current.
 */

import { cableRacewayPlaces } from './racewayAssignments.mjs';
import { deriveSiteData } from './siteData.mjs';
import { ALL_PARTS, IGNORED, ROW_PARTS, VALUE_PARTS, CYBER_FIELDS, DRAWN_WIRE_FIELDS, PANEL_CIRCUITS, readsValue, studyInputParts } from './studyInputFields.mjs';

/** @typedef {import('./studyInputFields.mjs').RowPart} RowPart */
/** @typedef {import('./studyInputFields.mjs').ValuePart} ValuePart */
/** @typedef {import('./studyInputFields.mjs').InputPart} InputPart */
/** @typedef {string | number | boolean | any[]} FieldValue */
/** @typedef {Record<string, FieldValue>} Fields */
/**
 * @typedef {{ id: string, name: string, fields: Fields | null, print: string, dropped?: Set<string> }} InputRow
 * `fields` is null when only the row's fingerprint was kept; `dropped` names the columns that were left out.
 * @typedef {{ part: RowPart, rows: InputRow[] }} RowSet
 * @typedef {{ version: number, parts: Record<string, string>, values: Record<string, Fields> }} InputRecord
 * @typedef {{ version: number, parts: Record<string, any> }} RecordStore
 */

/** Raised when the same data would give other fingerprints. Older records are then compared the old way. */
export const INPUT_RECORD_VERSION = 1;
export const INPUT_RECORD_STORE_VERSION = 1;

/** Characters one part may take in full, and all parts together. A project shares about 5 MB of browser storage. */
export const PART_BUDGET = 160_000;
export const STORE_BUDGET = 400_000;

const isObject = (/** @type {any} */ value) => value !== null && typeof value === 'object';
const text = (/** @type {any} */ value) => String(value ?? '').trim();

/** Two separate 32-bit hashes of one text, so that two different inputs do not share a fingerprint by chance. @param {string} value */
export function fingerprintText(value) {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x5bd1e995);
    second ^= second >>> 15;
  }
  return `${(first >>> 0).toString(36)}-${(second >>> 0).toString(36)}`;
}

/** Nothing entered: a cell that was never filled in and one that was cleared are the same to the user. @param {any} value */
function isBlank(value) {
  if (value === null || value === undefined || value === '') return true;
  if (typeof value === 'number') return !Number.isFinite(value);
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'object' && Object.keys(value).length === 0;
}

/** The tag of a nested record, so that a change says "conduit C1" and not "conduit 0". @param {any} item @param {number} index */
const itemKey = (item, index) => text(item?.conduit_id || item?.tag || item?.id || item?.circuit || item?.name || item?.number) || String(index + 1);

/**
 * A record as one flat list of fields, blank ones and ignored ones left out.
 * @param {any} record
 * @param {(path: string) => boolean} ignored
 * @param {string} [prefix]
 * @param {Fields} [into]
 * @returns {Fields}
 */
function flatten(record, ignored, prefix = '', into = {}) {
  Object.keys(record).forEach(key => {
    const path = prefix + key;
    const value = record[key];
    // Fields that start with _ are the app's own marks.
    if (key.startsWith('_') || typeof value === 'function' || isBlank(value) || ignored(path)) return;
    if (!isObject(value)) into[path] = value;
    else if (!Array.isArray(value)) flatten(value, ignored, `${path}.`, into);
    else if (!value.some(isObject)) into[path] = value;
    else {
      const used = new Set();
      value.forEach((item, index) => {
        if (isBlank(item)) return;
        let name = itemKey(item, index);
        while (used.has(name)) name += '+';
        used.add(name);
        // The place in the list counts too: a reader may take the first match.
        into[`${path}.${name}.#`] = index + 1;
        if (isObject(item)) flatten(item, ignored, `${path}.${name}.`, into);
        else into[`${path}.${name}`] = item;
      });
    }
  });
  return into;
}

/** @param {Fields} fields */
const serializeFields = fields => JSON.stringify(Object.keys(fields).sort().map(field => [field, fields[field]]));

/** @param {string} id @param {string} name @param {Fields} fields @returns {InputRow} */
const makeRow = (id, name, fields) => ({ id, name: name || id, fields, print: fingerprintText(serializeFields(fields)) });

/** Where Optimal Route saved the way of a cable, piece by piece. */
const ROUTE = /^route_segments\.(.+)\.([^.]+)$/;

const panelCircuit = (/** @type {string} */ field) => PANEL_CIRCUITS.includes(field.split('.')[0]);
const lower = (/** @type {any} */ value) => text(value).toLowerCase();
/**
 * Fields that a stored row may hold and that don't count, by part. A load that is placed on the panel its Source names
 * already is fed from the same place as before, and every study reads the two as one.
 * @type {Partial<Record<RowPart, (field: string, fields: Fields) => boolean>>}
 */
const UNCOUNTED = {
  cables: field => IGNORED.cables.has(field),
  oneLine: field => panelCircuit(field) || (field.startsWith('cable.') && IGNORED.cables.has(field.slice(6))),
  // The Panel Schedule writes the last two down by itself: that a panel has breakers, and its source under a second name.
  panels: (field, fields) => panelCircuit(field) || (field === 'branchDeviceType' && fields.branchDeviceType === 'breaker')
    || (field === 'fedFrom' && lower(fields.fedFrom) === lower(fields.source || fields.fed_from)),
  loads: (field, fields) => IGNORED.loads.has(field) || (field === 'panelId' && lower(fields.panelId) === lower(fields.source)),
};

/**
 * A row as it is compared: without what the app writes down by itself. Of a saved route only the raceways count that
 * the Cable Schedule doesn't assign, because those decide which tray carries the cable. A route through the trays a
 * cable was in already changes nothing. Rows kept by an older version of the app still hold all of it.
 * @param {RowPart} part @param {InputRow} row @returns {InputRow}
 */
function compared(part, row) {
  if (!row.fields || row.dropped || !UNCOUNTED[part]) return row;
  const { fields } = row;
  const names = Object.keys(fields);
  const written = names.filter(field => UNCOUNTED[part]?.(field, fields));
  const onRoute = part === 'cables' ? names.filter(field => ROUTE.test(field)) : [];
  if (!written.length && !onRoute.length) return row;
  const left = new Set([...written, ...onRoute]);
  const kept = Object.fromEntries(names.filter(field => !left.has(field)).map(field => [field, fields[field]]));
  if (onRoute.length) {
    /** @type {Record<string, any>} */
    const segments = {};
    onRoute.forEach(field => {
      const [, piece, name] = ROUTE.exec(field) || [];
      segments[piece] = { ...segments[piece], [name]: fields[field] };
    });
    const { ids, assigned } = cableRacewayPlaces({ ...kept, route_segments: Object.values(segments) });
    const own = new Set(assigned.map(id => id.toLowerCase()));
    const added = ids.filter(id => !own.has(id.toLowerCase())).sort();
    if (added.length) kept.routed_raceways = added;
  }
  return makeRow(row.id, row.name, kept);
}

/** Ids that occur twice are told apart, in the order they stand. @param {Set<string>} used @param {string} id */
function uniqueId(used, id) {
  let candidate = id;
  for (let count = 2; used.has(candidate); count += 1) candidate = `${id}#${count}`;
  used.add(candidate);
  return candidate;
}

const ROW_ID = /** @type {Record<string, string[]>} */ ({
  equipment: ['id', 'ref', 'tag'], equipmentCyber: ['id', 'ref', 'tag'], loads: ['id', 'ref', 'tag'], panels: ['id', 'ref', 'tag'],
  cables: ['id', 'tag', 'name'], trays: ['id', 'tray_id'], conduits: ['id', 'conduit_id'], ductbanks: ['id', 'ductbank_id', 'tag'],
});
const ROW_NAME = /** @type {Record<string, string[]>} */ ({
  equipment: ['tag', 'ref', 'description', 'id'], equipmentCyber: ['tag', 'ref', 'description', 'id'], loads: ['tag', 'ref', 'description', 'id'],
  panels: ['tag', 'ref', 'description', 'id'], cables: ['tag', 'name', 'id'], trays: ['tray_id', 'tag', 'id'],
  conduits: ['conduit_id', 'tag', 'id'], ductbanks: ['tag', 'ductbank_id', 'label', 'id'],
});
/** @param {any} record @param {string[]} fields */
const firstText = (record, fields) => fields.map(field => text(record?.[field])).find(Boolean) || '';

/** @param {RowPart} part @param {any} records @returns {InputRow[]} */
function scheduleRows(part, records) {
  const used = new Set();
  const ignoredFields = IGNORED[part];
  const cyber = part === 'equipmentCyber';
  return (Array.isArray(records) ? records : []).flatMap((record, index) => {
    if (!isObject(record)) return [];
    const source = cyber ? Object.fromEntries(CYBER_FIELDS.map(field => [field, record[field]])) : record;
    const fields = flatten(source, path => ignoredFields.has(path));
    // A row with nothing in it, such as the empty last row of a schedule, is no row. An item with no cyber data is.
    if (cyber ? !firstText(record, ROW_NAME[part]) : !Object.keys(fields).some(field => field !== 'id' && fields[field] !== false)) return [];
    const id = uniqueId(used, firstText(record, ROW_ID[part]) || `row ${index + 1}`);
    return [compared(part, makeRow(id, firstText(record, ROW_NAME[part]), fields))];
  });
}

/** @param {string} path */
function ignoredOnDrawing(path) {
  if (IGNORED.oneLine.has(path)) return true;
  if (path.startsWith('cable.')) return IGNORED.cables.has(path.slice(6));
  if (path.startsWith('props.')) return IGNORED.loads.has(path.slice(6)) || IGNORED.oneLine.has(path.slice(6));
  return false;
}
const wireFields = new Set(DRAWN_WIRE_FIELDS);
/** @param {string} path */
const ignoredOnWire = path => wireFields.has(path) || ignoredOnDrawing(path);

const CONDUCTORS = new Set(['cable', 'busway', 'feeder']);
const isConductor = (/** @type {any} */ component) => [component.type, component.subtype].some(value => CONDUCTORS.has(text(value).toLowerCase()));

/** @param {any} component */
function componentFields(component) {
  const { connections, ports, x, ...own } = component;
  const fields = flatten(own, ignoredOnDrawing);
  // On a drawn symbol `x` is a position, which `y` gives away. Without `y` the studies read it as a reactance.
  if (component.y === undefined && !isBlank(x)) fields.x = x;
  if (Array.isArray(ports) && ports.length) fields.ports = ports.length;
  // Without a typed length, a cable with a drawn line is read differently from one without (drawnCableImpedance.mjs).
  const wire = (Array.isArray(connections) ? connections : []).find(item => item?.target);
  if (isConductor(component) && !component.cable?.manual_length && Number(wire?.length) > 0) fields.line_on_drawing = true;
  return fields;
}

const componentName = (/** @type {any} */ component) => firstText(component, ['tag', 'label', 'ref']) || firstText(component?.props, ['tag', 'label']) || text(component?.id);

/** @param {any} end */
const endId = end => text(isObject(end) ? end.component || end.componentId || end.id : end);

/** The symbols of the drawing, then its wires. @param {any} oneLine @returns {InputRow[]} */
function drawingRows(oneLine) {
  const sheets = Array.isArray(oneLine) ? [{ components: oneLine }] : Array.isArray(oneLine?.sheets) ? oneLine.sheets : [];
  const used = new Set();
  /** @type {InputRow[]} */
  const symbols = [];
  /** @type {InputRow[]} */
  const wires = [];
  const names = new Map(sheets.flatMap((/** @type {any} */ sheet) => (Array.isArray(sheet?.components) ? sheet.components : [])
    .filter(isObject).map((/** @type {any} */ component) => [text(component.id), componentName(component)])));
  const nameOf = (/** @type {string} */ id) => names.get(id) || id;
  const addWire = (/** @type {string} */ kind, /** @type {any} */ wire, /** @type {string} */ from, /** @type {string} */ to) => {
    const fields = flatten(wire, ignoredOnWire);
    const cable = firstText(wire.cable, ['tag', 'name']) || firstText(wire, ['cable_tag', 'tag']);
    wires.push(makeRow(uniqueId(used, `${kind}${from}>${to}`), cable || `the line from ${nameOf(from)} to ${nameOf(to)}`, fields));
  };
  sheets.forEach((/** @type {any} */ sheet) => {
    (Array.isArray(sheet?.components) ? sheet.components : []).filter(isObject).forEach((/** @type {any} */ component) => {
      symbols.push(makeRow(uniqueId(used, text(component.id) || 'symbol'), componentName(component), componentFields(component)));
      (Array.isArray(component.connections) ? component.connections : []).forEach((/** @type {any} */ wire) => {
        const record = isObject(wire) ? wire : { target: wire };
        addWire('', record, text(component.id), endId(record.target));
      });
    });
    // A sheet also keeps a flat list of its wires, which some studies read.
    (Array.isArray(sheet?.connections) ? sheet.connections : []).filter(isObject).forEach((/** @type {any} */ wire) => {
      addWire('sheet:', wire, endId(wire.from ?? wire.source), endId(wire.to ?? wire.target));
    });
  });
  return [...symbols, ...wires];
}

/** @param {RowPart} part @param {any} snapshot @returns {RowSet} */
function buildRowSet(part, snapshot) {
  const rows = part === 'oneLine' ? drawingRows(snapshot?.oneLine) : scheduleRows(part, snapshot?.[part === 'equipmentCyber' ? 'equipment' : part]);
  return { part, rows };
}

/** @param {RowSet} set */
const fingerprintRowSet = set => fingerprintText(set.rows.map(row => `${row.id}\u0001${row.print}`).join('\u0002'));

/** The site data in use: the project's record, or what its details hold until somebody edits the record. @param {any} snapshot */
const siteValues = snapshot => snapshot?.siteData || Object.fromEntries(Object.entries(deriveSiteData(snapshot?.projectMeta).values).map(([key, entry]) => [key, entry.value]));

/** @param {ValuePart} part @param {any} snapshot @returns {Fields} */
function buildValues(part, snapshot) {
  const source = part === 'siteData' ? siteValues(snapshot) : snapshot?.[part];
  return isObject(source) ? flatten(source, path => IGNORED[part].has(path)) : {};
}

// ---------------------------------------------------------------------------
// The rows behind the fingerprints seen on this page
// ---------------------------------------------------------------------------

/** Enough for the states a page meets while it is open: the newest one and those of the saved studies. */
const SEEN_LIMIT = 80;
/** @type {Map<string, RowSet>} */
const seen = new Map();

/** @param {string} print @param {RowSet} set */
function remember(print, set) {
  seen.delete(print);
  seen.set(print, set);
  while (seen.size > SEEN_LIMIT) seen.delete(/** @type {string} */ (seen.keys().next().value));
}

/** Whether the rows behind a record are still in this page's memory. @param {InputRecord} record */
export const hasSeenRows = record => Object.values(record.parts).every(print => seen.has(print));

/** For tests: start as a page that has just been opened. */
export const forgetSeenRows = () => seen.clear();

/**
 * The input record of the project as it is now.
 * @param {any} snapshot see getStudySourceSnapshot() in dataStore.mjs, after normalizeStudySourceSnapshot()
 * @returns {InputRecord}
 */
export function captureInputRecord(snapshot) {
  /** @type {Record<string, string>} */
  const parts = {};
  ROW_PARTS.forEach(part => {
    const set = buildRowSet(part, snapshot);
    if (!set.rows.length) return;
    parts[part] = fingerprintRowSet(set);
    remember(parts[part], set);
  });
  /** @type {Record<string, Fields>} */
  const values = {};
  VALUE_PARTS.forEach(part => {
    const fields = buildValues(part, snapshot);
    if (Object.keys(fields).length) values[part] = fields;
  });
  return { version: INPUT_RECORD_VERSION, parts, values };
}

/** @param {any} record @returns {record is InputRecord} */
export const isInputRecord = record => record?.version === INPUT_RECORD_VERSION && isObject(record.parts) && isObject(record.values);

/** The values of one part that a study reads. @param {string} studyKey @param {any} record @param {string} part @returns {Fields} */
const readValues = (studyKey, record, part) => Object.fromEntries(Object.entries(record.values[part] || {}).filter(([field]) => readsValue(studyKey, field, part)));

/**
 * The parts a study reads that differ between two records.
 * @param {string} studyKey
 * @param {any} saved the record of the run
 * @param {any} current
 * @param {RecordStore | null} [store] the kept rows, for records an older version of the app made
 * @returns {InputPart[] | null} null when they can't be compared, as for a result saved before records were kept
 */
export function changedInputParts(studyKey, saved, current, store = null) {
  if (!isInputRecord(saved) || !isInputRecord(current)) return null;
  return studyInputParts(studyKey).filter(part => (VALUE_PARTS.includes(/** @type {ValuePart} */ (part))
    ? serializeFields(readValues(studyKey, saved, part)) !== serializeFields(readValues(studyKey, current, part))
    : (saved.parts[part] || '') !== (current.parts[part] || '') && !sameRows(saved.parts[part], current.parts[part], store)));
}

/**
 * Whether two fingerprints stand for the same rows after all: an older version of the app counted fields in them that
 * no study reads. Without the rows the answer is no.
 * @param {string | undefined} before @param {string | undefined} now @param {RecordStore | null} store
 */
function sameRows(before, now, store) {
  if (!before || !now) return false;
  const set = readRowSet(store, before);
  if (!set || fingerprintRowSet(set) !== now) return false;
  // Reports ask again without the store.
  remember(before, set);
  return true;
}

// ---------------------------------------------------------------------------
// The stored form
// ---------------------------------------------------------------------------

const sizeOf = (/** @type {any} */ value) => JSON.stringify(value).length;
/** Half of a row's fingerprint, kept in place of its values. @param {InputRow} row */
const shortPrint = row => row.print.split('-')[1];

/**
 * One field of many rows. A field that is the same everywhere is stored once; one with few different values
 * as a list of them and each row's place in it; a blank is null.
 * @param {(FieldValue | undefined)[]} values
 */
function packColumn(values) {
  const keys = values.map(value => (value === undefined ? '' : JSON.stringify(value)));
  const distinct = [...new Set(keys)];
  if (distinct.length === 1 && distinct[0]) return { v: values[0] };
  if (distinct.length <= values.length / 2) {
    const places = new Map(distinct.map((entry, index) => [entry, index.toString(36)]));
    return { d: distinct.map(entry => (entry ? JSON.parse(entry) : null)), i: keys.map(entry => places.get(entry)).join(distinct.length > 36 ? ',' : '') };
  }
  return values.map(value => value ?? null);
}

/** @param {any} column @param {number} count @returns {any[]} */
function unpackColumn(column, count) {
  if (Array.isArray(column)) return column;
  if (Object.prototype.hasOwnProperty.call(column, 'v')) return new Array(count).fill(column.v);
  const places = column.d.length > 36 ? column.i.split(',') : [...column.i];
  return places.map((/** @type {string} */ place) => column.d[Number.parseInt(place, 36)]);
}

/** Left out first when a part is too large: words a study does not calculate with. */
const LONG_WORDS = /description|label|manufacturer|model|catalog|_ref$|Ref$|reference/i;

/**
 * @param {InputRow[]} rows
 * @param {number} [budget] characters
 * @returns {any | null} null when the rows don't fit
 */
function packRows(rows, budget = Infinity) {
  const ids = rows.map(row => row.id);
  const names = rows.map(row => row.name);
  // A column that is missing from one row, because it was left out earlier, is left out of all.
  const dropped = new Set(rows.flatMap(row => [...(row.dropped || [])]));
  const fields = [...new Set(rows.flatMap(row => Object.keys(row.fields || {})))].filter(field => !dropped.has(field));
  const columns = fields.map(field => {
    const values = rows.map(row => row.fields?.[field]);
    // Tags repeat the row's id or name, which is kept anyway.
    const copy = values.every((value, index) => value === names[index]) ? 'n' : values.every((value, index) => value === ids[index]) ? 'id' : '';
    const packed = copy ? { c: copy } : packColumn(values);
    return { field, packed, size: sizeOf(packed) + field.length + 4 };
  });
  /** @type {any} */
  const packed = { id: ids };
  if (rows.some(row => row.name !== row.id)) packed.n = names.map((name, index) => (name === ids[index] ? null : name));
  let total = sizeOf(packed) + columns.reduce((sum, column) => sum + column.size, 0);
  const byLoss = [...columns].sort((a, b) => Number(LONG_WORDS.test(b.field)) - Number(LONG_WORDS.test(a.field)) || b.size - a.size);
  const prints = rows.length * 11;
  while (total + (dropped.size ? prints : 0) > budget) {
    const column = byLoss.shift();
    if (!column) return null;
    dropped.add(column.field);
    total -= column.size;
  }
  packed.f = Object.fromEntries(columns.filter(column => !dropped.has(column.field)).map(column => [column.field, column.packed]));
  if (dropped.size) Object.assign(packed, { x: [...dropped], p: rows.map(shortPrint) });
  return packed;
}

/** Only which rows there were, with a short fingerprint of each. @param {InputRow[]} rows */
const packPrints = rows => ({
  id: rows.map(row => row.id),
  ...(rows.some(row => row.name !== row.id) ? { n: rows.map(row => (row.name === row.id ? null : row.name)) } : {}),
  p: rows.map(shortPrint),
});

/** @param {any} packed @returns {InputRow[]} */
function unpackRows(packed) {
  const count = packed.id.length;
  const names = packed.id.map((/** @type {string} */ id, /** @type {number} */ index) => packed.n?.[index] || id);
  const columns = Object.entries(packed.f || {}).map(([field, column]) => [field, column.c ? (column.c === 'n' ? names : packed.id) : unpackColumn(column, count)]);
  const dropped = packed.x ? new Set(packed.x) : null;
  return packed.id.map((/** @type {string} */ id, /** @type {number} */ index) => {
    const name = names[index];
    if (!packed.f) return { id, name, fields: null, print: `-${packed.p[index]}` };
    const fields = Object.fromEntries(columns.filter(([, values]) => values[index] !== null).map(([field, values]) => [field, values[index]]));
    return dropped ? { id, name, fields, print: `-${packed.p[index]}`, dropped } : makeRow(id, name, fields);
  });
}

/**
 * The rows behind a fingerprint, or null when they are not kept.
 * @param {RecordStore | null | undefined} store
 * @param {string} print
 * @returns {RowSet | null}
 */
export function readRowSet(store, print) {
  if (seen.has(print)) return seen.get(print) || null;
  try {
    const entry = store?.version === INPUT_RECORD_STORE_VERSION ? store.parts?.[print] : null;
    if (!entry) return null;
    const asCompared = (/** @type {InputRow[]} */ rows) => rows.map(row => compared(entry.part, row));
    if (!entry.base) return { part: entry.part, rows: asCompared(unpackRows(entry.rows)) };
    const base = store?.parts?.[entry.base];
    if (!base || base.base) return null;
    const changed = new Map(unpackRows(entry.rows).map(row => [row.id, row]));
    const gone = new Set(entry.gone || []);
    const rows = unpackRows(base.rows).filter(row => !gone.has(row.id)).map(row => {
      const own = changed.get(row.id);
      changed.delete(row.id);
      return own || row;
    });
    const all = [...rows, ...changed.values()];
    if (!entry.order) return { part: entry.part, rows: asCompared(all) };
    const byId = new Map(asCompared(all).map(row => [row.id, row]));
    return { part: entry.part, rows: entry.order.map((/** @type {string} */ id) => byId.get(id)).filter(Boolean) };
  } catch (error) {
    // A damaged entry costs the names of the changes, nothing else.
    console.warn('An input record could not be read.', error);
    return null;
  }
}

/** @param {InputRow} a @param {InputRow} b */
const sameRow = (a, b) => (a.print.startsWith('-') || b.print.startsWith('-') ? shortPrint(a) === shortPrint(b) : a.print === b.print);

/** An older row set as its difference from the newest. @param {RowSet} set @param {string} basePrint @param {RowSet} base */
function packDifference(set, basePrint, base) {
  const baseRows = new Map(base.rows.map(row => [row.id, row]));
  const own = new Set(set.rows.map(row => row.id));
  const changed = set.rows.filter(row => {
    const other = baseRows.get(row.id);
    return !other || !sameRow(other, row) || other.name !== row.name;
  });
  const gone = base.rows.filter(row => !own.has(row.id)).map(row => row.id);
  // Reading puts new rows last; the order is stored only when that is wrong.
  const added = new Set(changed.filter(row => !baseRows.has(row.id)).map(row => row.id));
  const readBack = [...base.rows.filter(row => own.has(row.id)).map(row => row.id), ...added];
  const order = set.rows.map(row => row.id);
  return {
    part: set.part, base: basePrint, rows: changed.some(row => !row.fields) ? packPrints(changed) : packRows(changed),
    ...(gone.length ? { gone } : {}),
    ...(readBack.some((id, index) => id !== order[index]) ? { order } : {}),
  };
}

/** @param {RowSet} set */
const packPart = set => {
  const rows = set.rows.every(row => row.fields) ? packRows(set.rows, PART_BUDGET) : null;
  return { part: set.part, rows: rows || packPrints(set.rows) };
};

/** The fingerprints whose rows a set of provenance records needs. @param {any[]} provenanceRecords @returns {Set<string>} newest last */
function referencedPrints(provenanceRecords) {
  const prints = new Set();
  provenanceRecords.filter(record => isInputRecord(record?.inputRecord))
    .sort((a, b) => text(a.capturedAt).localeCompare(text(b.capturedAt)))
    .forEach(record => studyInputParts(record.studyKey).forEach(part => {
      const print = record.inputRecord.parts[part];
      if (!print) return;
      prints.delete(print);
      prints.add(print);
    }));
  return prints;
}

/**
 * The stored rows for these runs: what they need is added from this page's memory, and what no run needs is dropped.
 * @param {RecordStore | null | undefined} store
 * @param {any[]} provenanceRecords every provenance record of the scenario, of all cases
 * @returns {RecordStore} the same object when nothing changes
 */
export function updateRecordStore(store, provenanceRecords) {
  const kept = store?.version === INPUT_RECORD_STORE_VERSION && isObject(store.parts) ? store.parts : {};
  const wanted = [...referencedPrints(provenanceRecords)];
  const missing = wanted.filter(print => !kept[print] && seen.has(print));
  const unused = Object.keys(kept).filter(print => !wanted.includes(print));
  if (store && !missing.length && !unused.length) return store;

  const sets = new Map(wanted.map(print => [print, readRowSet(store, print)]));
  /** @type {Record<string, any>} */
  const parts = {};
  ROW_PARTS.forEach(part => {
    const prints = wanted.filter(print => sets.get(print)?.part === part);
    const newest = prints[prints.length - 1];
    const base = newest && sets.get(newest);
    if (!base) return;
    parts[newest] = packPart(base);
    const stored = { part, rows: unpackRows(parts[newest].rows) };
    prints.slice(0, -1).forEach(print => {
      const set = /** @type {RowSet} */ (sets.get(print));
      const difference = packDifference(set, newest, stored);
      const alone = packPart(set);
      parts[print] = sizeOf(difference) < sizeOf(alone) ? difference : alone;
    });
  });
  return { version: INPUT_RECORD_STORE_VERSION, parts: withinBudget(parts, sets) };
}

/**
 * Shorten the largest parts, then drop the oldest, until all fit.
 * @param {Record<string, any>} parts
 * @param {Map<string, RowSet | null>} sets
 */
function withinBudget(parts, sets) {
  let total = sizeOf(parts);
  if (total <= STORE_BUDGET) return parts;
  /** @type {Record<string, any>} */
  const next = {};
  // Each on its own now, so that dropping one leaves the others readable.
  [...sets].reverse().forEach(([print, set]) => {
    if (!set || !parts[print]) return;
    const short = { part: set.part, rows: packPrints(set.rows) };
    const full = packPart(set);
    const room = STORE_BUDGET - sizeOf(next);
    if (sizeOf(full) <= room / 2) next[print] = full;
    else if (sizeOf(short) <= room) next[print] = short;
  });
  total = sizeOf(next);
  return total <= STORE_BUDGET ? next : {};
}

// ---------------------------------------------------------------------------
// The difference between two row sets
// ---------------------------------------------------------------------------

/**
 * @typedef {{ kind: 'added' | 'removed' | 'order' | 'changed', part: InputPart, id?: string, name?: string, also?: boolean }} RowChange
 * @typedef {{ kind: 'field', part: InputPart, id: string, name: string, field: string, before: FieldValue | null, after: FieldValue | null }} FieldChange
 * @typedef {RowChange | FieldChange} InputChange
 * `changed` with a name: the row differs and its values were not kept, or not all of them (`also`). Without a name:
 * the part differs.
 */

/** @param {Fields} before @param {Fields} after @returns {string[]} */
const changedFields = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])]
  .filter(field => JSON.stringify(before[field]) !== JSON.stringify(after[field]));

/** Whether these fields are all that changed on a row that was kept without its longest columns. @param {InputRow} before @param {InputRow} after @param {string[]} fields */
function explains(before, after, fields) {
  if (after.dropped) return true;
  const undone = { ...after.fields };
  fields.forEach(field => {
    if (before.fields?.[field] === undefined) delete undone[field];
    else undone[field] = before.fields[field];
  });
  return shortPrint(makeRow(before.id, before.name, /** @type {Fields} */ (undone))) === shortPrint(before);
}

/** @param {RowSet | null} before @param {RowSet | null} after @param {RowPart} part @returns {InputChange[]} */
function rowChanges(before, after, part) {
  if (!before || !after) return [{ kind: 'changed', part }];
  const old = new Map(before.rows.map(row => [row.id, row]));
  const now = new Map(after.rows.map(row => [row.id, row]));
  /** @type {InputChange[]} */
  const changes = [];
  after.rows.forEach(row => {
    const previous = old.get(row.id);
    if (!previous) {
      changes.push({ kind: 'added', part, id: row.id, name: row.name });
    } else if (!sameRow(previous, row)) {
      const dropped = new Set([...(previous.dropped || []), ...(row.dropped || [])]);
      const fields = previous.fields && row.fields ? changedFields(previous.fields, row.fields).filter(field => !dropped.has(field)) : [];
      fields.forEach(field => changes.push({
        kind: 'field', part, id: row.id, name: row.name, field, before: previous.fields?.[field] ?? null, after: row.fields?.[field] ?? null,
      }));
      if (!fields.length || (dropped.size && !explains(previous, row, fields))) {
        changes.push({ kind: 'changed', part, id: row.id, name: row.name, also: fields.length > 0 });
      }
    }
  });
  before.rows.filter(row => !now.has(row.id)).forEach(row => changes.push({ kind: 'removed', part, id: row.id, name: row.name }));
  const inBoth = (/** @type {RowSet} */ set, /** @type {Map<string, any>} */ other) => set.rows.filter(row => other.has(row.id)).map(row => row.id).join('\u0001');
  if (inBoth(before, now) !== inBoth(after, old)) changes.push({ kind: 'order', part });
  return changes.length ? changes : [{ kind: 'changed', part }];
}

/**
 * Every change in the data a study reads, between its run and now.
 * @param {string} studyKey
 * @param {any} saved the record of the run
 * @param {any} current
 * @param {RecordStore | null | undefined} store
 * @returns {InputChange[] | null} null when they can't be compared
 */
export function listInputChanges(studyKey, saved, current, store) {
  const parts = changedInputParts(studyKey, saved, current, store);
  if (!parts) return null;
  const empty = (/** @type {RowPart} */ part) => ({ part, rows: [] });
  return ALL_PARTS.filter(part => parts.includes(part)).flatMap(part => {
    if (VALUE_PARTS.includes(/** @type {ValuePart} */ (part))) {
      const before = readValues(studyKey, saved, part);
      const after = readValues(studyKey, current, part);
      return changedFields(before, after).map(field => /** @type {InputChange} */ ({
        kind: 'field', part, id: part, name: '', field, before: before[field] ?? null, after: after[field] ?? null,
      }));
    }
    const rowPart = /** @type {RowPart} */ (part);
    return rowChanges(
      saved.parts[part] ? readRowSet(store, saved.parts[part]) : empty(rowPart),
      current.parts[part] ? readRowSet(store, current.parts[part]) : empty(rowPart),
      rowPart,
    );
  });
}
