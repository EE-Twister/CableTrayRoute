/**
 * Concurrent collaboration saves must not cross over. Each save is a whole
 * project snapshot; when two users save from the same sequence, the server
 * accepts the first and refuses the second (stale baseSeq), and the second
 * user's client holds both versions until they choose Keep mine / Use theirs.
 *
 * Runs the real CollabClient against the real attachCollaborationServer over
 * an in-memory network whose messages are delivered only when flushed, so
 * both saves can be in flight at once.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { attachCollaborationServer } from '../src/collaborationServer.mjs';

globalThis.window = {};
globalThis.location = { protocol: 'http:', host: 'localhost:3000' };
globalThis.setInterval = () => 0;
globalThis.clearInterval = () => {};
globalThis.fetch = async () => ({ ok: false, json: async () => ({}) });

// Messages in flight, in send order, delivered by flush().
let network = [];
function flush() {
  while (network.length) network.shift()();
}

let server = null;
class ServerSocket extends EventEmitter {
  readyState = 1;
  constructor(client) { super(); this.client = client; }
  send(data) { network.push(() => this.client.deliver(data)); }
  close() { this.readyState = 3; this.emit('close'); }
}

class BridgedWebSocket extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  constructor() {
    super();
    BridgedWebSocket.latest = this;
    this.serverSide = new ServerSocket(this);
    this.sent = [];
    server.wss.emit('connection', this.serverSide, {});
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }
  send(data) {
    this.sent.push(JSON.parse(data));
    network.push(() => this.serverSide.emit('message', Buffer.from(data)));
  }
  deliver(data) {
    const event = new Event('message');
    event.data = data;
    this.dispatchEvent(event);
  }
  close() { this.readyState = 3; }
  /** The network fails: both ends see the connection close. */
  drop() {
    this.readyState = 3;
    this.serverSide.close();
    this.dispatchEvent(new Event('close'));
  }
}
globalThis.WebSocket = BridgedWebSocket;

const { CollabClient } = await import('../src/collaboration.js');

function startServer(options = {}) {
  const http = new EventEmitter();
  const wss = new EventEmitter();
  attachCollaborationServer(http, wss, { allowUnauthenticated: true, ...options });
  server = { http, wss };
  network = [];
}

async function joinClient(username) {
  const client = new CollabClient({ projectId: 'P', username });
  const state = { client, applied: [], conflicts: [], resolved: [], notShared: [] };
  client.onNotShared(detail => state.notShared.push(detail));
  client.onRemotePatch(({ patch }) => state.applied.push(patch.label));
  client.onConflict(detail => state.conflicts.push(detail));
  client.addEventListener('conflictResolved', event => state.resolved.push(event.detail.choice));
  await client.connect();
  await new Promise(resolve => setTimeout(resolve, 0));
  flush();
  state.socket = BridgedWebSocket.latest;
  return state;
}

/** Lose the connection; the client's own timer is replaced by reconnect(). */
function dropConnection(state) {
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = () => 0;
  try { state.socket.drop(); } finally { globalThis.setTimeout = realSetTimeout; }
}

async function reconnect(state) {
  await state.client.connect();
  await new Promise(resolve => setTimeout(resolve, 0));
  flush();
  state.socket = BridgedWebSocket.latest;
}

