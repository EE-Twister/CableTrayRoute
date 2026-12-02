// @ts-check
// The wording and rows of the "Review Shared Project Data" dialog: summary
// cards, the per-schedule count table, the list of affected records and the
// conflict summary. They are read from a schedule reconcile preview
// (analysis/scheduleReconcile.mjs). scheduleReconcileView.mjs draws them;
// oneline.js builds the preview and applies it.

export const RECONCILE_COLLECTIONS = Object.freeze(['equipment', 'panels', 'loads', 'cables']);

/** Conflicts listed in the dialog before the rest are summarised as a count. */
export const RECONCILE_CONFLICT_LIMIT = 8;

/**
 * @typedef {Record<string, any>} ReconcilePreview
 */

/** @param {string} name */
export function collectionLabel(name) {
  return /** @type {Record<string, string>} */ ({
    equipment: 'Equipment',
    panels: 'Panels',
    loads: 'Loads',
    cables: 'Cables'
  })[name] || name;
}

/** @param {ReconcilePreview} preview */
export function reconcileHasChanges(preview) {
  return preview.totals.creates > 0 || preview.totals.updates > 0;
}

/**
 * @param {ReconcilePreview} preview
 * @returns {string}
 */
export function reconcileIntro(preview) {
  return reconcileHasChanges(preview)
    ? 'Legacy or unlinked records can still receive safe additions. Open the affected-record details for field-level context.'
    : `Shared project data is current. ${preview.totals.conflictRecords} identity or legacy-data difference(s) still need review.`;
}

/**
 * @param {ReconcilePreview} preview
 * @returns {string}
 */
export function reconcileAppliedMessage(preview) {
  return `Schedules updated: ${preview.totals.creates} new record(s), ${preview.totals.updates} safe update(s), ${preview.totals.conflictRecords} record(s) still need a decision`;
}

/**
 * @param {ReconcilePreview} preview
 * @returns {[string, number][]}
 */
export function reconcileSummaryCards(preview) {
  return [
    ['Safe updates', preview.totals.updates || 0],
    ['New records', preview.totals.creates || 0],
    ['Needs decision', preview.totals.conflictRecords || 0],
    ['Unchanged', preview.totals.unchanged || 0]
  ];
}

/**
 * One row per schedule: label, new, safe updates, decision fields, unchanged.
 *
 * @param {ReconcilePreview} preview
 * @returns {string[][]}
 */
export function reconcileCountRows(preview) {
  return RECONCILE_COLLECTIONS.map(collection => {
    const counts = preview[collection]?.counts || {};
    return [
      collectionLabel(collection),
      String(counts.creates || 0),
      String(counts.updates || 0),
      String(counts.conflicts || 0),
      String(counts.unchanged || 0)
    ];
  });
}

/**
 * Every record the reconcile would create, update or leave in conflict, as
 * table rows: schedule, action, record and fields.
 *
 * @param {ReconcilePreview} preview
 * @returns {string[][]}
 */
export function reconcileAffectedRows(preview) {
  /** @type {{ collection: string, action: string, identity?: string, fields: string[] }[]} */
  const rows = [];
  RECONCILE_COLLECTIONS.forEach(collection => {
    const collectionPreview = preview[collection] || {};
    (collectionPreview.creates || []).forEach(/** @param {any} item */ item => {
      const record = item.record || {};
      rows.push({
        collection,
        action: 'Create',
        identity: item.identity,
        fields: Object.keys(record).filter(key => record[key] !== null && record[key] !== undefined && String(record[key]).trim() !== '')
      });
    });
    (collectionPreview.updates || []).forEach(/** @param {any} item */ item => {
      rows.push({ collection, action: 'Update', identity: item.identity, fields: item.fields || [] });
    });
    (collectionPreview.conflicts || []).forEach(/** @param {any} item */ item => {
      rows.push({
        collection,
        action: 'Conflict',
        identity: item.identity,
        fields: (item.fields || []).map(/** @param {any} field */ field => `${field.field}: schedule "${field.currentValue}" preserved over one-line "${field.incomingValue}"`)
      });
    });
  });
  return rows.map(item => [
    collectionLabel(item.collection),
    item.action,
    item.identity || '(new record)',
    item.fields.length ? item.fields.join(', ') : 'No field changes'
  ]);
}

/**
 * The conflict summary: a heading and up to RECONCILE_CONFLICT_LIMIT
 * sentences, plus a note for the rest. Null when there are no conflicts.
 *
 * @param {ReconcilePreview} preview
 * @returns {{ heading: string, lines: string[] } | null}
 */
export function reconcileConflictSummary(preview) {
  const conflicts = RECONCILE_COLLECTIONS.flatMap(collection => {
    return (preview[collection]?.conflicts || []).flatMap(/** @param {any} item */ item => {
      return item.fields.map(/** @param {any} field */ field => ({ collection, identity: item.identity, ...field }));
    });
  });
  if (!conflicts.length) return null;
  const lines = conflicts.slice(0, RECONCILE_CONFLICT_LIMIT).map(conflict => {
    return `${collectionLabel(conflict.collection)} ${conflict.identity || '(new record)'}: ${conflict.field} is "${conflict.currentValue}" in the schedule and "${conflict.incomingValue}" in the one-line.`;
  });
  if (conflicts.length > RECONCILE_CONFLICT_LIMIT) {
    lines.push(`${conflicts.length - RECONCILE_CONFLICT_LIMIT} additional conflict(s) are hidden from this preview.`);
  }
  return {
    heading: `${preview.totals.conflictRecords} record(s) need a decision (${preview.totals.conflicts} field(s))`,
    lines
  };
}
