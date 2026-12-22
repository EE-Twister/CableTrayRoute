import { listEveryConduit } from '../analysis/projectConduits.mjs';
import { getConduits, getDuctbanks, getTrays } from '../dataStore.mjs';

/**
 * The raceways of the open project. A conduit that an earlier version stored in its ductbank and in the
 * list of conduits counts once.
 * @returns {import('./replaceWorkPrompt.js').RowCount[]}
 */
export function projectRacewayCounts() {
  const ductbanks = getDuctbanks();
  const conduits = listEveryConduit({ conduits: getConduits(), ductbanks }).length;
  return [[getTrays().length, 'tray'], [conduits, 'conduit'], [ductbanks.length, 'ductbank']];
}
