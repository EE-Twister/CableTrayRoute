/**
 * Real-time collaboration client.
 *
 * Connects to the CableTrayRoute WebSocket collaboration server and:
 *   1. Broadcasts local project patches to other connected clients
 *   2. Receives remote patches and applies them locally
 *   3. Tracks presence (which users are viewing/editing the same project)
 *
 * Usage:
 *   import { CollabClient } from './collaboration.js';
 *
 *   const collab = new CollabClient({ projectId, username });
 *   collab.onPresence(users => updatePresenceUI(users));
 *   collab.onRemotePatch(({ username, patch }) => applyPatch(patch));
 *   collab.connect();
 *   collab.sendPatch(mergePatch);  // call after each local save
 *   collab.disconnect();
 */

import { getAuthContextState } from '../projectStorage.js';

const WS_URL = (() => {
  if (typeof window === 'undefined') return null;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws/collab`;
})();

/**
 * Request a short-lived single-use ticket from the server. Cookies cannot be
 * sent through the WebSocket subprotocol header, so we trade the cookie-backed
 * session for a ticket that the server validates on upgrade.
 *
 * @returns {Promise<string[]>} subprotocols including the ticket, or just
 *   ['ctr-collab'] if no auth context is available.
 */
async function buildWsProtocols() {
  const protocols = ['ctr-collab'];
  const auth = getAuthContextState();
  if (!auth?.csrfToken) return protocols;
  try {
    const res = await fetch('/ws/ticket', {
      method: 'POST',
      headers: { 'X-CSRF-Token': auth.csrfToken },
    });
    if (!res.ok) return protocols;
    const { ticket } = await res.json();
    if (ticket && /^[0-9a-fA-F]+$/.test(ticket)) protocols.push(`ticket.${ticket}`);
  } catch {
    // network failure — fall back to unauthenticated protocol; server will reject
  }
  return protocols;
}

const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 30000];
const PING_INTERVAL_MS = 25000;

function detailEvent(type, detail) {
  if (typeof CustomEvent === 'function') {
    return new CustomEvent(type, { detail });
  }
  const event = new Event(type);
  Object.defineProperty(event, 'detail', { value: detail, enumerable: true });
  return event;
}

export class CollabClient extends EventTarget {
  /** @type {WebSocket|null} */
  #ws = null;
  #projectId;
  #username;
  #reconnectAttempt = 0;
  #intentionalClose = false;
  #pingTimer = null;
  /** Between connect() and disconnect(), also while the connection is lost. */
  #active = false;
  /** The server has answered this connection's join with the room's sequence. */
  #synced = false;
  /** Whether this client has been in the room before. */
  #joined = false;
  /** Which run of the room #lastSeq counts in; null before the first join. */
  #epoch = null;
  /** Sequence number of the last patch sent to, or received from, the server. */
  #lastSeq = 0;
  /** Others shared saves that this client never received. */
  #behind = false;
  /** Largest message the server takes, once it has said so. */
  #maxMessageBytes = Infinity;
  /** Local patch sent and not yet acknowledged (or refused) by the server. */
  #pending = null;
  /** Name of the pending patch, to recognize it after a lost ack. */
  #pendingId = null;
  /** The baseSeq the pending patch was sent with. */
  #pendingBaseSeq = 0;
  /** Newest local patch saved while another was pending; sent after the ack. */
  #queued = null;
  /**
   * Unresolved concurrent edit: `local` is this user's newest unshared patch,
   * `remote` the newest patch another user shared first (null when only the
   * server's refusal reported it). Neither is applied until resolveConflict().
   * @type {{ local: object, remote: { username: string, patch: object, seq: number|null } | null } | null}
   */
  #conflict = null;

  constructor({ projectId, username }) {
    super();
    this.#projectId = projectId;
    this.#username = username;
  }

  get connected() {
    return this.#ws?.readyState === WebSocket.OPEN;
  }

  /** Connect (or reconnect) to the collaboration server. */
  async connect() {
    if (this.#ws && this.#ws.readyState <= WebSocket.OPEN) return; // already connecting/open
    if (!WS_URL) return;

    this.#intentionalClose = false;
    this.#active = true;
    // What this client last saw, and any save it has not shared yet, stay as
    // they were: after a lost connection, `sync` tells what was missed.
    this.#synced = false;
    const protocols = await buildWsProtocols();
    // A second concurrent connect() may have raced ahead while we were
    // fetching the ticket; bail if so.
    if (this.#ws && this.#ws.readyState <= WebSocket.OPEN) return;
    if (this.#intentionalClose) return;
    this.#ws = new WebSocket(WS_URL, protocols);

    this.#ws.addEventListener('open', () => {
      this.#reconnectAttempt = 0;
      this.#send({ type: 'join', projectId: this.#projectId, username: this.#username });
      this.#startPing();
      this.dispatchEvent(detailEvent('connected'));
    });

    this.#ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      this.#handleMessage(msg);
    });

    this.#ws.addEventListener('close', () => {
      this.#stopPing();
      this.#synced = false;
      this.dispatchEvent(detailEvent('disconnected'));
      if (!this.#intentionalClose) this.#scheduleReconnect();
    });

    this.#ws.addEventListener('error', () => {
      // Error event is always followed by close; no additional action needed.
    });
  }

  /** Cleanly disconnect from the server. */
  disconnect() {
    this.#intentionalClose = true;
    this.#active = false;
    this.#synced = false;
    this.#stopPing();
    if (this.#ws) {
      if (this.#ws.readyState === WebSocket.OPEN) {
        this.#send({ type: 'leave', projectId: this.#projectId, username: this.#username });
      }
      this.#ws.close();
      this.#ws = null;
    }
  }

  /**
   * Broadcast a local patch to all other connected clients. While the
   * connection is down the newest one is kept and shared after reconnecting.
   * @param {object} patch - the whole project, as a JSON Merge Patch
   */
  sendPatch(patch) {
    if (!this.#active) return;
    if (this.#conflict) {
      // Saves made while a conflict is open wait for the user's choice;
      // sending them would silently replace the other user's change.
      this.#conflict.local = patch;
      this.#announceConflict();
      return;
    }
    if (this.#behind) {
      this.#queued = patch;
      this.#openConflict(null);
      return;
    }
    if (this.#pending || !this.#synced) {
      // Patches are whole-project snapshots, so only the newest one needs to
      // follow the pending one (or the join), based on the sequence it returns.
      this.#queued = patch;
      return;
    }
    this.#transmit(patch);
  }

  /** Whether a concurrent edit is waiting for resolveConflict(). */
  get hasConflict() {
    return this.#conflict !== null;
  }

  /**
   * Resolve a concurrent edit reported by a `conflict` event of kind
   * 'concurrent'. 'mine' shares this user's newest patch over the other
   * user's change; 'theirs' applies the other user's patch locally (through
   * a remotePatch event) and drops this user's unshared patch.
   * @param {'mine'|'theirs'} choice
   * @returns {boolean} whether the choice could be applied
   */
  resolveConflict(choice) {
    const conflict = this.#conflict;
    if (!conflict) return false;
    if (choice === 'theirs') {
      if (!conflict.remote) return false;
      this.#conflict = null;
      this.#queued = null;
      // The unshared save is dropped, so its refusal no longer matters.
      this.#pending = null;
      this.#behind = false;
      this.dispatchEvent(detailEvent('remotePatch', conflict.remote));
      this.dispatchEvent(detailEvent('conflictResolved', { choice }));
      return true;
    }
    if (choice !== 'mine' || !this.connected || !this.#synced) return false;
    this.#conflict = null;
    this.#queued = null;
    this.#behind = false;
    this.#transmit(conflict.local);
    this.dispatchEvent(detailEvent('conflictResolved', { choice }));
    return true;
  }

  /**
   * Register a callback for conflict notifications.
   * kind 'gap': a remote patch arrived out of sequence (patches were missed).
   * kind 'concurrent': another user's patch was accepted while this user's
   * own patch was unacknowledged; neither copy is overwritten until
   * resolveConflict() is called (canUseTheirs says whether 'theirs' is
   * available). A 'gap' with `offline` set: others saved while this client was
   * disconnected; the next local save asks before it replaces theirs.
   * @param {function({username:string, gap:number, kind?:string, canUseTheirs?:boolean, offline?:boolean}):void} handler
   */
  onConflict(handler) {
    this.addEventListener('conflict', ev => handler(ev.detail));
  }

  /**
   * Register a callback for saves too large to share live. They are saved as
   * usual; other users see them when they open the project again.
   * @param {function({bytes:number, limit:number}):void} handler
   */
  onNotShared(handler) {
    this.addEventListener('notShared', ev => handler(ev.detail));
  }

  /**
   * Register a callback for presence updates.
   * @param {function(string[]):void} handler - receives array of usernames
   */
  onPresence(handler) {
    this.addEventListener('presence', ev => handler(ev.detail));
  }

  /**
   * Register a callback for remote patches.
   * @param {function({username:string, patch:object}):void} handler
   */
  onRemotePatch(handler) {
    this.addEventListener('remotePatch', ev => handler(ev.detail));
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  #transmit(patch) {
    const patchId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const text = JSON.stringify({
      type: 'patch',
      projectId: this.#projectId,
      username: this.#username,
      patch,
      patchId,
      baseSeq: this.#lastSeq,
    });
    // The server closes the connection on a message past its limit. A character
    // takes at most 3 bytes, so most messages need no exact count.
    if (text.length * 3 > this.#maxMessageBytes) {
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > this.#maxMessageBytes) {
        this.dispatchEvent(detailEvent('notShared', { bytes, limit: this.#maxMessageBytes }));
        return;
      }
    }
    this.#pending = patch;
    this.#pendingId = patchId;
    this.#pendingBaseSeq = this.#lastSeq;
    if (this.connected) this.#ws.send(text);
  }

  /** The server's answer to a join: where the room is now. */
  #handleSync({ seq, epoch = null, lastPatchId = null, maxMessageBytes }) {
    if (typeof seq !== 'number') return;
    if (Number(maxMessageBytes) > 0) this.#maxMessageBytes = Number(maxMessageBytes);
    const rejoined = this.#joined;
    const lastSeq = this.#lastSeq;
    const sameRun = epoch === this.#epoch;
    this.#joined = true;
    this.#synced = true;
    this.#epoch = epoch;
    this.#lastSeq = seq;

    // A save sent just before the connection was lost: it either arrived (it is
    // then the room's newest) or has to be sent again.
    const pending = this.#pending;
    this.#pending = null;
    const arrived = Boolean(pending && rejoined && sameRun && seq === lastSeq + 1 && lastPatchId && lastPatchId === this.#pendingId);
    if (pending && !arrived && !this.#queued) this.#queued = pending;

    // Another run of the room starts at 0, so any save in it is one we missed.
    const missed = !rejoined || arrived ? 0 : (sameRun ? Math.max(0, seq - lastSeq) : seq);
    if (missed) this.#behind = true;
    if (this.#conflict) {
      // The other user's save it holds is no longer the newest one.
      if (missed) this.#conflict.remote = null;
      if (missed || this.#queued) this.#openConflict(null);
      return;
    }
    if (this.#behind) {
      if (this.#queued) this.#openConflict(null);
      else if (missed) this.dispatchEvent(detailEvent('conflict', { kind: 'gap', username: '', gap: missed, offline: true }));
      return;
    }
    if (this.#queued) {
      const next = this.#queued;
      this.#queued = null;
      this.#transmit(next);
    }
  }

  #openConflict(remote) {
    const local = this.#queued || this.#pending || this.#conflict?.local;
    this.#queued = null;
    this.#conflict = {
      local,
      remote: remote || this.#conflict?.remote || null,
    };
    this.#announceConflict();
  }

  #announceConflict() {
    if (!this.#conflict) return;
    this.dispatchEvent(detailEvent('conflict', {
      kind: 'concurrent',
      username: this.#conflict.remote?.username || '',
      gap: 1,
      canUseTheirs: Boolean(this.#conflict.remote),
    }));
  }

  #send(msg) {
    if (this.#ws?.readyState === WebSocket.OPEN) {
      this.#ws.send(JSON.stringify(msg));
    }
  }

  #handleMessage(msg) {
    if (!msg || typeof msg.type !== 'string') return;
    switch (msg.type) {
      case 'presence':
        this.dispatchEvent(detailEvent('presence', msg.users || []));
        break;
      case 'patch': {
        const incomingSeq = typeof msg.seq === 'number' ? msg.seq : null;
        const remote = { username: msg.username, patch: msg.patch, seq: incomingSeq };
        if (incomingSeq !== null) {
          const expected = this.#lastSeq + 1;
          if (incomingSeq > expected) {
            // One or more patches were missed — signal a conflict so the UI
            // can warn the user that remote changes may have overwritten theirs.
            this.dispatchEvent(detailEvent('conflict', {
              kind: 'gap', username: msg.username, gap: incomingSeq - expected
            }));
          }
          this.#lastSeq = incomingSeq;
        }
        if (this.#pending || this.#queued || this.#conflict) {
          // Another user's save was accepted before this user's unshared
          // save. Applying it would discard this user's change, and this
          // user's save will be refused (or would discard theirs), so hold
          // both until the user chooses.
          this.#openConflict(remote);
          break;
        }
        // A patch is the whole project, so this one brings the client up to date.
        this.#behind = false;
        this.dispatchEvent(detailEvent('remotePatch', remote));
        break;
      }
      case 'conflict':
        // The server refused a patch because its baseSeq was stale. A refusal
        // of an earlier send that was already superseded (the user chose
        // 'mine' and it was sent again on a newer base) changes nothing.
        if (!this.#pending || (typeof msg.baseSeq === 'number' && msg.baseSeq !== this.#pendingBaseSeq)) break;
        if (typeof msg.seq === 'number') this.#lastSeq = msg.seq;
        if (!this.#conflict) this.#openConflict(null);
        this.#pending = null;
        break;
      case 'sync':
        this.#handleSync(msg);
        break;
      case 'ack': {
        // Server acknowledges our patch and confirms the assigned sequence
        if (typeof msg.seq === 'number') this.#lastSeq = msg.seq;
        const acked = this.#pending;
        this.#pending = null;
        if (this.#conflict && acked && this.#conflict.local === acked) {
          // A server without baseSeq checks relayed this patch after the
          // other user's, so every client now holds this one.
          this.#conflict = null;
          this.dispatchEvent(detailEvent('conflictResolved', { choice: 'mine' }));
        } else if (this.#queued && !this.#conflict) {
          const next = this.#queued;
          this.#queued = null;
          this.#transmit(next);
        }
        break;
      }
      case 'pong':
        // keepalive acknowledged
        break;
      case 'error':
        console.warn('[collab] Server error:', msg.message);
        // The refused patch (for example without write permission) will not
        // be acknowledged; do not hold later saves behind it.
        this.#pending = null;
        this.#queued = null;
        break;
    }
  }

  #scheduleReconnect() {
    const delay = RECONNECT_DELAYS_MS[Math.min(this.#reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    this.#reconnectAttempt += 1;
    setTimeout(() => {
      if (!this.#intentionalClose) this.connect();
    }, delay);
  }

  #startPing() {
    this.#stopPing();
    this.#pingTimer = setInterval(() => {
      this.#send({ type: 'ping' });
    }, PING_INTERVAL_MS);
  }

  #stopPing() {
    if (this.#pingTimer !== null) {
      clearInterval(this.#pingTimer);
      this.#pingTimer = null;
    }
  }
}

/**
 * Render a compact presence bar showing which users are co-editing.
 *
 * @param {HTMLElement} container - element to render into
 * @param {string[]} users        - list of usernames currently connected
 * @param {string} currentUser   - the local user (shown with "you" tag)
 */
export function renderPresenceBar(container, users, currentUser) {
  if (!container) return;
  container.innerHTML = '';
  if (!users || users.length === 0) {
    container.setAttribute('aria-label', 'No other users connected');
    return;
  }
  container.setAttribute('aria-label', `${users.length} user(s) connected`);
  for (const user of users) {
    const chip = document.createElement('span');
    chip.className = 'presence-chip';
    chip.textContent = user === currentUser ? `${user} (you)` : user;
    chip.setAttribute('title', `${user} is viewing this project`);
    container.appendChild(chip);
  }
}
