import { getConduits, getDuctbanks, getTrays } from '../dataStore.mjs';

/**
 * The raceways of the open project. A conduit in a ductbank is stored in its ductbank and in the
 * list of conduits, and counts once.
 * @returns {import('./replaceWorkPrompt.js').RowCount[]}
 */
export function projectRacewayCounts() {
  const ductbanks = getDuctbanks();
  const parent = conduit => String(conduit.ductbankTag || conduit.ductbank_tag || '').trim();
  const conduits = ductbanks.reduce((sum, ductbank) => sum + (ductbank.conduits?.length || 0), 0)
    + getConduits().filter(conduit => !parent(conduit)).length;
  return [[getTrays().length, 'tray'], [conduits, 'conduit'], [ductbanks.length, 'ductbank']];
}
