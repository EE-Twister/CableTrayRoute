import assert from 'assert';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { promisify } from 'util';
import { WebSocketServer } from 'ws';
import {
  COLLAB_MAX_MESSAGE_BYTES,
  createApp,
  createCollaborationWebSocketServer
} from '../server.mjs';

const scrypt = promisify(crypto.scrypt);

async function startServer(options) {
  const app = await createApp(options);
  return new Promise(resolve => {
    const server = app.listen(0, () => {
      const address = server.address();
      resolve({ server, port: address.port, app });
    });
  });
}

async function closeServer(server) {
  await new Promise(resolve => server.close(resolve));
}

async function check(name, fn) {
  try {
    const result = await fn();
    console.log('  \u2713', name);
    return result;
  } catch (err) {
    console.error('  \u2717', name);
    console.error(err);
    process.exitCode = 1;
    throw err;
  }
}

const SESSION_TTL_MS = 2000;

async function authScenario() {
  console.log('server security - hashing, CSRF, and expiry');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-auth-'));
  const { server, port } = await startServer({
    dataDir: tmpDir,
    // Long enough that a slow CI runner cannot expire the session between steps.
    tokenTtlMs: SESSION_TTL_MS,
    rateLimit: { windowMs: 60000, max: 100 },
    enforceHttps: false
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const username = 'alice';
    const password = 'Sup3rSecret!';

    await check('allows signup with credential hashing', async () => {
      const res = await fetch(`${baseUrl}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      assert.strictEqual(res.status, 201);
      const users = JSON.parse(await fs.readFile(path.join(tmpDir, 'users.json'), 'utf-8'));
      assert(users[username]);
      const stored = users[username].password;
      assert.notStrictEqual(stored, password);
      const parts = stored.split(':');
      assert.strictEqual(parts[0], 'scrypt');
      const [, salt, key] = parts;
      const derived = await scrypt(password, salt, 64);
      assert(crypto.timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(derived)));
    });

    const session = await check('issues bearer tokens with CSRF secrets', async () => {
      const res = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      assert.strictEqual(res.status, 200);
      const payload = await res.json();
      assert(payload.token);
      assert(payload.csrfToken);
      assert(payload.expiresAt > Date.now());
      const raw = await fs.readFile(path.join(tmpDir, 'sessions.json'), 'utf-8');
      // The file is keyed by the token's SHA-256, never the token itself.
      assert(!raw.includes(payload.token));
      const sessions = JSON.parse(raw);
      const key = `sha256:${crypto.createHash('sha256').update(payload.token).digest('hex')}`;
      assert(sessions[key]);
      assert.strictEqual(sessions[key].username, username);
      assert(sessions[key].expiresAt > Date.now());
      return payload;
    });

    await check('rejects project writes without CSRF header', async () => {
      const res = await fetch(`${baseUrl}/projects/test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`
        },
        body: JSON.stringify({ value: 1 })
      });
      assert.strictEqual(res.status, 403);
    });


    const snapshot = await check('creates read-only and editable snapshot links with metadata', async () => {
      await fetch(`${baseUrl}/projects/test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({ value: 1 })
      });
      const readRes = await fetch(`${baseUrl}/projects/test/snapshots`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({ mode: 'read' })
      });
      assert.strictEqual(readRes.status, 201);
      const readPayload = await readRes.json();
      assert.strictEqual(readPayload.mode, 'read');
      assert(readPayload.token);
      assert(readPayload.id);
      assert(readPayload.expiresAt > Date.now());

      const editRes = await fetch(`${baseUrl}/projects/test/snapshots`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({ mode: 'edit' })
      });
      assert.strictEqual(editRes.status, 201);
      const editPayload = await editRes.json();
      assert.strictEqual(editPayload.mode, 'edit');

      const listRes = await fetch(`${baseUrl}/projects/test/snapshots`, {
        headers: {
          Authorization: `Bearer ${session.token}`
        }
      });
      assert.strictEqual(listRes.status, 200);
      const listPayload = await listRes.json();
      assert(Array.isArray(listPayload.snapshots));
      assert(listPayload.snapshots.length >= 2);
      return { read: readPayload, edit: editPayload };
    });

    await check('enforces read-only snapshot constraints for token routes', async () => {
      const readFetch = await fetch(`${baseUrl}/shared/${snapshot.read.token}`);
      assert.strictEqual(readFetch.status, 200);
      const readData = await readFetch.json();
      assert.strictEqual(readData.snapshot.mode, 'read');

      const writeAttempt = await fetch(`${baseUrl}/shared/${snapshot.read.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: 7 })
      });
      assert.strictEqual(writeAttempt.status, 403);
    });

    await check('allows editable snapshot updates and revocation', async () => {
      const { version } = await (await fetch(`${baseUrl}/shared/${snapshot.edit.token}`)).json();
      const writeAttempt = await fetch(`${baseUrl}/shared/${snapshot.edit.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: { value: 9 }, baseVersion: version })
      });
      assert.strictEqual(writeAttempt.status, 200);

      const revokeRes = await fetch(`${baseUrl}/projects/test/snapshots/${snapshot.edit.id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        }
      });
      assert.strictEqual(revokeRes.status, 204);

      const afterRevoke = await fetch(`${baseUrl}/shared/${snapshot.edit.token}`);
      assert.strictEqual(afterRevoke.status, 404);
    });

    await check('allows project writes with CSRF header', async () => {
      const currentRes = await fetch(`${baseUrl}/projects/test`, {
        headers: {
          Authorization: `Bearer ${session.token}`
        }
      });
      assert.strictEqual(currentRes.status, 200);
      const current = await currentRes.json();
      assert(current.version, 'project GET returns current revision');
      const res = await fetch(`${baseUrl}/projects/test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({ data: { value: 2 }, baseVersion: current.version })
      });
      assert.strictEqual(res.status, 200);
      const payload = await res.json();
      assert(payload.version);
    });

    const firstVersion = await check('stores initial version metadata for incremental updates', async () => {
      const res = await fetch(`${baseUrl}/projects/incremental`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({ data: { counters: { a: 1, b: 2 }, note: 'base' } })
      });
      assert.strictEqual(res.status, 200);
      const payload = await res.json();
      assert(payload.version);
      assert.strictEqual(payload.unchanged, false);
      return payload.version;
    });

    const patchedVersion = await check('applies merge patch updates incrementally', async () => {
      const res = await fetch(`${baseUrl}/projects/incremental`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({
          baseVersion: firstVersion,
          patch: { counters: { b: 3 }, added: true }
        })
      });
      assert.strictEqual(res.status, 200);
      const payload = await res.json();
      assert(payload.version);
      assert.notStrictEqual(payload.version, firstVersion);

      const read = await fetch(`${baseUrl}/projects/incremental`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(read.status, 200);
      const loaded = await read.json();
      assert.deepStrictEqual(loaded.data, { counters: { a: 1, b: 3 }, note: 'base', added: true });
      return payload.version;
    });

    await check('rejects incremental updates with stale baseVersion', async () => {
      const res = await fetch(`${baseUrl}/projects/incremental`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({
          baseVersion: firstVersion,
          patch: { stale: true }
        })
      });
      assert.strictEqual(res.status, 409);
      const payload = await res.json();
      assert.strictEqual(payload.error, 'Version conflict');
      assert.strictEqual(payload.currentVersion, patchedVersion);
    });

    await check('skips writes when payload is unchanged and emits timing metrics', async () => {
      const res = await fetch(`${baseUrl}/projects/incremental`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({ baseVersion: patchedVersion, patch: {} })
      });
      assert.strictEqual(res.status, 200);
      const payload = await res.json();
      assert.strictEqual(payload.unchanged, true);
      const timing = res.headers.get('server-timing') || '';
      assert.match(timing, /project\.persist;dur=/);
      assert.match(timing, /project\.write;dur=/);

      const getRes = await fetch(`${baseUrl}/projects/incremental`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(getRes.status, 200);
      const getTiming = getRes.headers.get('server-timing') || '';
      assert.match(getTiming, /project\.read;dur=/);
      assert.match(getTiming, /project\.parse;dur=/);
    });

    await check('serves stored project data before expiry', async () => {
      const res = await fetch(`${baseUrl}/projects/test`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(res.status, 200);
      const payload = await res.json();
      assert(payload.data);
      assert.strictEqual(payload.data.value, 2);
    });

    await new Promise(resolve => setTimeout(resolve, SESSION_TTL_MS + 200));

    await check('invalidates expired sessions', async () => {
      const res = await fetch(`${baseUrl}/projects/test`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(res.status, 401);
    });
  } finally {
    await closeServer(server);
  }
}

