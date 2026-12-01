// The One-Line History tab on screen: the event log and the checkpoint list
// with Restore buttons, plus the "Create checkpoint" name prompt. What each
// row says comes from historyTimelineModel.mjs.

import { historyItemTime, newestFirst } from './historyTimelineModel.mjs';

const CHECKPOINT_HELPER_TEXT = 'Example: Before panel redesign';

/**
 * @param {Document} doc
 * @param {string} text
 */
function emptyItem(doc, text) {
  const li = doc.createElement('li');
  li.className = 'history-item';
  li.textContent = text;
  return li;
}

/**
 * @param {Document} doc
 * @param {string} titleText
 * @param {string} timeText
 */
function historyItem(doc, titleText, timeText) {
  const li = doc.createElement('li');
  li.className = 'history-item';
  const title = doc.createElement('p');
  title.className = 'history-item-title';
  title.textContent = titleText;
  const time = doc.createElement('p');
  time.className = 'history-item-time';
  time.textContent = timeText;
  li.append(title, time);
  return li;
}

/**
 * Fill the History tab: events newest first, then checkpoints newest first,
 * each checkpoint with a Restore button.
 *
 * @param {{ eventsList: HTMLElement | null, checkpointList: HTMLElement | null }} lists
 * @param {{ events: readonly object[], checkpoints: readonly object[] }} entries
 * @param {{ onRestore: (checkpointId: string) => void, formatTime?: (timestamp: unknown) => string }} handlers
 */
export function renderHistoryTimeline({ eventsList, checkpointList }, { events, checkpoints }, { onRestore, formatTime }) {
  if (!eventsList || !checkpointList) return;
  const doc = eventsList.ownerDocument;

  eventsList.innerHTML = '';
  if (!events.length) {
    eventsList.appendChild(emptyItem(doc, 'No events yet.'));
  } else {
    newestFirst(events, 'timestamp').forEach(event => {
      eventsList.appendChild(historyItem(doc, event.description, historyItemTime(event.timestamp, event.historyIndex, formatTime)));
    });
  }

  checkpointList.innerHTML = '';
  if (!checkpoints.length) {
    checkpointList.appendChild(emptyItem(doc, 'No checkpoints yet.'));
    return;
  }
  newestFirst(checkpoints, 'createdAt').forEach(point => {
    const li = historyItem(doc, point.name, historyItemTime(point.createdAt, point.historyIndex, formatTime));
    const restoreBtn = doc.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'btn';
    restoreBtn.textContent = 'Restore';
    restoreBtn.addEventListener('click', () => onRestore(point.id));
    li.appendChild(restoreBtn);
    checkpointList.appendChild(li);
  });
}

/**
 * Ask for a checkpoint name; resolves with the trimmed name, or '' when the
 * prompt is cancelled. An empty name keeps the prompt open with an error.
 *
 * @param {string} defaultValue
 * @param {{
 *   documentRef: Document,
 *   openModal: (options: object) => Promise<unknown>,
 *   ensureFieldAssistiveText: (input: HTMLElement, options?: object) => { setError: (message: string) => void } | null
 * }} deps
 * @returns {Promise<string>}
 */
export async function promptCheckpointName(defaultValue, { documentRef, openModal, ensureFieldAssistiveText }) {
  const result = await openModal({
    title: 'Create checkpoint',
    description: 'Save a named milestone for the current undo/redo state.',
    primaryText: 'Save checkpoint',
    secondaryText: 'Cancel',
    onSubmit: controller => {
      const input = controller.body.querySelector('input[name="checkpointName"]');
      const assistive = input ? ensureFieldAssistiveText(input, { helperText: CHECKPOINT_HELPER_TEXT }) : null;
      const value = input ? input.value.trim() : '';
      if (!value) {
        if (assistive) assistive.setError('Checkpoint name is required.');
        return false;
      }
      if (assistive) assistive.setError('');
      return value;
    },
    render: body => {
      const label = documentRef.createElement('label');
      label.className = 'modal-form-field';
      label.textContent = 'Checkpoint name';
      const input = documentRef.createElement('input');
      input.type = 'text';
      input.name = 'checkpointName';
      input.value = defaultValue;
      label.appendChild(input);
      body.appendChild(label);
      ensureFieldAssistiveText(input, { helperText: CHECKPOINT_HELPER_TEXT });
      return { initialFocus: input };
    }
  });
  return typeof result === 'string' ? result.trim() : '';
}