describe('collaboration server — stale baseSeq', () => {
  it('relays the first of two saves from the same base and refuses the second', () => {
    startServer();
    const a = new ServerSocket({ deliver() {} });
    const b = new ServerSocket({ deliver() {} });
    const sentTo = new Map([[a, []], [b, []]]);
    for (const socket of [a, b]) {
      socket.send = data => sentTo.get(socket).push(JSON.parse(data));
      server.wss.emit('connection', socket, {});
      socket.emit('message', JSON.stringify({ type: 'join', projectId: 'P', username: socket === a ? 'alice' : 'bob' }));
    }
    a.emit('message', JSON.stringify({ type: 'patch', patch: { label: 'A' }, baseSeq: 0 }));
    b.emit('message', JSON.stringify({ type: 'patch', patch: { label: 'B' }, baseSeq: 0 }));
    const toA = sentTo.get(a).filter(m => m.type !== 'presence' && m.type !== 'sync');
    const toB = sentTo.get(b).filter(m => m.type !== 'presence' && m.type !== 'sync');
    assert.deepEqual(toA, [{ type: 'ack', seq: 1 }]);
    assert.deepEqual(toB.map(m => m.type), ['patch', 'conflict']);
    assert.equal(toB[0].patch.label, 'A');
    assert.deepEqual(toB[1], { type: 'conflict', projectId: 'P', seq: 1, baseSeq: 0 });

    // A save based on the current sequence is accepted.
    b.emit('message', JSON.stringify({ type: 'patch', patch: { label: 'B2' }, baseSeq: 1 }));
    assert.deepEqual(sentTo.get(b).at(-1), { type: 'ack', seq: 2 });
    assert.equal(sentTo.get(a).at(-1).patch.label, 'B2');
  });

  it('rejects a malformed baseSeq', () => {
    startServer();
    const sent = [];
    const socket = new ServerSocket({ deliver() {} });
    socket.send = data => sent.push(JSON.parse(data));
    server.wss.emit('connection', socket, {});
    socket.emit('message', JSON.stringify({ type: 'join', projectId: 'P' }));
    socket.emit('message', JSON.stringify({ type: 'patch', patch: {}, baseSeq: 'x' }));
    assert.deepEqual(sent.at(-1), { type: 'error', message: 'Invalid baseSeq' });
  });
});

describe('CollabClient — concurrent saves', () => {
  it('raises a conflict instead of crossing the two snapshots over', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    alice.client.sendPatch({ label: 'A-snapshot' });
    bob.client.sendPatch({ label: 'B-snapshot' });
    flush();
    // Alice's save went first and is shared; nothing overwrote Alice's copy.
    assert.deepEqual(alice.applied, []);
    assert.equal(alice.conflicts.length, 0);
    // Bob's save was refused and Alice's was not applied over Bob's copy.
    assert.deepEqual(bob.applied, []);
    assert.equal(bob.conflicts.length, 1);
    assert.equal(bob.conflicts[0].kind, 'concurrent');
    assert.equal(bob.conflicts[0].username, 'alice');
    assert.equal(bob.conflicts[0].canUseTheirs, true);
    assert.equal(bob.client.hasConflict, true);
  });

  it('Use theirs applies the other user\'s snapshot and both users end on it', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    alice.client.sendPatch({ label: 'A-snapshot' });
    bob.client.sendPatch({ label: 'B-snapshot' });
    flush();
    assert.equal(bob.client.resolveConflict('theirs'), true);
    flush();
    assert.deepEqual(bob.applied, ['A-snapshot']);
    assert.deepEqual(alice.applied, []);
    assert.deepEqual(bob.resolved, ['theirs']);
    assert.equal(bob.client.hasConflict, false);
  });

  it('Keep mine shares this user\'s snapshot on the new base and both users end on it', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    alice.client.sendPatch({ label: 'A-snapshot' });
    bob.client.sendPatch({ label: 'B-snapshot' });
    flush();
    assert.equal(bob.client.resolveConflict('mine'), true);
    flush();
    assert.deepEqual(alice.applied, ['B-snapshot']);
    assert.deepEqual(bob.applied, []);
    assert.equal(bob.client.hasConflict, false);
  });

  it('saves while a conflict is open are held, not shared', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    alice.client.sendPatch({ label: 'A-snapshot' });
    bob.client.sendPatch({ label: 'B-snapshot' });
    flush();
    bob.client.sendPatch({ label: 'B-snapshot-2' });
    flush();
    assert.deepEqual(alice.applied, []);
    bob.client.resolveConflict('mine');
    flush();
    assert.deepEqual(alice.applied, ['B-snapshot-2']);
  });

  it('a user\'s own quick successive saves do not conflict with each other', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    alice.client.sendPatch({ label: 'A1' });
    alice.client.sendPatch({ label: 'A2' });
    alice.client.sendPatch({ label: 'A3' });
    flush();
    assert.equal(alice.conflicts.length, 0);
    assert.deepEqual(bob.applied, ['A1', 'A3']);
    assert.equal(bob.conflicts.length, 0);
  });
});