async function rateLimitScenario() {
  console.log('server security - rate limiting');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-rate-'));
  const { server, port } = await startServer({
    dataDir: tmpDir,
    tokenTtlMs: 2000,
    rateLimit: { windowMs: 500, max: 2 },
    enforceHttps: false
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const username = 'bob';
    const password = 'Another$ecret1';

    await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const loginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    assert.strictEqual(loginRes.status, 200);
    const session = await loginRes.json();

    await check('enforces request ceilings per window', async () => {
      const headers = { Authorization: `Bearer ${session.token}` };
      const first = await fetch(`${baseUrl}/projects/demo`, { headers });
      const second = await fetch(`${baseUrl}/projects/demo`, { headers });
      assert.strictEqual(first.status, 404);
      assert.strictEqual(second.status, 404);
      const limited = await fetch(`${baseUrl}/projects/demo`, { headers });
      assert.strictEqual(limited.status, 429);
    });

    await check('rate limits WebSocket ticket minting', async () => {
      const headers = {
        Authorization: `Bearer ${session.token}`,
        'X-CSRF-Token': session.csrfToken,
      };
      const first = await fetch(`${baseUrl}/ws/ticket`, { method: 'POST', headers });
      const second = await fetch(`${baseUrl}/ws/ticket`, { method: 'POST', headers });
      assert.strictEqual(first.status, 200);
      assert.strictEqual(second.status, 200);
      const limited = await fetch(`${baseUrl}/ws/ticket`, { method: 'POST', headers });
      assert.strictEqual(limited.status, 429);
    });
  } finally {
    await closeServer(server);
  }
}

async function sessionRefreshScenario() {
  console.log('server security - session refresh');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-refresh-'));
  const { server, port } = await startServer({
    dataDir: tmpDir,
    tokenTtlMs: 5000,
    rateLimit: { windowMs: 60000, max: 100 },
    enforceHttps: false
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const username = 'carol';
    const password = 'Refr3sh!Pass';

    await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const loginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const session = await loginRes.json();

    const refreshed = await check('issues a new token and csrfToken on refresh', async () => {
      const res = await fetch(`${baseUrl}/session/refresh`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        }
      });
      assert.strictEqual(res.status, 200);
      const payload = await res.json();
      assert(payload.token, 'new token missing');
      assert(payload.csrfToken, 'new csrfToken missing');
      assert(payload.expiresAt > Date.now(), 'expiresAt should be in the future');
      assert.notStrictEqual(payload.token, session.token, 'new token should differ from old');
      return payload;
    });

    await check('old token is invalidated after refresh', async () => {
      const res = await fetch(`${baseUrl}/projects/test`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(res.status, 401, 'old token should be rejected');
    });

    await check('new token grants access to protected resources', async () => {
      const res = await fetch(`${baseUrl}/projects/refreshed-project`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${refreshed.token}`,
          'X-CSRF-Token': refreshed.csrfToken
        },
        body: JSON.stringify({ data: { v: 1 } })
      });
      assert.strictEqual(res.status, 200);
    });

    await check('rejects refresh with missing CSRF token', async () => {
      // Login again to get a fresh session
      const loginRes2 = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const session2 = await loginRes2.json();
      const res = await fetch(`${baseUrl}/session/refresh`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session2.token}` }
      });
      assert.strictEqual(res.status, 403);
    });

    await check('rejects refresh with invalid bearer token', async () => {
      const res = await fetch(`${baseUrl}/session/refresh`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer invalidtoken',
          'X-CSRF-Token': 'aaaa'
        }
      });
      assert.strictEqual(res.status, 401);
    });
  } finally {
    await closeServer(server);
  }
}

async function passwordChangeScenario() {
  console.log('server security - password changes');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-password-change-'));
  const { server, port } = await startServer({
    dataDir: tmpDir,
    tokenTtlMs: 5000,
    rateLimit: { windowMs: 60000, max: 100 },
    enforceHttps: false
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const username = 'erin';
    const password = 'ChangeMe!123';
    const newPassword = 'Changed!456';

    await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const loginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const session = await loginRes.json();

    const rotated = await check('rotates token and csrfToken after password change', async () => {
      const res = await fetch(`${baseUrl}/account/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({ currentPassword: password, newPassword })
      });
      assert.strictEqual(res.status, 200);
      const payload = await res.json();
      assert(payload.token, 'new token missing');
      assert(payload.csrfToken, 'new csrfToken missing');
      assert.notStrictEqual(payload.token, session.token, 'new token should differ from old');
      assert.notStrictEqual(payload.csrfToken, session.csrfToken, 'new csrfToken should differ from old');
      return payload;
    });

    await check('rejects the pre-change token after password change', async () => {
      const res = await fetch(`${baseUrl}/projects/demo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({ data: { stale: true } })
      });
      assert.strictEqual(res.status, 401);
    });

    await check('accepts the rotated token after password change', async () => {
      const res = await fetch(`${baseUrl}/projects/demo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rotated.token}`,
          'X-CSRF-Token': rotated.csrfToken
        },
        body: JSON.stringify({ data: { fresh: true } })
      });
      assert.strictEqual(res.status, 200);
    });

    await check('allows login with the new password only', async () => {
      const oldLogin = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      assert.strictEqual(oldLogin.status, 401);

      const newLogin = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: newPassword })
      });
      assert.strictEqual(newLogin.status, 200);
    });
  } finally {
    await closeServer(server);
  }
}

