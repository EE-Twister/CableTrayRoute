/**
 * Unit tests for attachCollaborationServer() in server.mjs.
 *
 * Uses minimal mock objects for http.Server and WebSocketServer so the tests
 * run in Node without starting a real network server.
 *
 * Verifies:
 *   - upgrade requests to /ws/collab are forwarded to the WSS
 *   - upgrade requests to other paths are rejected (socket destroyed)
 *   - join message creates a room, sends sync, and broadcasts presence
 *   - ping message is answered with pong
 *   - patch is relayed to other clients with an incremented seq, not back to sender
 *   - leave removes the client and broadcasts updated presence
 *   - close event removes the client from the room
 *   - patch before join returns an error message
 */

import assert from 'assert';
import { attachCollaborationServer } from '../src/collaborationServer.mjs';

// ---------------------------------------------------------------------------
// Minimal mock implementations
// ---------------------------------------------------------------------------

const WS_OPEN = 1;
const WS_CLOSED = 3;

class MockWs {
  constructor() {
    this.readyState = WS_OPEN;
    this.sent = [];
    this._listeners = {};
  }
  send(data) { this.sent.push(JSON.parse(data)); }
  on(ev, fn) {
    (this._listeners[ev] = this._listeners[ev] || []).push(fn);
  }
  _emit(ev, payload) {
    (this._listeners[ev] || []).forEach(fn => fn(payload));
  }
  _receive(obj) {
    this._emit('message', Buffer.from(JSON.stringify(obj)));
  }
  close() {
    this.readyState = WS_CLOSED;
    this._emit('close');
  }
  lastSent() { return this.sent[this.sent.length - 1]; }
  sentOfType(type) { return this.sent.filter(m => m.type === type); }
}

class MockWss {
  constructor() {
    this._handlers = {};
    this._connectionHandler = null;
  }
  on(ev, fn) {
    if (ev === 'connection') this._connectionHandler = fn;
    (this._handlers[ev] = this._handlers[ev] || []).push(fn);
  }
  emit(ev, ...args) {
    (this._handlers[ev] || []).forEach(fn => fn(...args));
  }
  handleUpgrade(request, socket, head, cb) {
    // Immediately invoke callback with a new MockWs
    const ws = new MockWs();
    cb(ws);
    return ws;
  }
}

class MockHttpServer {
  constructor() {
    this._listeners = {};
  }
  on(ev, fn) {
    (this._listeners[ev] = this._listeners[ev] || []).push(fn);
  }
  _emit(ev, ...args) {
    (this._listeners[ev] || []).forEach(fn => fn(...args));
  }
}

