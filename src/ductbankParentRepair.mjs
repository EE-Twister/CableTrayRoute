// @ts-check
/**
 * Ductbank parent rows that lost their tag (an old import, or a row edited
 * empty) are given one back from their own ids, their conduits' ductbank tag
 * or a `DB01-` conduit id. The Underground Ductbank sample also restores its
 * documented from/to endpoints and concrete encasement.
 */

const SAMPLE_WORKFLOW_ID = 'ductbank-network';
const SAMPLE_DEFAULTS = Object.freeze({
  'DUCTBANK-DB-01': { from: 'SUBSTATION-SW1', to: 'PAD-XFMR-T2 / PAD-XFMR-T3' },
  'DUCTBANK-DB-02': { from: 'SUBSTATION-SW2', to: 'BLDG-XFMR-T1' }
});

/**
 * @param {any} db
 * @param {number} index
 * @param {boolean} isDuctbankSample
 * @returns {string}
 */
export function inferDuctbankParentTag(db, index, isDuctbankSample) {
  const candidates = [
    db?.tag,
    db?.ductbank_id,
    typeof db?.id === 'string' ? db.id : '',
    ...(Array.isArray(db?.conduits) ? db.conduits.map(conduit => conduit?.ductbankTag) : [])
  ];
  const explicit = candidates.find(value => String(value || '').trim());
  if (explicit) return String(explicit).trim();

  const conduitId = (db?.conduits || [])
    .map(conduit => String(conduit?.conduit_id || ''))
    .find(Boolean) || '';
  const match = conduitId.match(/^DB(\d+)-/i);
  if (match) return `DUCTBANK-DB-${match[1].padStart(2, '0')}`;
  return isDuctbankSample ? `DUCTBANK-DB-${String(index + 1).padStart(2, '0')}` : '';
}

/**
 * Repair ductbank parent rows in place.
 * @param {any[]} rows
 * @param {{ ductbankSample?: boolean }} [options]
 * @returns {{ changed: boolean, tagsChanged: boolean }} `tagsChanged` is true
 *   when a parent tag, or a conduit's wrong ductbank tag, was rewritten, which
 *   other pages need to find the ductbank. Filling a conduit's missing tag is
 *   display-only.
 */
export function repairDuctbankParentRows(rows, { ductbankSample = false } = {}) {
  let changed = false;
  let tagsChanged = false;
  (Array.isArray(rows) ? rows : []).forEach((db, index) => {
    if (!db || typeof db !== 'object') return;
    const tag = inferDuctbankParentTag(db, index, ductbankSample);
    if (tag && db.tag !== tag) {
      db.tag = tag;
      changed = true;
      tagsChanged = true;
    }
    if (tag && !String(db.ductbank_id || '').trim()) {
      db.ductbank_id = tag;
      changed = true;
    }
    if (tag && (db.id === undefined || db.id === null || db.id === '')) {
      db.id = tag;
      changed = true;
    }
    const defaults = ductbankSample ? SAMPLE_DEFAULTS[/** @type {keyof typeof SAMPLE_DEFAULTS} */ (tag)] : null;
    if (defaults && !String(db.from || '').trim()) {
      db.from = defaults.from;
      changed = true;
    }
    if (defaults && !String(db.to || '').trim()) {
      db.to = defaults.to;
      changed = true;
    }
    if (defaults && db.concrete_encasement !== true) {
      db.concrete_encasement = true;
      changed = true;
    }
    (db.conduits || []).forEach(/** @param {any} conduit */ conduit => {
      if (tag && conduit && conduit.ductbankTag !== tag) {
        // A nested conduit with no ductbank tag belongs to its parent row
        // already; only a wrong tag needs storing.
        if (String(conduit.ductbankTag || '').trim()) tagsChanged = true;
        conduit.ductbankTag = tag;
        changed = true;
      }
    });
  });
  return { changed, tagsChanged };
}

/**
 * Read the project's ductbanks with their parent rows repaired. When a tag was
 * restored, the repaired rows are written back: the working copy is kept as
 * the user moves between pages, so a tag shown only in the Raceway Schedule
 * would leave Ductbank Route and the other pages unable to find the ductbank.
 * Filling an id or ductbank_id from a tag that is already there is shown
 * only, so opening the page does not rewrite rows that other pages read fine.
 * @param {{ getDuctbanks: () => any[], setDuctbanks: (rows: any[]) => unknown, getItem: (key: string, fallback?: any) => any }} store
 * @returns {any[]} A copy of the repaired rows.
 */
export function readRepairedDuctbanks(store) {
  const stored = store.getDuctbanks();
  /** @type {any[]} */
  const rows = Array.isArray(stored) ? JSON.parse(JSON.stringify(stored)) : [];
  const ductbankSample = store.getItem('activeSampleWorkflow', null)?.id === SAMPLE_WORKFLOW_ID;
  const { tagsChanged } = repairDuctbankParentRows(rows, { ductbankSample });
  if (tagsChanged) store.setDuctbanks(JSON.parse(JSON.stringify(rows)));
  return rows;
}