async function httpsRedirectScenario() {
  console.log('server security - HTTPS redirect');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-https-'));
  const { server, port } = await startServer({
    dataDir: tmpDir,
    tokenTtlMs: 5000,
    rateLimit: { windowMs: 60000, max: 100 },
    enforceHttps: true,
    httpsRedirectHost: 'app.example.test'
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await check('returns JSON error for API requests over HTTP (avoids cross-origin CORS issues)', async () => {
      const res = await fetch(`${baseUrl}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', host: '127.0.0.1' },
        body: JSON.stringify({ username: 'dave', password: 'testpass1' }),
        redirect: 'manual'
      });
      assert.strictEqual(res.status, 400, 'API requests should get JSON error, not a redirect');
      const body = await res.json();
      assert.strictEqual(body.error, 'HTTPS required');
    });

    await check('redirects non-API HTTP requests with 308 to preserve method', async () => {
      const res = await fetch(`${baseUrl}/login.html`, {
        method: 'GET',
        headers: { host: 'attacker.example.test' },
        redirect: 'manual'
      });
      assert.strictEqual(res.status, 308, 'navigation requests should use 308 redirect');
      const location = res.headers.get('location');
      assert.strictEqual(location, 'https://app.example.test/login.html', 'should redirect to configured HTTPS host');
    });
  } finally {
    await closeServer(server);
  }
}

async function accountLifecycleScenario() {
  console.log('server security - account lifecycle endpoints');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-account-life-'));
  const usersFile = path.join(tmpDir, 'users.json');
  const username = 'lifecycle';
  const adminUsername = 'life_admin';
  const password = 'LifeCycle!123';

  {
    const { server, port } = await startServer({
      dataDir: tmpDir,
      tokenTtlMs: 5000,
      rateLimit: { windowMs: 60000, max: 100 },
      enforceHttps: false
    });
    const baseUrl = `http://127.0.0.1:${port}`;
    for (const user of [username, adminUsername]) {
      await fetch(`${baseUrl}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: user, password })
      });
    }
    await closeServer(server);
  }

  const rawUsers = JSON.parse(await fs.readFile(usersFile, 'utf-8'));
  rawUsers[adminUsername].role = 'admin';
  await fs.writeFile(usersFile, JSON.stringify(rawUsers, null, 2));

  const { server, port } = await startServer({
    dataDir: tmpDir,
    tokenTtlMs: 5000,
    rateLimit: { windowMs: 60000, max: 100 },
    enforceHttps: false
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const session = await loginRes.json();
    const adminLoginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: adminUsername, password })
    });
    const adminSession = await adminLoginRes.json();

    await check('lists current account sessions without exposing tokens', async () => {
      const res = await fetch(`${baseUrl}/account/sessions`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.sessions.length, 1);
      assert.strictEqual(body.sessions[0].current, true);
      assert.ok(body.sessions[0].id, 'hashed session id missing');
      assert.strictEqual(body.sessions[0].token, undefined);
    });

    await check('requires CSRF before submitting account deletion request', async () => {
      const res = await fetch(`${baseUrl}/account/deletion-request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`
        },
        body: JSON.stringify({ confirmation: 'DELETE' })
      });
      assert.strictEqual(res.status, 403);
    });

    await check('persists account deletion request after confirmation', async () => {
      const res = await fetch(`${baseUrl}/account/deletion-request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        },
        body: JSON.stringify({ confirmation: 'DELETE' })
      });
      assert.strictEqual(res.status, 201);
      const body = await res.json();
      assert.strictEqual(body.request.username, username);
      assert.strictEqual(body.request.status, 'requested');
    });

    await check('returns account deletion request status', async () => {
      const res = await fetch(`${baseUrl}/account/deletion-request`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.request.username, username);
      assert.strictEqual(body.request.status, 'requested');
    });

    await check('admin can list account deletion requests', async () => {
      const res = await fetch(`${baseUrl}/api/v1/admin/account-deletion-requests`, {
        headers: { Authorization: `Bearer ${adminSession.token}` }
      });
      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.requests.length, 1);
      assert.strictEqual(body.requests[0].username, username);
      assert.strictEqual(body.requests[0].status, 'requested');
    });

    await check('admin deletion request status update requires CSRF', async () => {
      const res = await fetch(`${baseUrl}/api/v1/admin/account-deletion-requests/${username}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminSession.token}`
        },
        body: JSON.stringify({ status: 'reviewing' })
      });
      assert.strictEqual(res.status, 403);
    });

    await check('admin can update account deletion request status', async () => {
      const res = await fetch(`${baseUrl}/api/v1/admin/account-deletion-requests/${username}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminSession.token}`,
          'X-CSRF-Token': adminSession.csrfToken
        },
        body: JSON.stringify({ status: 'reviewing' })
      });
      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.request.status, 'reviewing');
    });

    await check('signs out all local account sessions', async () => {
      const res = await fetch(`${baseUrl}/account/signout-all`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.token}`,
          'X-CSRF-Token': session.csrfToken
        }
      });
      assert.strictEqual(res.status, 200);
      const followUp = await fetch(`${baseUrl}/account/sessions`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(followUp.status, 401);
    });
  } finally {
    await closeServer(server);
  }
}

function getSetCookieValue(headers, cookieName) {
  const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const entry of list) {
    const first = entry.split(';')[0];
    const [name, ...rest] = first.split('=');
    if (name === cookieName) return decodeURIComponent(rest.join('='));
  }
  return null;
}

function getSetCookieAttributes(headers, cookieName) {
  const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const entry of list) {
    const [first, ...attrs] = entry.split(';').map(s => s.trim());
    const [name] = first.split('=');
    if (name === cookieName) return attrs.map(a => a.toLowerCase());
  }
  return null;
}

async function cookieAuthScenario() {
  console.log('server security - HttpOnly auth cookie');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-cookie-'));
  const { server, port } = await startServer({
    dataDir: tmpDir,
    tokenTtlMs: 60_000,
    rateLimit: { windowMs: 60000, max: 100 },
    enforceHttps: false,
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const username = 'cookieuser';
    const password = 'C00kieMonster!';

    await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });

    let session;
    let authCookie;
    await check('/login sets HttpOnly ctr_auth cookie', async () => {
      const res = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      assert.strictEqual(res.status, 200);
      session = await res.json();
      authCookie = getSetCookieValue(res.headers, 'ctr_auth');
      assert(authCookie, 'ctr_auth cookie set');
      assert.strictEqual(authCookie, session.token, 'cookie carries the session token');
      const attrs = getSetCookieAttributes(res.headers, 'ctr_auth');
      assert(attrs.includes('httponly'), 'HttpOnly flag set');
      assert(attrs.some(a => a === 'samesite=lax'), 'SameSite=Lax set');
      assert(attrs.some(a => a.startsWith('path=/')), 'Path=/ set');
    });

    await check('cookie auth grants access without Authorization header', async () => {
      const res = await fetch(`${baseUrl}/projects/cookieproj`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `ctr_auth=${authCookie}`,
          'X-CSRF-Token': session.csrfToken,
        },
        body: JSON.stringify({ data: { v: 1 } }),
      });
      assert.strictEqual(res.status, 200, 'cookie-authenticated write succeeds');
    });

    await check('cookie auth still requires CSRF token on writes', async () => {
      const res = await fetch(`${baseUrl}/projects/cookieproj`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `ctr_auth=${authCookie}`,
        },
        body: JSON.stringify({ data: { v: 2 } }),
      });
      assert.strictEqual(res.status, 403, 'missing CSRF rejected even with cookie');
    });

    await check('Authorization header still works during deprecation window', async () => {
      const res = await fetch(`${baseUrl}/projects/cookieproj`, {
        headers: {
          Authorization: `Bearer ${session.token}`,
        },
      });
      assert.strictEqual(res.status, 200, 'bearer header still accepted');
    });

    await check('/logout revokes session and clears cookie', async () => {
      const res = await fetch(`${baseUrl}/logout`, {
        method: 'POST',
        headers: {
          Cookie: `ctr_auth=${authCookie}`,
          'X-CSRF-Token': session.csrfToken,
        },
      });
      assert.strictEqual(res.status, 200);
      const cleared = getSetCookieAttributes(res.headers, 'ctr_auth');
      assert(cleared, 'cookie cleared on logout');
      assert(cleared.some(a => a === 'max-age=0'), 'cookie cleared with Max-Age=0');

      const followUp = await fetch(`${baseUrl}/projects/cookieproj`, {
        headers: { Cookie: `ctr_auth=${authCookie}` },
      });
      assert.strictEqual(followUp.status, 401, 'revoked session rejected');

      const headerFollowUp = await fetch(`${baseUrl}/projects/cookieproj`, {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      assert.strictEqual(headerFollowUp.status, 401, 'header path also rejected after logout');
    });
  } finally {
    await closeServer(server);
  }
}

async function wsTicketScenario() {
  console.log('server security - WebSocket ticket endpoint');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-wsticket-'));
  const { server, port, app } = await startServer({
    dataDir: tmpDir,
    tokenTtlMs: 60_000,
    rateLimit: { windowMs: 60000, max: 100 },
    enforceHttps: false,
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const username = 'wsuser';
    const password = 'WsTicket!42';

    await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const loginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const session = await loginRes.json();
    const authCookie = getSetCookieValue(loginRes.headers, 'ctr_auth');

    await check('/ws/ticket requires authentication', async () => {
      const res = await fetch(`${baseUrl}/ws/ticket`, { method: 'POST' });
      assert.strictEqual(res.status, 401);
    });

    await check('/ws/ticket requires CSRF token', async () => {
      const res = await fetch(`${baseUrl}/ws/ticket`, {
        method: 'POST',
        headers: { Cookie: `ctr_auth=${authCookie}` },
      });
      assert.strictEqual(res.status, 403);
    });

    let ticket;
    await check('/ws/ticket issues a short-lived ticket', async () => {
      const res = await fetch(`${baseUrl}/ws/ticket`, {
        method: 'POST',
        headers: {
          Cookie: `ctr_auth=${authCookie}`,
          'X-CSRF-Token': session.csrfToken,
        },
      });
      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert(body.ticket && /^[0-9a-f]+$/.test(body.ticket), 'ticket is hex-encoded');
      assert(body.expiresAt > Date.now(), 'ticket has future expiry');
      assert(body.expiresAt < Date.now() + 60_000, 'ticket TTL is short (< 60s)');
      ticket = body.ticket;
    });

    await check('upgrade validator accepts ticket subprotocol (single-use)', async () => {
      const validate = app.get('collabUpgradeValidator');
      assert(typeof validate === 'function', 'validator registered');
      const ok = await validate({
        headers: {
          origin: baseUrl,
          host: `127.0.0.1:${port}`,
          'sec-websocket-protocol': `ctr-collab, ticket.${ticket}`,
        },
      });
      assert.strictEqual(ok, true, 'first use accepted');
      const replay = await validate({
        headers: {
          origin: baseUrl,
          host: `127.0.0.1:${port}`,
          'sec-websocket-protocol': `ctr-collab, ticket.${ticket}`,
        },
      });
      assert.strictEqual(replay, false, 'ticket is single-use');
    });

    await check('upgrade validator rejects bogus ticket', async () => {
      const validate = app.get('collabUpgradeValidator');
      const ok = await validate({
        headers: {
          origin: baseUrl,
          host: `127.0.0.1:${port}`,
          'sec-websocket-protocol': 'ctr-collab, ticket.deadbeefdeadbeef',
        },
      });
      assert.strictEqual(ok, false);
    });

    await check('/ws/ticket caps outstanding tickets per session', async () => {
      const issued = [];
      for (let i = 0; i < 6; i += 1) {
        const res = await fetch(`${baseUrl}/ws/ticket`, {
          method: 'POST',
          headers: {
            Cookie: `ctr_auth=${authCookie}`,
            'X-CSRF-Token': session.csrfToken,
          },
        });
        assert.strictEqual(res.status, 200);
        const body = await res.json();
        issued.push(body.ticket);
      }

      const validate = app.get('collabUpgradeValidator');
      const oldest = await validate({
        headers: {
          origin: baseUrl,
          host: `127.0.0.1:${port}`,
          'sec-websocket-protocol': `ctr-collab, ticket.${issued[0]}`,
        },
      });
      const newest = await validate({
        headers: {
          origin: baseUrl,
          host: `127.0.0.1:${port}`,
          'sec-websocket-protocol': `ctr-collab, ticket.${issued.at(-1)}`,
        },
      });
      assert.strictEqual(oldest, false, 'oldest outstanding ticket was evicted');
      assert.strictEqual(newest, true, 'newer ticket remains usable');
    });
  } finally {
    await closeServer(server);
  }
}

async function hashForTest(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64);
  return `scrypt:${salt}:${Buffer.from(key).toString('hex')}`;
}

function jsonPost(url, body, headers = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
}

async function signupAndLogin(baseUrl, username, password) {
  const signup = await jsonPost(`${baseUrl}/signup`, { username, password });
  assert.strictEqual(signup.status, 201, `signup ${username}`);
  const login = await jsonPost(`${baseUrl}/login`, { username, password });
  assert.strictEqual(login.status, 200, `login ${username}`);
  return login.json();
}

function sessionHeaders(session) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${session.token}`,
    'X-CSRF-Token': session.csrfToken
  };
}

