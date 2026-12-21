// @ts-check
// The One-Line History tab as data: the capped event log, named checkpoints
// that point at an undo/redo step, which checkpoints are still reachable, and
// the labels the History tab prints. Nothing here touches the DOM;
// historyTimelineView.mjs draws the lists and asks for checkpoint names.

/**
 * @typedef {{ id: string, type: string, description: string, timestamp: number, historyIndex: number, [key: string]: unknown }} HistoryEvent
 * @typedef {{ id: string, name: string, historyIndex: number, createdAt: number }} Checkpoint
 * @typedef {{ now?: () => number, random?: () => number }} Clock
 */

/** The History tab keeps the most recent 200 events. */
export const MAX_HISTORY_EVENTS = 200;

/**
 * @param {string} prefix
 * @param {Clock} [clock]
 */
function createEntryId(prefix, { now = Date.now, random = Math.random } = {}) {
  return `${prefix}-${now()}-${random().toString(36).slice(2, 8)}`;
}

/**
 * A history log entry for the given undo/redo step. Extra fields (such as
 * `checkpointId`) are copied onto the entry.
 *
 * @param {{ type: string, description: string, historyIndex: number, extra?: Record<string, unknown> }} input
 * @param {Clock} [clock]
 * @returns {HistoryEvent}
 */
export function createHistoryEvent({ type, description, historyIndex, extra = {} }, clock = {}) {
  const now = clock.now || Date.now;
  return {
    id: createEntryId('evt', clock),
    type,
    description,
    timestamp: now(),
    historyIndex,
    ...extra
  };
}

/**
 * The log with one more event, keeping only the newest `max` entries.
 *
 * @param {readonly HistoryEvent[]} events
 * @param {HistoryEvent} event
 * @param {number} [max]
 * @returns {HistoryEvent[]}
 */
export function appendHistoryEvent(events, event, max = MAX_HISTORY_EVENTS) {
  const next = [...events, event];
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * Whether an undo/redo step still exists.
 *
 * @param {unknown} index
 * @param {number} historyLength
 */
export function isHistoryIndexAvailable(index, historyLength) {
  return Number.isInteger(index) && /** @type {number} */ (index) >= 0 && /** @type {number} */ (index) < historyLength;
}

/**
 * The checkpoints whose undo/redo step still exists.
 *
 * @param {readonly (Checkpoint | null | undefined)[]} checkpoints
 * @param {number} historyLength
 * @returns {Checkpoint[]}
 */
export function pruneCheckpoints(checkpoints, historyLength) {
  return /** @type {Checkpoint[]} */ (checkpoints.filter(point => point && isHistoryIndexAvailable(point.historyIndex, historyLength)));
}

/**
 * The checkpoints after the oldest `dropped` undo/redo steps were discarded:
 * each points `dropped` steps lower, and those whose step is gone are removed.
 *
 * @param {readonly (Checkpoint | null | undefined)[]} checkpoints
 * @param {number} dropped
 * @returns {Checkpoint[]}
 */
export function shiftCheckpoints(checkpoints, dropped) {
  const shift = Number.isInteger(dropped) && dropped > 0 ? dropped : 0;
  return /** @type {Checkpoint[]} */ (checkpoints)
    .filter(point => point && Number.isInteger(point.historyIndex) && point.historyIndex >= shift)
    .map(point => (shift ? { ...point, historyIndex: point.historyIndex - shift } : point));
}

/**
 * @param {{ name: string, historyIndex: number }} input
 * @param {Clock} [clock]
 * @returns {Checkpoint}
 */
export function createCheckpoint({ name, historyIndex }, clock = {}) {
  const now = clock.now || Date.now;
  return {
    id: createEntryId('cp', clock),
    name,
    historyIndex,
    createdAt: now()
  };
}

/** @param {number} counter */
export function defaultCheckpointName(counter) {
  return `Checkpoint ${counter}`;
}

/**
 * A copy sorted newest first by the given time field.
 *
 * @template {Record<string, any>} T
 * @param {readonly T[]} items
 * @param {keyof T & string} timeField
 * @returns {T[]}
 */
export function newestFirst(items, timeField) {
  return [...items].sort((a, b) => b[timeField] - a[timeField]);
}

/**
 * The clock time an entry was recorded (hours, minutes, seconds); now when
 * the timestamp is missing.
 *
 * @param {unknown} timestamp
 */
export function formatHistoryTimestamp(timestamp) {
  const date = new Date(Number(timestamp) || Date.now());
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/**
 * The time-and-step line under each History entry; steps count from 1.
 *
 * @param {unknown} timestamp
 * @param {number} historyIndex
 * @param {(timestamp: unknown) => string} [formatTime]
 */
export function historyItemTime(timestamp, historyIndex, formatTime = formatHistoryTimestamp) {
  return `${formatTime(timestamp)} • step ${historyIndex + 1}`;
}

/** @param {string} name */
export function checkpointCreatedEvent(name) {
  return `Checkpoint "${name}" created`;
}

/** @param {string} name */
export function checkpointRestoreDescription(name) {
  return `Restore to "${name}"? Unsaved edits after this point will be discarded.`;
}

/** @param {string} name */
export function checkpointRestoredReason(name) {
  return `Restored checkpoint "${name}"`;
}
