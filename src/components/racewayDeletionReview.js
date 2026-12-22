import { askBeforeLosingRows } from '../replaceWorkPrompt.js';
import { confirmProjectEntityDeletion } from './projectDeletionReview.js';

/**
 * Ask before deleting raceways that cables still use, and before a Delete All.
 * Returns true at once for a single raceway that no cable uses.
 *
 * @param {Array<{ kind: string, id: string, parent?: string }>} names
 * @param {(collection: string, records: object[]) => object} getImpact
 * @param {{ all?: boolean }} [options] `all` when the whole list goes
 * @returns {boolean | Promise<boolean>}
 */
export function reviewRacewayDeletion(names, getImpact, { all = false } = {}) {
  if (!getImpact('raceways', names).counts.total) {
    if (!all) return true;
    return askBeforeLosingRows({
      rows: ['ductbank', 'tray', 'conduit'].map(kind => [names.filter(name => name.kind === kind).length, kind]),
      action: 'Delete',
      detail: 'They are removed from this project on every page. This cannot be undone. No cable uses them.'
    }).then(answer => answer === 'go');
  }
  return confirmProjectEntityDeletion({ collection: 'raceways', records: names, getImpact });
}