const SAMPLE_LIBRARY = {
  categories: ['bus'],
  components: [{ subtype: 'bus-main', label: 'Bus', icon: 'icons/components/Bus.svg', category: 'bus' }],
  icons: { 'icons/components/Bus.svg': 'icons/components/Bus.svg' }
};

async function storeIsolationScenario() {
  console.log('server security - username reservation and store isolation');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-stores-'));
  const adminPassword = 'AdminPass!123';
  await fs.writeFile(path.join(tmpDir, 'users.json'), JSON.stringify({
    store_admin: { password: await hashForTest(adminPassword), role: 'admin', createdAt: new Date().toISOString() }
  }));
  const { server, port } = await startServer({
    dataDir: tmpDir,
    tokenTtlMs: 60000,
    rateLimit: { windowMs: 60000, max: 200 },
    enforceHttps: false
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await check('rejects usernames that collide with server folders or Object.prototype', async () => {
      for (const username of ['libraries', 'LIBRARIES', 'Libraries', 'team-library-releases', '__proto__', 'constructor', 'toString']) {
        const res = await jsonPost(`${baseUrl}/signup`, { username, password: 'Reserved!123' });
        assert.strictEqual(res.status, 400, `signup of ${username} must be rejected`);
      }
      const users = JSON.parse(await fs.readFile(path.join(tmpDir, 'users.json'), 'utf-8'));
      assert.deepStrictEqual(Object.keys(users), ['store_admin']);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(users, '__proto__'), false);
    });

    const alice = await signupAndLogin(baseUrl, 'alice', 'AlicePass!123');

    await check('rejects a username that matches an existing one ignoring case', async () => {
      const res = await jsonPost(`${baseUrl}/signup`, { username: 'ALICE', password: 'Collide!123' });
      assert.strictEqual(res.status, 409);
    });

    await check('keeps libraries outside the per-user project namespace', async () => {
      const put = await fetch(`${baseUrl}/api/v1/library`, {
        method: 'PUT',
        headers: sessionHeaders(alice),
        body: JSON.stringify({ data: SAMPLE_LIBRARY })
      });
      assert.strictEqual(put.status, 200);
      const save = await fetch(`${baseUrl}/projects/plant`, {
        method: 'POST',
        headers: sessionHeaders(alice),
        body: JSON.stringify({ data: { secret: 'alice-project' } })
      });
      assert.strictEqual(save.status, 200);
      const libFiles = await fs.readdir(path.join(tmpDir, 'cloud-libraries.d', 'alice'));
      assert.strictEqual(libFiles.length, 1);
      await assert.rejects(fs.access(path.join(tmpDir, 'libraries')), { code: 'ENOENT' });
    });

    const bob = await signupAndLogin(baseUrl, 'bob', 'BobPass!1234');

    await check("one user's project route cannot reach another user's library or project", async () => {
      const headers = { Authorization: `Bearer ${bob.token}` };
      assert.strictEqual((await fetch(`${baseUrl}/projects/alice`, { headers })).status, 404);
      assert.strictEqual((await fetch(`${baseUrl}/projects/plant`, { headers })).status, 404);
      assert.strictEqual((await fetch(`${baseUrl}/api/v1/library`, { headers })).status, 404);
      const aliceLib = await fetch(`${baseUrl}/api/v1/library`, { headers: { Authorization: `Bearer ${alice.token}` } });
      assert.strictEqual(aliceLib.status, 200);
      assert.deepStrictEqual((await aliceLib.json()).data, SAMPLE_LIBRARY);
    });

    const admin = (await (await jsonPost(`${baseUrl}/login`, { username: 'store_admin', password: adminPassword })).json());

    await check('admin role change cannot target __proto__ or constructor', async () => {
      for (const target of ['__proto__', 'constructor']) {
        const res = await fetch(`${baseUrl}/api/v1/admin/users/${target}/role`, {
          method: 'PATCH',
          headers: sessionHeaders(admin),
          body: JSON.stringify({ role: 'admin' })
        });
        assert.strictEqual(res.status, 404, `PATCH ${target}`);
      }
      assert.strictEqual(({}).role, undefined, 'Object.prototype was not polluted');
      const relogin = await (await jsonPost(`${baseUrl}/login`, { username: 'bob', password: 'BobPass!1234' })).json();
      assert.strictEqual(relogin.role, 'engineer');
    });

    await check('login with __proto__ as the username is rejected', async () => {
      const res = await jsonPost(`${baseUrl}/login`, { username: '__proto__', password: 'anything-at-all' });
      assert.strictEqual(res.status, 401);
    });
  } finally {
    await closeServer(server);
  }
}

