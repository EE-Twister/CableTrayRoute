function defaultClone(value) {
  return JSON.parse(JSON.stringify(value));
}

// Each step is a full copy of the sheet, so a long session would otherwise
// hold every edit's diagram in memory. The oldest steps go first.
export const MAX_HISTORY_ENTRIES = 100;

export function createDiagramHistoryController({
  captureSnapshot,
  applySnapshot,
  onPush = () => {},
  onRestore = () => {},
  beforeChange = () => {},
  clone = defaultClone,
  maxEntries = MAX_HISTORY_ENTRIES
}) {
  if (typeof captureSnapshot !== 'function') throw new TypeError('captureSnapshot must be provided');
  if (typeof applySnapshot !== 'function') throw new TypeError('applySnapshot must be provided');

  let snapshots = [];
  let index = -1;
  const capture = () => clone(captureSnapshot());
  const limit = Math.max(1, Math.floor(maxEntries) || MAX_HISTORY_ENTRIES);
  const restoreAt = (nextIndex, action, reason, metadata = {}) => {
    beforeChange(action);
    if (nextIndex < 0 || nextIndex >= snapshots.length) return false;
    index = nextIndex;
    applySnapshot(clone(snapshots[index]));
    onRestore({ action, reason, index, metadata });
    return true;
  };

  return {
    get index() {
      return index;
    },
    get length() {
      return snapshots.length;
    },
    get canUndo() {
      return index > 0;
    },
    get canRedo() {
      return index >= 0 && index < snapshots.length - 1;
    },
    reset(snapshot = captureSnapshot()) {
      beforeChange('reset');
      snapshots = [clone(snapshot)];
      index = 0;
      return index;
    },
    push(reason = 'Diagram updated') {
      beforeChange('push');
      snapshots = snapshots.slice(0, index + 1);
      snapshots.push(capture());
      // Steps dropped from the front shift every index down by `dropped`.
      const dropped = Math.max(0, snapshots.length - limit);
      if (dropped) snapshots.splice(0, dropped);
      index = snapshots.length - 1;
      onPush({ reason, index, length: snapshots.length, dropped });
      return index;
    },
    undo(reason = 'Undo applied') {
      return restoreAt(index - 1, 'undo', reason);
    },
    redo(reason = 'Redo applied') {
      return restoreAt(index + 1, 'redo', reason);
    },
    restore(nextIndex, { action = 'restore', reason = 'History state restored', metadata = {} } = {}) {
      return restoreAt(nextIndex, action, reason, metadata);
    },
    replaceCurrent(snapshot = captureSnapshot()) {
      if (index < 0 || index >= snapshots.length) return false;
      snapshots[index] = clone(snapshot);
      return true;
    }
  };
}