describe('CollabClient — after a lost connection (114)', () => {
  it('asks before a save replaces one that was shared meanwhile', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    dropConnection(bob);
    alice.client.sendPatch({ label: 'A-while-bob-was-away' });
    flush();
    await reconnect(bob);
    assert.deepEqual(bob.conflicts, [{ kind: 'gap', username: '', gap: 1, offline: true }]);
    bob.client.sendPatch({ label: 'B-from-the-old-version' });
    flush();
    // Before: accepted at once, and Alice's save was gone from Alice's screen.
    assert.deepEqual(alice.applied, []);
    assert.equal(bob.conflicts.at(-1).kind, 'concurrent');
    assert.equal(bob.conflicts.at(-1).canUseTheirs, false);
    assert.equal(bob.client.resolveConflict('mine'), true);
    flush();
    assert.deepEqual(alice.applied, ['B-from-the-old-version']);
  });

  it('also when everyone else has left again', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    dropConnection(bob);
    alice.client.sendPatch({ label: 'A' });
    flush();
    dropConnection(alice);
    await reconnect(bob);
    assert.equal(bob.conflicts.at(-1).offline, true);
  });

  it('a save by someone else after reconnecting brings the client up to date', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    dropConnection(bob);
    alice.client.sendPatch({ label: 'A1' });
    flush();
    await reconnect(bob);
    alice.client.sendPatch({ label: 'A2' });
    flush();
    assert.deepEqual(bob.applied, ['A2']);
    bob.client.sendPatch({ label: 'B-on-top-of-A2' });
    flush();
    assert.deepEqual(alice.applied, ['B-on-top-of-A2']);
  });

  it('shares the newest save made while disconnected when nothing was missed', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    dropConnection(bob);
    bob.client.sendPatch({ label: 'B1' });
    bob.client.sendPatch({ label: 'B2' });
    await reconnect(bob);
    assert.deepEqual(alice.applied, ['B2']); // before: neither was ever shared
    assert.equal(bob.conflicts.length, 0);
  });

  it('recognizes its own save when only the answer was lost', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    bob.client.sendPatch({ label: 'B1' });
    network.shift()(); // the server accepts it...
    network = network.filter(() => false); // ...and nothing it sends arrives
    dropConnection(bob);
    network = [];
    await reconnect(bob);
    assert.equal(bob.conflicts.length, 0);
    bob.client.sendPatch({ label: 'B2' });
    flush();
    assert.equal(alice.applied.at(-1), 'B2');
  });

  it('does not share anything after a deliberate disconnect', async () => {
    startServer();
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    bob.client.disconnect();
    bob.client.sendPatch({ label: 'B1' });
    flush();
    assert.deepEqual(alice.applied, []);
  });
});

describe('large saves (114)', () => {
  it('a 5 MB project is shared with the default limit of the server', async () => {
    const { COLLAB_MAX_MESSAGE_BYTES } = await import('../server.mjs');
    startServer({ maxMessageBytes: COLLAB_MAX_MESSAGE_BYTES });
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    alice.client.sendPatch({ label: 'large', notes: 'x'.repeat(5 * 1024 * 1024) });
    flush();
    assert.deepEqual(bob.applied, ['large']); // the limit was 64 KB
  });

  it('a save past the limit is reported, not sent, and does not hold up the next one', async () => {
    startServer({ maxMessageBytes: 1000 });
    const alice = await joinClient('alice');
    const bob = await joinClient('bob');
    alice.client.sendPatch({ label: 'too large', notes: 'é'.repeat(500) }); // 2 bytes each
    flush();
    assert.equal(alice.notShared.length, 1);
    assert.equal(alice.notShared[0].limit, 1000);
    assert.ok(alice.notShared[0].bytes > 1000 && alice.notShared[0].bytes < 1300);
    assert.equal(alice.socket.sent.filter(message => message.type === 'patch').length, 0);
    alice.client.sendPatch({ label: 'small' });
    flush();
    assert.deepEqual(bob.applied, ['small']);
  });
});