async function legacyLibraryMigrationScenario() {
  console.log('server security - legacy cloud library migration');
  const libraryFile = `${JSON.stringify(SAMPLE_LIBRARY, null, 2)}\n`;

  {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-libmigrate-'));
    const password = 'Migrate!1234';
    await fs.writeFile(path.join(tmpDir, 'users.json'), JSON.stringify({
      carol: { password: await hashForTest(password), createdAt: new Date().toISOString() }
    }));
    await fs.mkdir(path.join(tmpDir, 'libraries', 'carol'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'libraries', 'carol', '1700000000000.json'), libraryFile);
    await fs.mkdir(path.join(tmpDir, 'libraries', 'ghost'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'libraries', 'ghost', '1700000000000.json'), libraryFile);

    const { server, port } = await startServer({ dataDir: tmpDir, rateLimit: { windowMs: 60000, max: 100 }, enforceHttps: false });
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      await check('moves libraries of existing accounts to the new store', async () => {
        const login = await (await jsonPost(`${baseUrl}/login`, { username: 'carol', password })).json();
        const res = await fetch(`${baseUrl}/api/v1/library`, { headers: { Authorization: `Bearer ${login.token}` } });
        assert.strictEqual(res.status, 200);
        assert.strictEqual((await res.json()).version, '1700000000000');
        await assert.rejects(fs.access(path.join(tmpDir, 'libraries', 'carol')), { code: 'ENOENT' });
      });
      await check('leaves folders that belong to no account in place', async () => {
        await fs.access(path.join(tmpDir, 'libraries', 'ghost', '1700000000000.json'));
        await assert.rejects(fs.access(path.join(tmpDir, 'cloud-libraries.d', 'ghost')), { code: 'ENOENT' });
      });
    } finally {
      await closeServer(server);
    }
  }

  {
    // An account named "libraries" from before names were reserved could
    // have written anything under dataDir/libraries, so nothing is moved and
    // that account cannot use those folders as projects.
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-libmigrate-conflict-'));
    const password = 'Conflict!1234';
    await fs.writeFile(path.join(tmpDir, 'users.json'), JSON.stringify({
      dana: { password: await hashForTest(password), createdAt: new Date().toISOString() },
      libraries: { password: await hashForTest(password), createdAt: new Date().toISOString() }
    }));
    await fs.mkdir(path.join(tmpDir, 'libraries', 'dana'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'libraries', 'dana', '1700000000000.json'), libraryFile);

    const originalWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args.join(' '));
    let started;
    try {
      started = await startServer({ dataDir: tmpDir, rateLimit: { windowMs: 60000, max: 100 }, enforceHttps: false });
    } finally {
      console.warn = originalWarn;
    }
    const baseUrl = `http://127.0.0.1:${started.port}`;
    try {
      await check('does not migrate when an account named "libraries" exists', async () => {
        await fs.access(path.join(tmpDir, 'libraries', 'dana', '1700000000000.json'));
        await assert.rejects(fs.access(path.join(tmpDir, 'cloud-libraries.d', 'dana')), { code: 'ENOENT' });
        assert(warnings.some(line => line.includes('Not migrating')), 'operator is warned');
      });
      await check('a legacy "libraries" account cannot read other users\' libraries as projects', async () => {
        const login = await (await jsonPost(`${baseUrl}/login`, { username: 'libraries', password })).json();
        const headers = { Authorization: `Bearer ${login.token}` };
        const res = await fetch(`${baseUrl}/projects/dana`, { headers });
        assert.strictEqual(res.status, 400);
        const write = await fetch(`${baseUrl}/projects/dana`, {
          method: 'POST',
          headers: sessionHeaders(login),
          body: JSON.stringify({ data: { planted: true } })
        });
        assert.strictEqual(write.status, 400);
        const stored = JSON.parse(await fs.readFile(path.join(tmpDir, 'libraries', 'dana', '1700000000000.json'), 'utf-8'));
        assert.deepStrictEqual(stored, SAMPLE_LIBRARY);
      });
    } finally {
      await closeServer(started.server);
    }
  }
}

