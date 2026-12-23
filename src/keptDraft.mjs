/**
 * What is typed on a page that writes to no schedule, such as Tray Fill, kept in this browser while no project is open.
 * The page is then as it was when somebody comes back, and leaving it needs no warning.
 */
import { getItem, hasNamedProjectContext, setItem } from '../dataStore.mjs';
import { getProjectStorageDiagnostics, isWorkingCopyOutOfDate } from '../projectStorage.js';

/** Whether what was written to the working copy is still there after this page is left. */
export const isBrowserKeeping = () => getProjectStorageDiagnostics().persistentStorageAvailable && !isWorkingCopyOutOfDate();

/** @param {string} key @param {() => any} read what is on the page now */
export function createKeptDraft(key, read) {
  return {
    /** @returns {any} what was typed the last time, or null */
    restore: () => (hasNamedProjectContext() ? null : getItem(key, null)),
    /** @returns {boolean} whether it is kept. A project isn't filled with drafts, so there the page asks before it is left. */
    keep() {
      if (hasNamedProjectContext()) return false;
      setItem(key, read());
      return isBrowserKeeping();
    },
  };
}
