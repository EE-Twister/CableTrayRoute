// The editor's selection, its property dialog and every drawn component's event handlers hold
// references to the active sheet's component objects. buildPersistedSheets returns copies; if a save
// swaps those copies in, the next edit goes to an orphaned object and is lost. This keeps the live
// objects in the persisted active sheet instead (persistOneLine copies again before storing).

/**
 * @param {{ components: any[] } | undefined} persistedSheet the active sheet from buildPersistedSheets
 * @param {any[] | null} liveComponents the editor's components, in the order buildPersistedSheets copied them
 * @returns {any[]} the sheet's components after the swap ([] when there is no sheet)
 */
export function reuseLiveComponents(persistedSheet, liveComponents) {
  if (!persistedSheet) return [];
  if (!Array.isArray(liveComponents)) return persistedSheet.components || [];
  persistedSheet.components = persistedSheet.components.map((copy, index) => {
    const live = liveComponents[index];
    if (!live || live.id !== copy.id) return copy;
    live.rotation = copy.rotation;
    live.flipped = copy.flipped;
    return live;
  });
  return persistedSheet.components;
}
