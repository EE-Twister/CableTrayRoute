import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

const PASSWORD = 'Sup3rSecret!';

async function startServer(options) {
  const app = await createApp({
    enforceHttps: false,
    rateLimit: { windowMs: 60000, max: 1000 },
    ...options
  });
  return new Promise(resolve => {
    const server = app.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

async function closeServer(server) {
  await new Promise(resolve => server.close(resolve));
}

async function signupAndLogin(baseUrl, username) {
  const headers = { 'Content-Type': 'application/json' };
  const body = JSON.stringify({ username, password: PASSWORD });
  const signup = await fetch(`${baseUrl}/signup`, { method: 'POST', headers, body });
  assert.equal(signup.status, 201);
  const login = await fetch(`${baseUrl}/login`, { method: 'POST', headers, body });
  assert.equal(login.status, 200);
  return login.json();
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

describe('static files never expose the data folder', () => {
  let root;
  let server;
  let baseUrl;

  before(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-static-data-'));
    const staticRoot = path.join(root, 'site');
    const dataDir = path.join(staticRoot, 'server_data');
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(path.join(staticRoot, 'hello.txt'), 'hello\n');
    // A second spelling of the data folder, as a case-insensitive filesystem
    // (macOS, Windows) provides for free: /SERVER_DATA/ opens /server_data/.
    await fs.symlink('server_data', path.join(staticRoot, 'SERVER_DATA'));
    // A link inside the static root to a data folder kept outside it.
    const outsideDataDir = path.join(root, 'outside-data');
    await fs.mkdir(outsideDataDir);
    await fs.writeFile(path.join(outsideDataDir, 'users.json'), '{"secret":true}\n');
    ({ server, baseUrl } = await startServer({ staticRoot, dataDir }));
    await signupAndLogin(baseUrl, 'alice');
  });

  after(async () => {
    await closeServer(server);
    await fs.rm(root, { recursive: true, force: true });
  });

  it('still serves ordinary static files', async () => {
    const res = await fetch(`${baseUrl}/hello.txt`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'hello\n');
  });

  it('refuses the data folder under its own name', async () => {
    for (const file of ['sessions.json', 'users.json']) {
      const res = await fetch(`${baseUrl}/server_data/${file}`);
      assert.equal(res.status, 404, file);
    }
  });

  it('refuses the data folder under another spelling that resolves to it', async () => {
    for (const file of ['sessions.json', 'users.json']) {
      const res = await fetch(`${baseUrl}/SERVER_DATA/${file}`);
      assert.equal(res.status, 404, file);
      assert.doesNotMatch(await res.text(), /scrypt|csrfToken/);
    }
  });

  it('refuses trailing-dot and short-name spellings of the data folder', async () => {
    for (const urlPath of ['/server_data./users.json', '/server_data%20/users.json', '/SERVER~1/users.json']) {
      const res = await fetch(`${baseUrl}${urlPath}`);
      assert.equal(res.status, 404, urlPath);
    }
  });
});

describe('a symlink in the static root to a data folder outside it', () => {
  it('is refused', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-static-link-'));
    const staticRoot = path.join(root, 'site');
    const dataDir = path.join(root, 'data');
    await fs.mkdir(staticRoot, { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.symlink(dataDir, path.join(staticRoot, 'backup'));
    const { server, baseUrl } = await startServer({ staticRoot, dataDir });
    try {
      await signupAndLogin(baseUrl, 'bob');
      const res = await fetch(`${baseUrl}/backup/users.json`);
      assert.equal(res.status, 404);
    } finally {
      await closeServer(server);
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('sessions.json stores no bearer tokens', () => {
  it('keys sessions by the token digest and still accepts the token', async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-session-hash-'));
    const { server, baseUrl } = await startServer({ dataDir });
    try {
      const session = await signupAndLogin(baseUrl, 'carol');
      const raw = await fs.readFile(path.join(dataDir, 'sessions.json'), 'utf-8');
      assert.equal(raw.includes(session.token), false);
      assert.ok(JSON.parse(raw)[`sha256:${sha256Hex(session.token)}`]);

      const res = await fetch(`${baseUrl}/account/sessions`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.equal(res.status, 200);
      const { sessions } = await res.json();
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].current, true);
      assert.equal(sessions[0].id, sha256Hex(session.token).slice(0, 12));

      const logout = await fetch(`${baseUrl}/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.token}`, 'X-CSRF-Token': session.csrfToken }
      });
      assert.ok(logout.status < 300, `logout status ${logout.status}`);
      const after = JSON.parse(await fs.readFile(path.join(dataDir, 'sessions.json'), 'utf-8'));
      assert.deepEqual(Object.keys(after), []);
    } finally {
      await closeServer(server);
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it('hashes raw-token keys left by older versions and keeps those sessions valid', async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-session-migrate-'));
    let first = await startServer({ dataDir });
    let session;
    try {
      session = await signupAndLogin(first.baseUrl, 'dave');
    } finally {
      await closeServer(first.server);
    }
    // Rewrite the file the way older versions stored it: keyed by the token.
    const sessionsFile = path.join(dataDir, 'sessions.json');
    const stored = JSON.parse(await fs.readFile(sessionsFile, 'utf-8'));
    const record = Object.values(stored)[0];
    await fs.writeFile(sessionsFile, JSON.stringify({ [session.token]: record }, null, 2));

    first = await startServer({ dataDir });
    try {
      const raw = await fs.readFile(sessionsFile, 'utf-8');
      assert.equal(raw.includes(session.token), false);
      const res = await fetch(`${first.baseUrl}/account/sessions`, {
        headers: { Authorization: `Bearer ${session.token}` }
      });
      assert.equal(res.status, 200);
    } finally {
      await closeServer(first.server);
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });
});
