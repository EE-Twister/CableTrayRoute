import { assignScheduleRows } from './scheduleRowOwners.mjs';

const DEFAULT_IDENTITY_FIELDS = ['ref', 'id', 'tag'];

const CANVAS_ONLY_FIELDS = new Set([
  'x', 'y', 'z', 'width', 'height', 'rotation', 'ports', 'position',
  'selected', 'dragging', 'layerId', 'projectEntity', 'projectCircuit',
  'entityId', 'circuitId', 'diagramKey', 'impedance_entered_for', 'scheduleLink'
]);

const STABLE_IDENTITY_FIELDS = new Set(['id', 'ref', 'cable_id', 'cableId']);

const COLLECTION_IDENTITY_FIELDS = {
  equipment: ['ref', 'id', 'tag'],
  panels: ['ref', 'id', 'tag'],
  loads: ['ref', 'id', 'tag'],
  cables: ['tag', 'id', 'cable_id', 'cableId', 'ref']
};

function cloneRecord(record) {
  return record && typeof record === 'object'
    ? JSON.parse(JSON.stringify(record))
    : {};
}

function isEmptyValue(value) {
  if (Array.isArray(value)) return value.length === 0;
  if (value && typeof value === 'object') return Object.keys(value).length === 0;
  return value === null || value === undefined || String(value).trim() === '';
}

