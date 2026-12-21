import { resolveSelectionAfterRemote, sheetsFromRemote } from './remoteSheets.mjs';

// Drop any drag, resize or wire in progress: each holds component objects a
// remote patch has just replaced, so finishing it would change nothing.
function cancelPointerInteractions(state, documentRef) {
  state.dragOffset = null;
  state.dragConnections = null;
  state.dragging = false;
  state.dragSnapGuides = null;
  state.draggingLabel = null;
  state.draggingConnection = null;
  state.resizingBus = null;
  state.resizingAnnotation = null;
  if (state.tempConnection && typeof state.tempConnection.remove === 'function') state.tempConnection.remove();
  state.tempConnection = null;
  state.connectSource = null;
  state.hoverPort = null;
  state.contextTarget = null;
  const menu = documentRef?.getElementById?.('context-menu');
  if (menu) menu.style.display = 'none';
}

/**
 * Take a collaborator's saved diagram into the editor (ctr:remote-applied).
 *
 * - Stays on the sheet shown here: the stored activeSheet is the collaborator's.
 * - Re-selects components and the selected wire by id in the rebuilt sheet.
 * - Closes the property dialog without applying it (it edits replaced
 *   objects) and reopens it on the same component when that still exists.
 * - Cancels any drag in progress.
 * - Starts a fresh undo history: a collaborator's save is not a local step, and
 *   undoing past it would restore and save the diagram from before it.
 *
 * @param {Record<string, any>} state live editor state (the event state adapter)
 * @param {{
 *   stored: any,
 *   normalizeComponent: (component: any) => any,
 *   history: { reset: () => unknown },
 *   closePropertyEditor?: () => string | null,
 *   reopenPropertyEditor?: (id: string) => boolean,
 *   recordHistoryEvent?: (type: string, description: string) => void,
 *   showToast?: (message: string) => void,
 *   documentRef?: any
 * }} deps
 */
export function applyRemoteDiagramEdit(state, {
  stored,
  normalizeComponent,
  history,
  closePropertyEditor = () => null,
  reopenPropertyEditor = () => false,
  recordHistoryEvent = () => {},
  showToast = () => {},
  documentRef = null
}) {
  const keep = { index: state.activeSheet, name: state.sheets?.[state.activeSheet]?.name };
  const localSelection = { selection: state.selection, selected: state.selected, selectedConnection: state.selectedConnection };
  const dialogComponentId = closePropertyEditor();
  cancelPointerInteractions(state, documentRef);
  const next = sheetsFromRemote(stored, normalizeComponent, { keep });
  state.sheets = next.sheets;
  state.activeSheet = next.activeSheet;
  const sheet = next.sheets[next.activeSheet];
  state.components = sheet.components;
  state.connections = sheet.connections;
  state.layers = Array.isArray(sheet.layers) ? sheet.layers : [];
  state.activeLayerId = null;
  state.activeZoneId = null;
  const resolved = resolveSelectionAfterRemote(localSelection, state.components);
  state.selection = resolved.selection;
  state.selected = resolved.selected;
  state.selectedConnection = resolved.selectedConnection;
  history.reset();
  state.checkpoints = [];
  state.historyEvents = [];
  recordHistoryEvent('remote', 'Applied a collaborator\'s changes');
  return {
    localSheetFound: next.localSheetFound,
    // Call after the editor has redrawn.
    finish() {
      if (!next.localSheetFound) showToast('A collaborator removed the sheet you were on.');
      if (!dialogComponentId) return;
      if (reopenPropertyEditor(dialogComponentId)) showToast('A collaborator changed the diagram. The properties dialog was reloaded.');
      else showToast('A collaborator removed the component you were editing.');
    }
  };
}