async function forwardedForScenario() {
  console.log('server security - rate limits ignore spoofed X-Forwarded-For');
  {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-xff-'));
    const { server, port } = await startServer({
      dataDir: tmpDir,
      rateLimit: { windowMs: 60000, max: 100 },
      enforceHttps: false
    });
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      await check('default settings key the auth limiter on the socket address', async () => {
        const statuses = [];
        for (let i = 0; i < 22; i += 1) {
          // A fresh username each time keeps the per-account lockout out of it.
          const res = await jsonPost(`${baseUrl}/login`, { username: `probe${i}`, password: 'wrong-password' }, {
            'X-Forwarded-For': `198.51.100.${i + 1}`
          });
          statuses.push(res.status);
        }
        assert.deepStrictEqual(statuses.slice(0, 20), Array(20).fill(401));
        assert.deepStrictEqual(statuses.slice(20), [429, 429]);
      });
    } finally {
      await closeServer(server);
    }
  }

  {
    // With enforceHttps and no TRUST_PROXY, exactly one proxy hop is trusted:
    // the address that proxy appends (rightmost) is the key, and whatever the
    // client put in front of it is ignored.
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-xff-https-'));
    const { server, port } = await startServer({
      dataDir: tmpDir,
      rateLimit: { windowMs: 60000, max: 100 },
      enforceHttps: true,
      httpsRedirectHost: 'app.example.test'
    });
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      await check('enforceHttps trusts one proxy hop, not the whole header', async () => {
        const statuses = [];
        for (let i = 0; i < 22; i += 1) {
          const res = await jsonPost(`${baseUrl}/login`, { username: `hop${i}`, password: 'wrong-password' }, {
            'X-Forwarded-For': `198.51.100.${i + 1}, 203.0.113.9`,
            'X-Forwarded-Proto': 'https'
          });
          statuses.push(res.status);
        }
        assert.deepStrictEqual(statuses.slice(0, 20), Array(20).fill(401));
        assert.deepStrictEqual(statuses.slice(20), [429, 429]);
      });
    } finally {
      await closeServer(server);
    }
  }
}

async function loginLockoutScenario() {
  console.log('server security - per-account login lockout');
  const password = 'Lockout!1234';
  // The per-IP auth limiter allows 20 requests per window, so the checks are
  // split across two servers to stay under it.
  async function withServer(fn) {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-lockout-'));
    const { server, port } = await startServer({
      dataDir: tmpDir,
      rateLimit: { windowMs: 60000, max: 100 },
      loginLockout: { maxFailures: 3, windowMs: 800 },
      enforceHttps: false
    });
    try {
      await fn(`http://127.0.0.1:${port}`);
    } finally {
      await closeServer(server);
    }
  }

  await withServer(async baseUrl => {
    await jsonPost(`${baseUrl}/signup`, { username: 'erin', password });

    await check('locks an address out of an account after repeated failures, even for the right password', async () => {
      for (let i = 0; i < 3; i += 1) {
        const res = await jsonPost(`${baseUrl}/login`, { username: 'erin', password: 'wrong-password' });
        assert.strictEqual(res.status, 401);
      }
      const locked = await jsonPost(`${baseUrl}/login`, { username: 'erin', password });
      assert.strictEqual(locked.status, 429);
      assert(Number(locked.headers.get('retry-after')) >= 1);
      const variant = await jsonPost(`${baseUrl}/login`, { username: 'ERIN', password });
      assert.strictEqual(variant.status, 429, 'case variants share the counter');
    });

    await check('unknown usernames lock the same way (no account enumeration)', async () => {
      const statuses = [];
      for (let i = 0; i < 4; i += 1) {
        statuses.push((await jsonPost(`${baseUrl}/login`, { username: 'nobody', password: 'wrong-password' })).status);
      }
      assert.deepStrictEqual(statuses, [401, 401, 401, 429]);
    });

    await check('the lockout ends when its window passes', async () => {
      await new Promise(resolve => setTimeout(resolve, 900));
      const res = await jsonPost(`${baseUrl}/login`, { username: 'erin', password });
      assert.strictEqual(res.status, 200);
    });
  });

  await withServer(async baseUrl => {
    await jsonPost(`${baseUrl}/signup`, { username: 'frank', password });

    await check('parallel attempts cannot exceed the per-account limit', async () => {
      const results = await Promise.all(Array.from({ length: 8 }, () =>
        jsonPost(`${baseUrl}/login`, { username: 'racer', password: 'wrong-password' })));
      const statuses = results.map(res => res.status).sort();
      assert.deepStrictEqual(statuses, [401, 401, 401, 429, 429, 429, 429, 429]);
    });

    await check('a successful login resets the failure count', async () => {
      for (let round = 0; round < 2; round += 1) {
        for (let i = 0; i < 2; i += 1) {
          assert.strictEqual((await jsonPost(`${baseUrl}/login`, { username: 'frank', password: 'nope-nope' })).status, 401);
        }
        assert.strictEqual((await jsonPost(`${baseUrl}/login`, { username: 'frank', password })).status, 200);
      }
    });
  });
}

