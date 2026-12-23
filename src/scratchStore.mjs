// @ts-check
/**
 * Moves the scratch workspace (src/scratchWorkspace.mjs) out of the way of a
 * project and back. dataStore.mjs makes one, since only it can take a snapshot
 * of the working copy or replace it.
 */
import { parseAppSettingObject, readAppSetting, readKeptScratch, writeAppSetting, writeKeptScratch, writeSavedProject } from '../projectStorage.js';
import { createImportableProjectSnapshot } from './projectSnapshot.js';
import { describeWork, filledSchedules } from './scratchWorkspace.mjs';
import { giveStudiesTo } from './studyIdentity.mjs';

/** Shared by the page's bundles: the work the user agreed to lose, by its fingerprint. */
const DISCARD_SYMBOL = Symbol.for('cabletrayroute.scratchToDiscard');
const shared = /** @type {any} */ (globalThis);

/** Fingerprints of the rows pages filled in by themselves, such as the first MCC lineup, by schedule. */
const OWN_WRITES_KEY = 'ctrScratchOwnWrites';

/** A snapshot whose study results belong to the project `name`. */
function snapshotForProject(snapshot, name) {
  const { scenarioData, settings } = snapshot;
  const projectIdentity = { projectId: name, projectName: settings?.projectMeta?.name || settings?.projectMeta?.projectName || name };
  return {
    ...(createImportableProjectSnapshot(snapshot) || snapshot),
    ...(settings?.studyProvenance ? { settings: { ...settings, studyProvenance: giveStudiesTo(settings.studyProvenance, { projectIdentity }) } } : {}),
    ...(scenarioData ? { scenarioData: Object.fromEntries(Object.entries(scenarioData).map(([scenario, data]) => [scenario, snapshotForProject(data, name)])) } : {})
  };
}

/**
 * @param {{
 *   isOpen: () => boolean,
 *   snapshot: () => Record<string, any>,
 *   fingerprint: (snapshot: Record<string, any>) => string,
 *   importSnapshot: (snapshot: Record<string, any>) => boolean
 * }} host `isOpen` says whether the working copy holds scratch work: it has no name.
 */
export function createScratchStore({ isOpen, snapshot, fingerprint, importSnapshot }) {
  const isOwnWrite = (collection, rows) => parseAppSettingObject(readAppSetting(OWN_WRITES_KEY))?.[collection] === fingerprint(rows);
  const keep = () => {
    const work = isOpen() ? snapshot() : null;
    return work && describeWork(work, isOwnWrite) ? work : null;
  };

  return {
    /** What was typed with no project open, or null when a project is open or nothing was typed. */
    describe() {
      return isOpen() ? describeWork(snapshot(), isOwnWrite) : null;
    },

    /**
     * Run a change a page makes for itself. Rows it adds to an empty schedule do not count as work.
     * @template T
     * @param {() => T} change
     * @returns {T}
     */
    withoutCounting(change) {
      if (!isOpen()) return change();
      const before = filledSchedules(snapshot());
      const result = change();
      Object.entries(filledSchedules(snapshot())).forEach(([collection, rows]) => {
        if (before[collection] && !isOwnWrite(collection, before[collection])) return;
        const own = parseAppSettingObject(readAppSetting(OWN_WRITES_KEY)) || {};
        writeAppSetting(OWN_WRITES_KEY, JSON.stringify({ ...own, [collection]: fingerprint(rows) }));
      });
      return result;
    },

    /**
     * Put the scratch work aside, before a project replaces the working copy.
     * @returns {(() => void)|null} Takes it back out, for when the project was
     *   not opened. null when the browser has no room: nothing may be replaced.
     */
    putAside() {
      const work = keep();
      if (!work) return () => {};
      if (shared[DISCARD_SYMBOL] === fingerprint(work)) {
        shared[DISCARD_SYMBOL] = null;
        return () => {};
      }
      const entries = readKeptScratch();
      if (!entries) return null;
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      if (!writeKeptScratch([...entries, { id, keptAt: new Date().toISOString(), snapshot: work }])) return null;
      return () => { this.remove(id); };
    },

    /** Agree to lose the scratch work, as it is now, when a project is opened next. Or take that back. */
    allowDiscard(agreed = true) {
      const work = agreed ? keep() : null;
      shared[DISCARD_SYMBOL] = work ? fingerprint(work) : null;
    },

    /** The work kept aside, oldest first. */
    list() {
      return (readKeptScratch() || []).map(({ id, keptAt, snapshot: kept }) => ({ id, keptAt, snapshot: kept, text: describeWork(kept)?.text || '' }));
    },

    /**
     * Store kept work as a saved project of its own, without opening it.
     * @param {string} id
     * @param {string} name A name no saved project has.
     * @returns {boolean}
     */
    saveAs(id, name) {
      const entry = (readKeptScratch() || []).find(kept => kept.id === id);
      if (!entry) return false;
      try {
        writeSavedProject(name, snapshotForProject(entry.snapshot, name), { replace: true });
      } catch (error) {
        console.error('Kept work could not be saved as a project', error);
        return false;
      }
      this.remove(id);
      return true;
    },

    /** @param {string} id @returns {boolean} */
    remove(id) {
      const entries = readKeptScratch();
      return entries !== null && writeKeptScratch(entries.filter(entry => entry.id !== id));
    },

    /**
     * Make kept work the scratch workspace again. Only into an empty, unnamed
     * working copy, and it leaves the list only once it is stored.
     * @param {string} [id] The newest when not given.
     * @returns {boolean} Whether some was brought back.
     */
    bringBack(id) {
      if (!isOpen() || keep()) return false;
      const entries = readKeptScratch() || [];
      const entry = id ? entries.find(kept => kept.id === id) : entries.at(-1);
      if (!entry || !importSnapshot(entry.snapshot)) return false;
      this.remove(entry.id);
      return true;
    }
  };
}