function makeRequest(url) {
  return { url };
}
function makeSocket() {
  return { destroy: () => { this._destroyed = true; }, _destroyed: false };
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

function setupServer() {
  const httpServer = new MockHttpServer();
  const wss = new MockWss();
  attachCollaborationServer(httpServer, wss, { allowUnauthenticated: true });
  return { httpServer, wss };
}

/** Simulate a client connecting via WebSocket */
function connectClient(httpServer, wss) {
  const socket = { destroy() { this.destroyed = true; } };
  const req = makeRequest('http://localhost/ws/collab');
  let capturedWs;
  const origHandleUpgrade = wss.handleUpgrade.bind(wss);
  wss.handleUpgrade = (request, sock, head, cb) => {
    capturedWs = origHandleUpgrade(request, sock, head, cb);
    return capturedWs;
  };
  httpServer._emit('upgrade', req, socket, Buffer.alloc(0));
  // The ws is the one created by MockWss.handleUpgrade and passed to wss connection handler
  // Because handleUpgrade calls cb(ws) and wss.emit('connection', ws, req) is called,
  // we need to capture it via the connection event
  // Actually our MockWss.handleUpgrade invokes cb(ws) which triggers wss.emit('connection',...),
  // so let's grab the last sent ws from the connection event indirectly.
  return capturedWs;
}

/** Open a client and join a project */
function joinClient(httpServer, wss, projectId, username) {
  const ws = connectClient(httpServer, wss);
  ws._receive({ type: 'join', projectId, username });
  return ws;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('attachCollaborationServer — upgrade routing', () => {
  it('forwards /ws/collab upgrades to wss.handleUpgrade', () => {
    const { httpServer, wss } = setupServer();
    let upgraded = false;
    const origHandleUpgrade = wss.handleUpgrade.bind(wss);
    wss.handleUpgrade = (req, socket, head, cb) => {
      upgraded = true;
      origHandleUpgrade(req, socket, head, cb);
    };
    const socket = { destroy() {} };
    httpServer._emit('upgrade', makeRequest('http://localhost/ws/collab'), socket, Buffer.alloc(0));
    assert.ok(upgraded, 'handleUpgrade should be called for /ws/collab');
  });

  it('destroys socket for non-collab paths', () => {
    const { httpServer } = setupServer();
    const socket = { destroyed: false, destroy() { this.destroyed = true; } };
    httpServer._emit('upgrade', makeRequest('http://localhost/other'), socket, Buffer.alloc(0));
    assert.ok(socket.destroyed, 'socket should be destroyed for non-collab path');
  });
});

describe('attachCollaborationServer — ping/pong', () => {
  it('responds to ping with pong', () => {
    const { httpServer, wss } = setupServer();
    const ws = connectClient(httpServer, wss);
    ws._receive({ type: 'ping' });
    assert.deepStrictEqual(ws.lastSent(), { type: 'pong' });
  });
});

describe('attachCollaborationServer — join', () => {
  it('sends sync message on join', () => {
    const { httpServer, wss } = setupServer();
    const ws = joinClient(httpServer, wss, 'proj1', 'alice');
    const sync = ws.sentOfType('sync');
    assert.ok(sync.length >= 1, 'should receive a sync message');
    assert.strictEqual(sync[0].seq, 0, 'initial seq should be 0');
  });

  it('broadcasts presence with joined user after join', () => {
    const { httpServer, wss } = setupServer();
    const ws = joinClient(httpServer, wss, 'proj1', 'alice');
    const presence = ws.sentOfType('presence');
    assert.ok(presence.length >= 1, 'should receive presence broadcast');
    assert.ok(presence[0].users.includes('alice'), 'presence should include alice');
  });

  it('broadcasts updated presence to existing members when second user joins', () => {
    const { httpServer, wss } = setupServer();
    const alice = joinClient(httpServer, wss, 'proj1', 'alice');
    const prevCount = alice.sent.length;
    joinClient(httpServer, wss, 'proj1', 'bob');
    const newPresence = alice.sent.slice(prevCount).filter(m => m.type === 'presence');
    assert.ok(newPresence.length >= 1, 'alice should receive presence update when bob joins');
    assert.ok(newPresence[0].users.includes('bob'), 'presence should include bob');
    assert.ok(newPresence[0].users.includes('alice'), 'presence should still include alice');
  });

  it('rejects project IDs longer than 200 characters', () => {
    const { httpServer, wss } = setupServer();
    const ws = connectClient(httpServer, wss);
    const tooLongProjectId = `${'p'.repeat(200)}suffix`;
    ws._receive({ type: 'join', projectId: tooLongProjectId, username: 'alice' });
    const errors = ws.sentOfType('error');
    assert.ok(errors.length >= 1, 'should receive error message for long project IDs');
    assert.strictEqual(errors[errors.length - 1].message, 'Project ID too long');
    assert.strictEqual(ws.sentOfType('sync').length, 0, 'should not join or receive sync');
  });
});

describe('attachCollaborationServer — patch broadcast', () => {
  it('relays patch to other clients with seq, not back to sender', () => {
    const { httpServer, wss } = setupServer();
    const alice = joinClient(httpServer, wss, 'proj1', 'alice');
    const bob   = joinClient(httpServer, wss, 'proj1', 'bob');

    alice._receive({ type: 'patch', projectId: 'proj1', username: 'alice', patch: { key: 'val' } });

    // Bob should receive the patch
    const bobPatches = bob.sentOfType('patch');
    assert.strictEqual(bobPatches.length, 1);
    assert.deepStrictEqual(bobPatches[0].patch, { key: 'val' });
    assert.strictEqual(bobPatches[0].username, 'alice');
    assert.strictEqual(bobPatches[0].seq, 1, 'first patch should have seq 1');

    // Alice should NOT receive the patch back, but should get an ack
    const alicePatches = alice.sentOfType('patch');
    assert.strictEqual(alicePatches.length, 0, 'sender should not receive own patch');
    const aliceAcks = alice.sentOfType('ack');
    assert.strictEqual(aliceAcks.length, 1, 'sender should receive an ack');
    assert.strictEqual(aliceAcks[0].seq, 1);
  });

  it('increments seq for each successive patch', () => {
    const { httpServer, wss } = setupServer();
    const alice = joinClient(httpServer, wss, 'proj1', 'alice');
    const bob   = joinClient(httpServer, wss, 'proj1', 'bob');

    alice._receive({ type: 'patch', projectId: 'proj1', username: 'alice', patch: { a: 1 } });
    alice._receive({ type: 'patch', projectId: 'proj1', username: 'alice', patch: { b: 2 } });

    const bobPatches = bob.sentOfType('patch');
    assert.strictEqual(bobPatches[0].seq, 1);
    assert.strictEqual(bobPatches[1].seq, 2);
  });

  it('returns error if patch is sent before join', () => {
    const { httpServer, wss } = setupServer();
    const ws = connectClient(httpServer, wss);
    ws._receive({ type: 'patch', projectId: 'proj1', patch: { x: 1 } });
    const errors = ws.sentOfType('error');
    assert.ok(errors.length >= 1, 'should receive error message');
  });
});

describe('attachCollaborationServer — leave', () => {
  it('removes client and broadcasts updated presence on leave', () => {
    const { httpServer, wss } = setupServer();
    const alice = joinClient(httpServer, wss, 'proj1', 'alice');
    const bob   = joinClient(httpServer, wss, 'proj1', 'bob');

    const alicePrevCount = alice.sent.length;
    bob._receive({ type: 'leave', projectId: 'proj1', username: 'bob' });

    const alicePresence = alice.sent.slice(alicePrevCount).filter(m => m.type === 'presence');
    assert.ok(alicePresence.length >= 1, 'alice should receive presence update after bob leaves');
    assert.ok(!alicePresence[0].users.includes('bob'), 'bob should no longer be in presence');
  });
});


describe('attachCollaborationServer — sequence of an empty room', () => {
  it('is kept for a while, so a member who comes back can see what they missed', () => {
    const { httpServer, wss } = setupServer();
    const alice = joinClient(httpServer, wss, 'proj1', 'alice');
    const [first] = alice.sentOfType('sync');
    assert.strictEqual(first.lastPatchId, null);
    assert.ok(first.epoch, 'the run of the room has a name');
    alice._receive({ type: 'patch', projectId: 'proj1', username: 'alice', patch: { n: 1 }, patchId: 'save-1' });
    alice.close();

    const [again] = joinClient(httpServer, wss, 'proj1', 'bob').sentOfType('sync');
    assert.strictEqual(again.seq, 1);
    assert.strictEqual(again.epoch, first.epoch);
    assert.strictEqual(again.lastPatchId, 'save-1');
    const [other] = joinClient(httpServer, wss, 'proj2', 'bob').sentOfType('sync');
    assert.notStrictEqual(other.epoch, first.epoch);
  });

  it('is dropped after an hour, and only the last 1000 empty rooms are kept', () => {
    const { httpServer, wss } = setupServer();
    const visit = project => {
      const ws = joinClient(httpServer, wss, project, 'alice');
      const [sync] = ws.sentOfType('sync');
      ws.close();
      return sync.epoch;
    };
    const epoch = visit('proj1');
    assert.strictEqual(visit('proj1'), epoch);
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 61 * 60 * 1000;
      const later = visit('proj1');
      assert.notStrictEqual(later, epoch);
      for (let i = 0; i < 999; i += 1) visit(`other-${i}`);
      assert.strictEqual(visit('proj1'), later);
      for (let i = 0; i < 1001; i += 1) visit(`more-${i}`);
      assert.notStrictEqual(visit('proj1'), later);
    } finally {
      Date.now = realNow;
    }
  });
});

describe('attachCollaborationServer — without a validator (LR-SERVER-11)', () => {
  it('refuses to start instead of letting anyone in', () => {
    assert.throws(() => attachCollaborationServer(new MockHttpServer(), new MockWss()), /validateUpgrade/);
  });
});

describe('attachCollaborationServer — close event', () => {
  it('removes client from room on ws close', () => {
    const { httpServer, wss } = setupServer();
    const alice = joinClient(httpServer, wss, 'proj1', 'alice');
    const bob   = joinClient(httpServer, wss, 'proj1', 'bob');

    const alicePrevCount = alice.sent.length;
    bob.close();

    const alicePresence = alice.sent.slice(alicePrevCount).filter(m => m.type === 'presence');
    assert.ok(alicePresence.length >= 1, 'alice should receive presence update after bob closes');
    assert.ok(!alicePresence[0].users.includes('bob'), 'bob should be absent after close');
  });
});

describe('attachCollaborationServer — message size cap', () => {
  it('rejects frames larger than maxMessageBytes without broadcasting', () => {
    const httpServer = new MockHttpServer();
    const wss = new MockWss();
    attachCollaborationServer(httpServer, wss, { allowUnauthenticated: true, maxMessageBytes: 50 });

    const alice = connectClient(httpServer, wss);
    alice._receive({ type: 'join', projectId: 'proj1', username: 'alice' });
    const bob = connectClient(httpServer, wss);
    bob._receive({ type: 'join', projectId: 'proj1', username: 'bob' });

    const bobPrevCount = bob.sent.length;
    // Oversized patch: comfortably exceeds the 50-byte cap.
    alice._emit('message', Buffer.from(JSON.stringify({
      type: 'patch', projectId: 'proj1', username: 'alice', patch: { blob: 'x'.repeat(200) }
    })));

    const errors = alice.sentOfType('error');
    assert.strictEqual(errors[errors.length - 1].message, 'Message too large');
    const bobPatches = bob.sent.slice(bobPrevCount).filter(m => m.type === 'patch');
    assert.strictEqual(bobPatches.length, 0, 'oversized patch should not be broadcast');
  });

  it('allows frames within maxMessageBytes', () => {
    const httpServer = new MockHttpServer();
    const wss = new MockWss();
    attachCollaborationServer(httpServer, wss, { allowUnauthenticated: true, maxMessageBytes: 64 * 1024 });
    const ws = connectClient(httpServer, wss);
    ws._receive({ type: 'ping' });
    assert.deepStrictEqual(ws.lastSent(), { type: 'pong' });
  });
});

describe('attachCollaborationServer — invalid JSON', () => {
  it('sends error for malformed JSON', () => {
    const { httpServer, wss } = setupServer();
    const ws = connectClient(httpServer, wss);
    ws._emit('message', Buffer.from('not json'));
    const errors = ws.sentOfType('error');
    assert.ok(errors.length >= 1, 'should return error for invalid JSON');
  });
});

describe('attachCollaborationServer — untrusted message shapes', () => {
  it('rejects non-message JSON values and remains usable', () => {
    const { httpServer, wss } = setupServer();
    const ws = connectClient(httpServer, wss);
    const invalid = [null, [], ['ping'], 'ping', 42, true, {}, { type: null }, { type: {} }];
    for (const value of invalid) {
      assert.doesNotThrow(() => ws._receive(value));
      assert.deepStrictEqual(ws.lastSent(), { type: 'error', message: 'Invalid message' });
      ws._receive({ type: 'ping' });
      assert.deepStrictEqual(ws.lastSent(), { type: 'pong' });
    }
  });

  it('rejects unsafe join fields before changing room membership or sequence', () => {
    const { httpServer, wss } = setupServer();
    const alice = joinClient(httpServer, wss, 'proj1', 'alice');
    const bob = joinClient(httpServer, wss, 'proj1', 'bob');
    const invalid = [null, 7, false, [], {}, { toString: null }, [{ toString: {} }]];
    for (const field of ['projectId', 'username']) {
      for (const value of invalid) {
        const previousPresence = bob.sentOfType('presence').length;
        assert.doesNotThrow(() => alice._receive({
          type: 'join', projectId: 'other-project', username: 'other-user', [field]: value
        }));
        assert.strictEqual(alice.lastSent().message, 'Invalid join fields');
        assert.strictEqual(bob.sentOfType('presence').length, previousPresence);
      }
    }
    alice._receive({ type: 'join', projectId: 'p'.repeat(201), username: 'alice' });
    assert.strictEqual(alice.lastSent().message, 'Project ID too long');
    alice._receive({ type: 'patch', patch: { stillJoined: true } });
    assert.deepStrictEqual(bob.lastSent(), {
      type: 'patch', projectId: 'proj1', username: 'alice', patch: { stillJoined: true }, seq: 1
    });
    assert.deepStrictEqual(alice.lastSent(), { type: 'ack', seq: 1 });
  });

  it('validates parsed escaped and duplicate fields before and after leaving', () => {
    const { httpServer, wss } = setupServer();
    const ws = connectClient(httpServer, wss);
    const frames = [
      '{"type":"join","projectId":{"toString":null},"username":"alice"}',
      '{"type":"join","projectId":"proj1","username":{"toString":null}}',
      '{"type":"join","projectId":"proj1","user\\u006eame":{"toString":null}}',
      '{"type":"join","projectId":"proj1","username":"alice","username":{"toString":null}}'
    ];
    for (const frame of frames) {
      assert.doesNotThrow(() => ws._emit('message', Buffer.from(frame)));
      assert.strictEqual(ws.lastSent().message, 'Invalid join fields');
    }
    ws._receive({ type: 'join', projectId: 'proj1' });
    assert.ok(ws.lastSent().users.includes('Anonymous'));
    ws._receive({ type: 'leave' });
    for (const frame of frames) {
      assert.doesNotThrow(() => ws._emit('message', Buffer.from(frame)));
      assert.strictEqual(ws.lastSent().message, 'Invalid join fields');
    }
    ws._receive({ type: 'patch', patch: {} });
    assert.strictEqual(ws.lastSent().message, 'Join a project first');
    ws._receive({ type: 'join', projectId: 'proj1', username: 'a'.repeat(110) });
    assert.deepStrictEqual(ws.lastSent().users, ['a'.repeat(100)]);
  });

  it('contains unexpected handler failures to the affected connection', () => {
    const { httpServer, wss } = setupServer();
    const alice = joinClient(httpServer, wss, 'proj1', 'alice');
    const bob = joinClient(httpServer, wss, 'proj1', 'bob');
    alice.send = () => { throw new Error('Transport unavailable'); };
    assert.doesNotThrow(() => alice._receive({ type: 'ping' }));
    assert.strictEqual(alice.readyState, WS_CLOSED);
    assert.deepStrictEqual(bob.lastSent().users, ['bob']);
    bob._receive({ type: 'ping' });
    assert.deepStrictEqual(bob.lastSent(), { type: 'pong' });
  });
});
