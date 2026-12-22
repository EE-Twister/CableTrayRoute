/**
 * Collaboration conflict notifications.
 *
 * CollabClient raises a 'conflict' event of kind 'gap' when a remote patch
 * arrives out of sequence (patches were missed); this module shows a brief,
 * dismissible toast so the user knows their view may differ.
 *
 * Kind 'concurrent' means another user's save was shared while this user's
 * own save was still unacknowledged. The server refuses the stale save and
 * the client applies neither copy, so the toast stays up and asks the user
 * to keep their version (share it over the other user's) or use theirs.
 *
 * Usage:
 *   import { initConflictNotifications } from './collaborationConflict.js';
 *   initConflictNotifications(collabClient);
 */

const TOAST_DURATION_MS = 6000;
let toastEl = null;
let toastTimer = null;
let toastActions = null;

/**
 * Attach conflict-notification handling to a CollabClient.
 *
 * @param {import('./collaboration.js').CollabClient} client
 */
export function initConflictNotifications(client) {
  if (!client) return;
  client.onConflict(({ username, gap, kind, canUseTheirs, offline }) => {
    const who = username || 'Another user';
    if (kind === 'concurrent') {
      const choice = canUseTheirs
        ? 'Keep mine replaces their version for everyone; Use theirs replaces yours.'
        : 'Keep mine shares your version in place of theirs.';
      showConflictToast(`${who} saved this project at the same time as you. Neither version has replaced the other yet. ${choice}`, {
        actions: {
          mine: () => client.resolveConflict?.('mine'),
          theirs: canUseTheirs ? () => client.resolveConflict?.('theirs') : null,
        }
      });
      return;
    }
    if (offline) {
      showConflictToast('This project was saved elsewhere while you were disconnected. Open the project again to see that version. Your next save will ask before it replaces it.');
      return;
    }
    const plural = gap > 1 ? `${gap} changes` : 'a change';
    showConflictToast(`${who} saved ${plural} that may overlap with yours. Please review before saving.`);
  });
  client.addEventListener?.('conflictResolved', () => dismissToast());
  client.onNotShared?.(({ bytes, limit }) => {
    const megabytes = value => `${(value / (1024 * 1024)).toFixed(1)} MB`;
    showConflictToast(`This project was saved, but at ${megabytes(bytes)} it is too large to share live (the server's limit is ${megabytes(limit)}). Other users see it when they open the project again.`);
  });
}

/**
 * Show a conflict toast at the top of the page. With `actions` the toast
 * offers Keep mine / Use theirs and stays until one is chosen.
 * @param {string} message
 * @param {{ actions?: { mine: () => void, theirs: (() => void) | null } }} [options]
 */
function showConflictToast(message, { actions = null } = {}) {
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }

  if (!toastEl) {
    toastEl = createToastElement();
    document.body.appendChild(toastEl);
  }

  const msgEl = toastEl.querySelector('.collab-conflict-msg');
  if (msgEl) msgEl.textContent = message;
  toastActions = actions;
  const mineBtn = toastEl.querySelector('.collab-conflict-keep-mine');
  const theirsBtn = toastEl.querySelector('.collab-conflict-use-theirs');
  if (mineBtn) setHidden(mineBtn, !actions);
  if (theirsBtn) setHidden(theirsBtn, !actions?.theirs);
  toastEl.removeAttribute('hidden');
  toastEl.setAttribute('aria-live', 'assertive');

  if (!actions) toastTimer = setTimeout(() => dismissToast(), TOAST_DURATION_MS);
}

function setHidden(el, hidden) {
  if (hidden) el.setAttribute('hidden', '');
  else el.removeAttribute('hidden');
}

function runAction(name) {
  const action = toastActions?.[name];
  if (typeof action !== 'function') return;
  dismissToast();
  action();
}

function dismissToast() {
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
  }
  if (toastEl) toastEl.setAttribute('hidden', '');
  toastTimer = null;
  toastActions = null;
}

function createToastElement() {
  const el = document.createElement('div');
  el.className = 'collab-conflict-toast';
  el.setAttribute('role', 'alert');
  el.setAttribute('aria-live', 'assertive');
  el.setAttribute('aria-atomic', 'true');
  el.setAttribute('hidden', '');

  const msg = document.createElement('span');
  msg.className = 'collab-conflict-msg';
  el.appendChild(msg);

  const mine = document.createElement('button');
  mine.type = 'button';
  mine.className = 'collab-conflict-keep-mine';
  mine.textContent = 'Keep mine';
  mine.setAttribute('hidden', '');
  mine.addEventListener('click', () => runAction('mine'));
  el.appendChild(mine);

  const theirs = document.createElement('button');
  theirs.type = 'button';
  theirs.className = 'collab-conflict-use-theirs';
  theirs.textContent = 'Use theirs';
  theirs.setAttribute('hidden', '');
  theirs.addEventListener('click', () => runAction('theirs'));
  el.appendChild(theirs);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'collab-conflict-dismiss';
  btn.setAttribute('aria-label', 'Dismiss conflict notification');
  btn.textContent = '\u00d7';
  btn.addEventListener('click', dismissToast);
  el.appendChild(btn);

  // Inline critical styles so the toast works without a stylesheet dependency
  Object.assign(el.style, {
    position: 'fixed',
    top: '1rem',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '9999',
    background: '#7c3200',
    color: '#fff',
    padding: '0.75rem 1.25rem',
    borderRadius: '0.375rem',
    boxShadow: '0 2px 8px rgba(0,0,0,.35)',
    display: 'flex',
    gap: '1rem',
    alignItems: 'center',
    maxWidth: '90vw',
    fontSize: '0.9rem',
  });

  return el;
}