function sameValue(a, b, field = '') {
  if (isEmptyValue(a) && isEmptyValue(b)) return true;
  if (DEFAULT_IDENTITY_FIELDS.includes(field) && typeof a === 'string' && typeof b === 'string') {
    return normalizedIdentity(a) === normalizedIdentity(b);
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

function normalizedIdentity(value) {
  return String(value ?? '').trim().toLowerCase();
}

function identityValues(record, fields = DEFAULT_IDENTITY_FIELDS) {
  const identities = [];
  fields.forEach(field => {
    const value = record?.[field];
    if (!isEmptyValue(value)) identities.push(normalizedIdentity(value));
  });
  return [...new Set(identities)];
}

function isMeaningfulRecord(record) {
  if (!record || typeof record !== 'object') return false;
  return Object.entries(record).some(([key, value]) => {
    if (key.startsWith('_')) return false;
    return !isEmptyValue(value);
  });
}

export function recordIdentity(record, fields = DEFAULT_IDENTITY_FIELDS) {
  return identityValues(record, fields)[0] || '';
}

/**
 * The records to merge and how each finds its row. Cables go by link and tag,
 * and one cable may be drawn as several segments. With `ownRows` (equipment,
 * panels, loads) each symbol has a row of its own, whatever its label.
 */
function matchRecords(rows, incomingRecords, { identityFields, linkField = '', ownRows = false }) {
  const records = (Array.isArray(incomingRecords) ? incomingRecords : []).filter(isMeaningfulRecord);
  if (ownRows) {
    // A symbol can be listed twice in one collection; its first record stands for it.
    const seen = new Set();
    const symbols = records.filter(record => !record.ref || (!seen.has(record.ref) && seen.add(record.ref)));
    const assigned = assignScheduleRows(rows, symbols, { identityFields, linkField });
    return { records: symbols, matchOf: (_incoming, position) => assigned[position] };
  }
  const matchOf = incoming => {
    const linkedIdentity = normalizedIdentity(incoming?.[linkField]);
    if (linkedIdentity) {
      const linkedIndex = rows.findIndex(record => identityValues(record, identityFields).includes(linkedIdentity));
      if (linkedIndex >= 0) return linkedIndex;
    }
    const incomingIds = new Set(identityValues(incoming, identityFields));
    if (!incomingIds.size) return -1;
    return rows.findIndex(record => identityValues(record, identityFields).some(id => incomingIds.has(id)));
  };
  return { records, matchOf };
}

export function previewReconcileRecords(currentRecords = [], incomingRecords = [], options = {}) {
  const identityFields = options.identityFields || DEFAULT_IDENTITY_FIELDS;
  const fieldFilter = typeof options.fieldFilter === 'function' ? options.fieldFilter : () => true;
  const result = Array.isArray(currentRecords) ? currentRecords.map(cloneRecord) : [];
  const creates = [];
  const updates = [];
  const conflicts = [];
  const unchanged = [];

  const { records, matchOf } = matchRecords(result, incomingRecords, { ...options, identityFields });

  records.forEach((incoming, position) => {
    const matchIndex = matchOf(incoming, position);
    const incomingClone = cloneRecord(incoming);
    delete incomingClone.scheduleLink;
    delete incomingClone.diagramKey;
    delete incomingClone.impedance_entered_for;
    const identity = recordIdentity(incomingClone, identityFields);

    if (matchIndex < 0) {
      result.push(incomingClone);
      creates.push({ identity, record: incomingClone });
      return;
    }

    const existing = result[matchIndex];
    const changedFields = [];
    const conflictFields = [];

    Object.entries(incomingClone).forEach(([field, value]) => {
      if (!fieldFilter(field, value, incomingClone)) return;
      if (isEmptyValue(value)) return;

      const existingValue = existing[field];
      if (isEmptyValue(existingValue)) {
        existing[field] = cloneRecord({ value }).value;
        changedFields.push(field);
        return;
      }
      if (!sameValue(existingValue, value, field)) {
        conflictFields.push({
          field,
          currentValue: existingValue,
          incomingValue: value
        });
      }
    });

    if (changedFields.length) {
      updates.push({ identity, index: matchIndex, fields: changedFields });
    }
    if (conflictFields.length) {
      conflicts.push({ identity, index: matchIndex, fields: conflictFields });
    }
    if (!changedFields.length && !conflictFields.length) {
      unchanged.push({ identity, index: matchIndex });
    }
  });

  return {
    creates,
    updates,
    conflicts,
    unchanged,
    result,
    counts: {
      creates: creates.length,
      updates: updates.length,
      conflicts: conflicts.reduce((sum, item) => sum + item.fields.length, 0),
      conflictRecords: conflicts.length,
      unchanged: unchanged.length
    }
  };
}

export function previewScheduleReconcile(current = {}, incoming = {}) {
  const collections = ['equipment', 'panels', 'loads', 'cables'];
  const preview = {};
  collections.forEach(collection => {
    preview[collection] = previewReconcileRecords(
      current[collection] || [],
      incoming[collection] || [],
      {
        identityFields: COLLECTION_IDENTITY_FIELDS[collection] || DEFAULT_IDENTITY_FIELDS,
        linkField: collection === 'cables' ? '' : 'entityId',
        ownRows: collection !== 'cables',
        fieldFilter: field => !CANVAS_ONLY_FIELDS.has(field)
      }
    );
  });
  preview.totals = collections.reduce((totals, collection) => {
    const counts = preview[collection].counts;
    totals.creates += counts.creates;
    totals.updates += counts.updates;
    totals.conflicts += counts.conflicts;
    totals.conflictRecords += counts.conflictRecords;
    totals.unchanged += counts.unchanged;
    return totals;
  }, { creates: 0, updates: 0, conflicts: 0, conflictRecords: 0, unchanged: 0 });
  return preview;
}

export function applyScheduleReconcilePreview(preview = {}) {
  return {
    equipment: preview.equipment?.result || [],
    panels: preview.panels?.result || [],
    loads: preview.loads?.result || [],
    cables: preview.cables?.result || []
  };
}

/** Values the diagram works out by itself; a new one is not a user's edit. */
const CALCULATED_FIELDS = new Set([
  'calc_ampacity', 'voltage_drop_pct', 'sizing_warning', 'code_reference',
  'sizing_report', 'load_flow_current', 'operating_voltage',
  'voltage_mag', 'voltage_mag_a', 'voltage_mag_b', 'voltage_mag_c',
  'voltage_angle', 'voltage_angle_a', 'voltage_angle_b', 'voltage_angle_c'
]);

/** Cable fields a user can blank on the diagram. A blank anywhere else never erases a schedule value. */
const CLEARABLE_CABLE_FIELDS = Object.freeze([
  'cable_type', 'cable_rating', 'conductor_size', 'conductor_material',
  'resistance_per_km', 'reactance_per_km', 'zero_sequence_impedance', 'mutual_coupling',
  'operating_temp', 'ambient_temp', 'thermal_rating_ampacity', 'shield_armor',
  'impedance_per_length', 'capacitance_per_km', 'insulation_type', 'install_method',
  'short_circuit_rating', 'grouping_factor', 'resistance_temp_correction_coeff',
  'core_configuration', 'ground_return_path_resistance', 'impedance'
]);

/** A cable's length as measured on the drawing, not entered by a user. */
function isMeasuredLength(field, record) {
  return field === 'length' && Boolean(record.diagramKey) && !record.manual_length;
}

/** Equipment rows carry the component's id in `ref`; cable rows carry `diagramKey`. */
function diagramKeyOf(record) {
  return String(record?.diagramKey || record?.ref || '');
}

function baselineIndex(entries) {
  const byKey = new Map();
  const byTag = new Map();
  (Array.isArray(entries) ? entries : []).forEach(entry => {
    if (diagramKeyOf(entry.record)) byKey.set(diagramKeyOf(entry.record), entry);
    const tag = normalizedIdentity(entry.record.tag);
    if (tag && !byTag.has(tag)) byTag.set(tag, entry);
  });
  return record => {
    const known = byKey.get(diagramKeyOf(record));
    // A cable given another tag on the diagram is another cable.
    if (known && !(record.diagramKey && normalizedIdentity(known.record.tag) !== normalizedIdentity(record.tag))) return known;
    return record.diagramKey ? byTag.get(normalizedIdentity(record.tag)) || null : null;
  };
}

/**
 * What the diagram showed when it last agreed with the schedules, for
 * `synchronizeCanonicalSchedules`: a later save writes only what differs from
 * it. Fields the schedule row does not have yet are listed as unshared, so they
 * are still filled in; a record the schedule has never held is left out. With
 * the `previous` baseline, a row deleted while the diagram was open stays known.
 */
export function captureScheduleBaseline(incoming = {}, current = {}, previous = null) {
  return Object.fromEntries(Object.keys(COLLECTION_IDENTITY_FIELDS).map(collection => {
    const identityFields = COLLECTION_IDENTITY_FIELDS[collection];
    const linkField = collection === 'cables' ? 'circuitId' : 'entityId';
    const rows = new Map();
    (current[collection] || []).forEach(row => identityValues(row, identityFields).forEach(id => { if (!rows.has(id)) rows.set(id, row); }));
    const records = incoming[collection] || [];
    const assigned = collection === 'cables' ? null : assignScheduleRows(current[collection] || [], records, { identityFields, linkField });
    const entries = records.flatMap((record, index) => {
      const linked = rows.get(normalizedIdentity(record[linkField]));
      const row = assigned ? (current[collection] || [])[assigned[index]] : linked || identityValues(record, identityFields).map(id => rows.get(id)).find(Boolean);
      // A link without a row: the row was deleted in the schedule. A link to another symbol's row only shared its label.
      const wasKnown = assigned && (previous?.[collection] || []).some(entry => diagramKeyOf(entry.record) && diagramKeyOf(entry.record) === diagramKeyOf(record));
      if (!row) return (record[linkField] && !linked) || wasKnown ? [{ record: cloneRecord(record), unshared: new Set() }] : [];
      const unshared = new Set(Object.keys(record).filter(field => !(field in row)));
      unshared.delete('manual_length'); // set on the diagram when the length came from the schedule
      // The Cable Schedule cannot show a total impedance and saves it as blank.
      if (isEmptyValue(row.impedance)) unshared.add('impedance');
      if (record.impedance_entered_for) unshared.delete('impedance');
      return [{ record: cloneRecord(record), unshared }];
    });
    return [collection, entries];
  }));
}

/**
 * Merge records edited through a project view back into the canonical
 * schedule. The incoming page is authoritative for populated shared fields,
 * while stable record identifiers and canvas-only fields are never replaced.
 *
 * With `options.baseline`, only fields that differ from it are written, so a
 * value edited in the schedule since then is kept.
 */
export function synchronizeCanonicalRecords(currentRecords = [], incomingRecords = [], options = {}) {
  const identityFields = options.identityFields || DEFAULT_IDENTITY_FIELDS;
  const linkField = options.linkField || '';
  const fieldFilter = typeof options.fieldFilter === 'function' ? options.fieldFilter : () => true;
  const result = Array.isArray(currentRecords) ? currentRecords.map(cloneRecord) : [];
  const findBaseline = options.baseline ? baselineIndex(options.baseline) : () => null;
  const creates = [];
  const updates = [];
  const unchanged = [];

  const { records, matchOf } = matchRecords(result, incomingRecords, { identityFields, linkField, ownRows: options.ownRows });

  records.forEach((incoming, position) => {
    const matchIndex = matchOf(incoming, position);
    const incomingClone = cloneRecord(incoming);
    const known = findBaseline(incoming);
    const baseline = known?.record;
    const isChanged = field => !baseline || !sameValue(baseline[field], incoming[field], field);
    if (linkField) delete incomingClone[linkField];
    Object.keys(incomingClone).forEach(field => {
      if (CANVAS_ONLY_FIELDS.has(field) || !fieldFilter(field, incomingClone[field], incomingClone)) {
        delete incomingClone[field];
      }
    });

    if (matchIndex < 0) {
      if (!isMeaningfulRecord(incomingClone)) return;
      // Deleted in the schedule: moving the symbol does not bring the row back, editing its data does.
      if (baseline && !Object.keys(incomingClone).some(field => (
        isChanged(field) && !CALCULATED_FIELDS.has(field) && !isMeasuredLength(field, incoming)
      ))) return;
      result.push(incomingClone);
      creates.push({ identity: recordIdentity(incomingClone, identityFields), record: incomingClone });
      return;
    }

    const existing = result[matchIndex];
    const changedFields = [];
    Object.entries(incomingClone).forEach(([field, value]) => {
      if (isEmptyValue(value)) return;
      if (STABLE_IDENTITY_FIELDS.has(field) && !isEmptyValue(existing[field])) return;
      if (sameValue(existing[field], value, field) || !(isChanged(field) || known?.unshared.has(field))) return;
      // A length measured on the drawing follows the drawing only while the schedule still shows it.
      if (options.baseline && isMeasuredLength(field, incoming) && !isEmptyValue(existing[field])
        && !(baseline && Number(baseline.length) === Number(existing.length))) return;
      // In the schedule this field can also hold an Ω/1000 ft override; that one is entered there.
      if (options.baseline && field === 'impedance' && !isEmptyValue(existing[field]) && typeof existing[field] !== 'object') return;
      existing[field] = cloneRecord({ value }).value;
      changedFields.push(field);
    });
    if (baseline && incoming.diagramKey) {
      CLEARABLE_CABLE_FIELDS.forEach(field => {
        if (isEmptyValue(baseline[field]) || !isEmptyValue(incoming[field]) || isEmptyValue(existing[field])) return;
        if (field === 'impedance' && typeof existing[field] !== 'object') return;
        existing[field] = '';
        changedFields.push(field);
      });
    }
    if (changedFields.length) {
      updates.push({
        identity: recordIdentity(existing, identityFields),
        index: matchIndex,
        fields: changedFields
      });
    } else {
      unchanged.push({ identity: recordIdentity(existing, identityFields), index: matchIndex });
    }
  });

  return {
    creates,
    updates,
    unchanged,
    result,
    counts: {
      creates: creates.length,
      updates: updates.length,
      unchanged: unchanged.length
    }
  };
}

/**
 * Synchronize the entity projections produced by One-Line with the canonical
 * project schedules. Existing rows that are not represented on the diagram
 * are preserved. Pass the `captureScheduleBaseline` of the last agreement so
 * that only fields changed on the diagram are written.
 */
export function synchronizeCanonicalSchedules(current = {}, incoming = {}, { baseline = null } = {}) {
  const collectionOptions = {
    equipment: { linkField: 'entityId', ownRows: true },
    panels: { linkField: 'entityId', ownRows: true },
    loads: { linkField: 'entityId', ownRows: true },
    cables: { linkField: 'circuitId' }
  };
  const collections = {};
  const details = {};
  ['equipment', 'panels', 'loads', 'cables'].forEach(collection => {
    const detail = synchronizeCanonicalRecords(
      current[collection] || [],
      incoming[collection] || [],
      {
        identityFields: COLLECTION_IDENTITY_FIELDS[collection] || DEFAULT_IDENTITY_FIELDS,
        ...collectionOptions[collection],
        ...(baseline ? { baseline: baseline[collection] || [] } : {})
      }
    );
    details[collection] = detail;
    collections[collection] = detail.result;
  });
  const totals = Object.values(details).reduce((summary, detail) => {
    summary.creates += detail.counts.creates;
    summary.updates += detail.counts.updates;
    summary.unchanged += detail.counts.unchanged;
    return summary;
  }, { creates: 0, updates: 0, unchanged: 0 });
  return { collections, details, totals };
}
