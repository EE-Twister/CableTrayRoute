import { confirmProjectEntityDeletion } from './projectDeletionReview.js';

/**
 * Ask before deleting raceways that cables still use. Returns true at once when
 * none does, so an unused tray is deleted without a question.
 *
 * @param {Array<{ kind: string, id: string, parent?: string }>} names
 * @param {(collection: string, records: object[]) => object} getImpact
 * @returns {boolean | Promise<boolean>}
 */
export function reviewRacewayDeletion(names, getImpact) {
  if (!getImpact('raceways', names).counts.total) return true;
  return confirmProjectEntityDeletion({ collection: 'raceways', records: names, getImpact });
}