async function withTestServer(options, fn) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-harden-'));
  const { server, port } = await startServer({
    dataDir: tmpDir,
    rateLimit: { windowMs: 60000, max: 100 },
    enforceHttps: false,
    ...options
  });
  try {
    await fn(`http://127.0.0.1:${port}`, tmpDir);
  } finally {
    await closeServer(server);
  }
}

async function apiV1CsrfScenario() {
  console.log('server security - /api/v1 CSRF for cookie sessions');
  await withTestServer({}, async baseUrl => {
    const session = await signupAndLogin(baseUrl, 'apiuser', 'ApiUser!1234');
    const cookie = `ctr_auth=${session.token}`;
    const studyUrl = `${baseUrl}/api/v1/projects/nope/studies/short-circuit`;

    await check('cookie-only POST to /api/v1 without x-csrf-token is rejected', async () => {
      const res = await fetch(studyUrl, { method: 'POST', headers: { Cookie: cookie } });
      assert.strictEqual(res.status, 403);
    });

    await check('cookie POST to /api/v1 with the session CSRF token passes the check', async () => {
      const res = await fetch(studyUrl, {
        method: 'POST',
        headers: { Cookie: cookie, 'X-CSRF-Token': session.csrfToken }
      });
      assert.strictEqual(res.status, 404, 'reaches the route (project does not exist)');
    });

    await check('Bearer-only POST to /api/v1 stays exempt for scripts', async () => {
      const res = await fetch(studyUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(res.status, 404);
    });

    await check('cookie GET on /api/v1 needs no CSRF token', async () => {
      const res = await fetch(`${baseUrl}/api/v1/projects/nope/cables`, { headers: { Cookie: cookie } });
      assert.strictEqual(res.status, 404);
    });

    await check('a cookie takes precedence, so adding a Bearer header does not skip CSRF', async () => {
      const res = await fetch(studyUrl, {
        method: 'POST',
        headers: { Cookie: cookie, Authorization: `Bearer ${session.token}` }
      });
      assert.strictEqual(res.status, 403);
    });
  });
}

async function copilotLimitScenario() {
  console.log('server security - AI Copilot per-user and daily limits');
  const savedKey = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    await withTestServer({ copilot: { userLimitPerHour: 2, dailyLimit: 3 } }, async baseUrl => {
      const first = await signupAndLogin(baseUrl, 'copilot_one', 'Copilot!1234');
      const second = await signupAndLogin(baseUrl, 'copilot_two', 'Copilot!5678');
      const ask = (session, body = { query: 'How many trays?' }) =>
        jsonPost(`${baseUrl}/api/copilot`, body, sessionHeaders(session));

      await check('requests within the limits reach the handler', async () => {
        assert.strictEqual((await ask(first)).status, 503, 'no API key configured');
        assert.strictEqual((await ask(first)).status, 503);
      });

      await check('an account over its hourly limit gets 429', async () => {
        const res = await ask(first);
        assert.strictEqual(res.status, 429);
        assert(res.headers.get('retry-after'));
      });

      await check('malformed queries are rejected before counting', async () => {
        assert.strictEqual((await ask(second, { query: '' })).status, 400);
      });

      await check('the server-wide daily cap applies across accounts', async () => {
        assert.strictEqual((await ask(second)).status, 503, 'third counted request is allowed');
        const res = await ask(second);
        assert.strictEqual(res.status, 429);
        assert.match((await res.json()).error, /daily limit/);
      });
    });
  } finally {
    if (savedKey !== undefined) process.env.ANTHROPIC_API_KEY = savedKey;
  }
}

async function versionPruningScenario() {
  console.log('server security - saved version pruning');
  await withTestServer({ maxSavedVersions: 3 }, async (baseUrl, tmpDir) => {
    const session = await signupAndLogin(baseUrl, 'pruner', 'Pruner!12345');

    await check('keeps only the newest N project versions and still loads the latest', async () => {
      let baseVersion;
      const written = [];
      for (let i = 1; i <= 5; i += 1) {
        const res = await jsonPost(`${baseUrl}/projects/pruned`, { data: { rev: i }, baseVersion }, sessionHeaders(session));
        assert.strictEqual(res.status, 200);
        baseVersion = (await res.json()).version;
        written.push(`${baseVersion}.json`);
      }
      const files = (await fs.readdir(path.join(tmpDir, 'pruner', 'pruned'))).sort();
      assert.deepStrictEqual(files, written.slice(-3).sort());
      const res = await fetch(`${baseUrl}/projects/pruned`, { headers: sessionHeaders(session) });
      const body = await res.json();
      assert.strictEqual(body.version, baseVersion);
      assert.deepStrictEqual(body.data, { rev: 5 });
    });

    await check('keeps only the newest N cloud library versions', async () => {
      for (let i = 1; i <= 5; i += 1) {
        const data = {
          ...SAMPLE_LIBRARY,
          components: [{ ...SAMPLE_LIBRARY.components[0], label: `Bus ${i}` }]
        };
        const res = await fetch(`${baseUrl}/api/v1/library`, {
          method: 'PUT',
          headers: sessionHeaders(session),
          body: JSON.stringify({ data })
        });
        assert.strictEqual(res.status, 200);
      }
      const libDir = path.join(tmpDir, 'cloud-libraries.d', 'pruner');
      assert.strictEqual((await fs.readdir(libDir)).length, 3);
      const res = await fetch(`${baseUrl}/api/v1/library`, { headers: sessionHeaders(session) });
      const body = await res.json();
      assert.strictEqual(body.data.components[0].label, 'Bus 5');
    });
  });
}

async function webSocketPayloadScenario() {
  console.log('server security - collaboration WebSocket payload limit');
  await check('the collaboration WebSocketServer sets maxPayload to the message limit', async () => {
    const wss = createCollaborationWebSocketServer(WebSocketServer);
    try {
      // A project that may be saved (10 MB by default) may also be shared.
      assert.strictEqual(COLLAB_MAX_MESSAGE_BYTES, 10 * 1024 * 1024 + 64 * 1024);
      assert.strictEqual(wss.options.maxPayload, COLLAB_MAX_MESSAGE_BYTES);
    } finally {
      wss.close();
    }
  });
}

