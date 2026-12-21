/**
 * Read the sheets a collaborator's patch left in the stored diagram, in the
 * shape the editor holds them. Each sheet keeps everything it was stored with
 * (layers, protection zones, background image), not only its components and
 * wires, or the next local save would write those away.
 *
 * The stored `activeSheet` is whichever sheet the collaborator was on when they
 * saved. Pass `keep` (the sheet this editor is showing) so a remote save does
 * not move the local user to another sheet: the sheet is kept when the same
 * index still has the same name, found by name when sheets were added or
 * removed before it, and only when it is gone does the editor fall back to the
 * nearest remaining index (`localSheetFound` is then false).
 *
 * @param {{ sheets?: any[], activeSheet?: number }} stored
 * @param {(component: any) => any} normalizeComponent
 * @param {{ keep?: { index: number, name?: string } | null }} [options]
 * @returns {{ sheets: any[], activeSheet: number, localSheetFound: boolean }}
 */
export function sheetsFromRemote(stored, normalizeComponent, { keep = null } = {}) {
  const remote = Array.isArray(stored?.sheets) ? stored.sheets : [];
  const sheets = remote.map((sheet, index) => ({
    ...sheet,
    name: sheet.name || `Sheet ${index + 1}`,
    components: (Array.isArray(sheet.components) ? sheet.components : []).map(normalizeComponent),
    connections: Array.isArray(sheet.connections) ? sheet.connections : []
  }));
  if (!sheets.length) sheets.push({ name: 'Sheet 1', components: [], connections: [] });
  const clamp = value => Math.min(Math.max(value, 0), sheets.length - 1);
  if (keep && Number.isInteger(keep.index)) {
    const named = keep.name !== undefined && keep.name !== null;
    if (sheets[keep.index] && (!named || sheets[keep.index].name === keep.name)) {
      return { sheets, activeSheet: keep.index, localSheetFound: true };
    }
    const byName = named ? sheets.findIndex(sheet => sheet.name === keep.name) : -1;
    if (byName >= 0) return { sheets, activeSheet: byName, localSheetFound: true };
    return { sheets, activeSheet: clamp(keep.index), localSheetFound: false };
  }
  const wanted = Number.isInteger(stored?.activeSheet) ? stored.activeSheet : 0;
  return { sheets, activeSheet: clamp(wanted), localSheetFound: true };
}

const sameWire = (a, b) => !!a && !!b && a.target === b.target
  && (a.sourcePort ?? null) === (b.sourcePort ?? null)
  && (a.targetPort ?? null) === (b.targetPort ?? null);

/**
 * Point a selected wire at the rebuilt component after a remote patch. The old
 * `{ component, index }` holds a component object that is no longer in the
 * diagram, so deleting through it would change nothing. The wire is matched by
 * target and ports, since the collaborator may have added or removed wires
 * before it. A wire edited in place (same count, new target or ports) keeps its
 * index. It is dropped when the component or the wire is gone.
 *
 * @param {{ component: any, index: number } | null | undefined} selectedConnection
 * @param {any[]} components
 * @returns {{ component: any, index: number } | null}
 */
export function resolveSelectedConnection(selectedConnection, components) {
  if (!selectedConnection?.component) return null;
  const source = (components || []).find(comp => comp?.id === selectedConnection.component.id);
  if (!source || !Array.isArray(source.connections)) return null;
  const { index } = selectedConnection;
  const previous = Array.isArray(selectedConnection.component.connections)
    ? selectedConnection.component.connections[index]
    : null;
  if (!previous) return null;
  if (sameWire(source.connections[index], previous)) return { component: source, index };
  const moved = source.connections.findIndex(conn => sameWire(conn, previous));
  if (moved >= 0) return { component: source, index: moved };
  // The collaborator edited this wire in place (e.g. retargeted it): no wire was
  // added or removed, and the wire now at this index is not one of the old ones.
  const oldConnections = selectedConnection.component.connections;
  const current = source.connections[index];
  if (current && source.connections.length === oldConnections.length
    && !oldConnections.some(conn => sameWire(conn, current))) {
    return { component: source, index };
  }
  return null;
}

/**
 * The editor's selection rebuilt by id against the components a remote patch
 * left. Anything the collaborator removed drops out.
 *
 * @param {{ selection?: any[], selected?: any, selectedConnection?: { component: any, index: number } | null }} local
 * @param {any[]} components
 * @returns {{ selection: any[], selected: any, selectedConnection: { component: any, index: number } | null }}
 */
export function resolveSelectionAfterRemote({ selection = [], selected = null, selectedConnection = null }, components) {
  const byId = id => (components || []).find(comp => comp?.id === id) || null;
  return {
    selection: (selection || []).map(item => byId(item?.id)).filter(Boolean),
    selected: selected ? byId(selected.id) : null,
    selectedConnection: resolveSelectedConnection(selectedConnection, components)
  };
}
