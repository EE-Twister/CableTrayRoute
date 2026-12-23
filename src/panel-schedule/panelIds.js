/** By which names a panel goes, and which loads are on it. */

export function getPanelIdentifierCandidates(panel) {
  if (!panel) return [];
  return [panel.id, panel.ref, panel.panel_id, panel.tag]
    .map(value => (value == null ? null : String(value)))
    .filter(Boolean);
}

export function panelMatchesIdentifier(panel, identifier) {
  if (!panel || identifier == null) return false;
  const normalized = String(identifier).toLowerCase();
  if (!normalized) return false;
  return getPanelIdentifierCandidates(panel)
    .some(value => value.toLowerCase() === normalized);
}

// The project keeps a panel's id as 'lp-1', whatever was typed. A load can still hold 'LP-1' from before that.
const idToken = value => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Whether two panel ids name one panel. */
export const samePanelId = (first, second) => idToken(first) !== '' && idToken(first) === idToken(second);

/** Whether a load is on the circuits of this panel. */
export const isOnPanel = (load, panelId) => samePanelId(load?.panelId, panelId);

export function findPanelByIdentifier(panels, identifier) {
  if (!Array.isArray(panels) || !identifier) return null;
  return panels.find(panel => panelMatchesIdentifier(panel, identifier))
    || panels.find(panel => samePanelId(panel?.id, identifier)) || null;
}