async function localSignupScenario() {
  console.log('server security - local sign-up beside SSO');
  const saved = { issuer: process.env.OIDC_ISSUER, clientId: process.env.OIDC_CLIENT_ID, allow: process.env.ALLOW_LOCAL_SIGNUP };
  delete process.env.ALLOW_LOCAL_SIGNUP;
  try {
    process.env.OIDC_ISSUER = 'https://idp.invalid';
    process.env.OIDC_CLIENT_ID = 'ctr-test';

    await withTestServer({}, async baseUrl => {
      await check('local sign-up is closed by default when SSO is configured', async () => {
        const res = await jsonPost(`${baseUrl}/signup`, { username: 'walkin', password: 'WalkIn!12345' });
        assert.strictEqual(res.status, 403);
        const status = await (await fetch(`${baseUrl}/auth/oidc/status`)).json();
        assert.deepStrictEqual(status, { configured: true, localSignup: false });
      });
    });

    await withTestServer({ allowLocalSignup: true }, async (baseUrl, tmpDir) => {
      await check('when re-opened beside SSO, local sign-up gets the SSO role', async () => {
        const session = await signupAndLogin(baseUrl, 'walkin', 'WalkIn!12345');
        assert.strictEqual(session.role, 'reviewer');
        const users = JSON.parse(await fs.readFile(path.join(tmpDir, 'users.json'), 'utf-8'));
        assert.strictEqual(users.walkin.role, 'reviewer');
      });
    });

    delete process.env.OIDC_ISSUER;
    delete process.env.OIDC_CLIENT_ID;
    await withTestServer({}, async baseUrl => {
      await check('without SSO, local sign-up stays open with the engineer role', async () => {
        const session = await signupAndLogin(baseUrl, 'local', 'LocalUser!123');
        assert.strictEqual(session.role, 'engineer');
      });
    });

    process.env.ALLOW_LOCAL_SIGNUP = 'false';
    await withTestServer({}, async baseUrl => {
      await check('ALLOW_LOCAL_SIGNUP=false closes local sign-up', async () => {
        const res = await jsonPost(`${baseUrl}/signup`, { username: 'closed', password: 'Closed!12345' });
        assert.strictEqual(res.status, 403);
      });
    });
  } finally {
    for (const [key, value] of [['OIDC_ISSUER', saved.issuer], ['OIDC_CLIENT_ID', saved.clientId], ['ALLOW_LOCAL_SIGNUP', saved.allow]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function authHardeningScenario() {
  console.log('server security - login timing, legacy passwords, reset and SSO redirect');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-authhard-'));
  await fs.writeFile(path.join(tmpDir, 'users.json'), JSON.stringify({
    legacy: { password: 'PlainText!123', createdAt: new Date().toISOString() },
    hashed: { password: await hashForTest('Hashed!12345'), createdAt: new Date().toISOString() }
  }));
  const { server, port } = await startServer({
    dataDir: tmpDir,
    rateLimit: { windowMs: 60000, max: 100 },
    enforceHttps: false
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await check('legacy plaintext records still sign in and are upgraded to scrypt', async () => {
      assert.strictEqual((await jsonPost(`${baseUrl}/login`, { username: 'legacy', password: 'PlainText!12' })).status, 401);
      assert.strictEqual((await jsonPost(`${baseUrl}/login`, { username: 'legacy', password: 'PlainText!123' })).status, 200);
      const users = JSON.parse(await fs.readFile(path.join(tmpDir, 'users.json'), 'utf-8'));
      assert(users.legacy.password.startsWith('scrypt:'));
    });

    await check('a sign-in for an unknown account still runs a password hash', async () => {
      async function timed(username) {
        const startedAt = process.hrtime.bigint();
        const res = await jsonPost(`${baseUrl}/login`, { username, password: 'wrong-password' });
        assert.strictEqual(res.status, 401);
        return Number(process.hrtime.bigint() - startedAt) / 1e6;
      }
      await timed('ghost_warmup');
      const known = [];
      const unknown = [];
      for (let i = 0; i < 3; i += 1) {
        known.push(await timed('hashed'));
        unknown.push(await timed(`ghost_${i}`));
      }
      const median = values => values.sort((a, b) => a - b)[1];
      assert(median(unknown) >= median(known) * 0.4,
        `unknown ${median(unknown).toFixed(1)} ms vs known ${median(known).toFixed(1)} ms`);
    });

    await check('forgot-password gives the same honest reply whether or not the account exists', async () => {
      const known = await (await jsonPost(`${baseUrl}/forgot-password`, { username: 'hashed' })).json();
      const unknown = await (await jsonPost(`${baseUrl}/forgot-password`, { username: 'nobody' })).json();
      assert.deepStrictEqual(known, unknown);
      assert.match(known.message, /does not send reset tokens/);
    });
  } finally {
    await closeServer(server);
  }

  const saved = { issuer: process.env.OIDC_ISSUER, clientId: process.env.OIDC_CLIENT_ID, redirect: process.env.OIDC_REDIRECT_URI };
  process.env.OIDC_ISSUER = 'https://idp.invalid';
  process.env.OIDC_CLIENT_ID = 'ctr-test';
  delete process.env.OIDC_REDIRECT_URI;
  try {
    await withTestServer({ enforceHttps: true }, async baseUrl => {
      await check('SSO will not build redirect_uri from the Host header under HTTPS enforcement', async () => {
        const res = await fetch(`${baseUrl}/auth/oidc/login`, {
          headers: { 'X-Forwarded-Proto': 'https', Host: 'attacker.example' },
          redirect: 'manual'
        });
        assert.strictEqual(res.status, 503);
      });
    });
  } finally {
    for (const [key, value] of [['OIDC_ISSUER', saved.issuer], ['OIDC_CLIENT_ID', saved.clientId], ['OIDC_REDIRECT_URI', saved.redirect]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

(async () => {
  await authScenario();
  await rateLimitScenario();
  await sessionRefreshScenario();
  await passwordChangeScenario();
  await accountLifecycleScenario();
  await httpsRedirectScenario();
  await cookieAuthScenario();
  await wsTicketScenario();
  await storeIsolationScenario();
  await legacyLibraryMigrationScenario();
  await forwardedForScenario();
  await loginLockoutScenario();
  await apiV1CsrfScenario();
  await copilotLimitScenario();
  await versionPruningScenario();
  await webSocketPayloadScenario();
  await localSignupScenario();
  await authHardeningScenario();
})();
