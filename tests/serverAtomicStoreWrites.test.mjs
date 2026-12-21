import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

const PASSWORD = 'Sup3rSecret!';

async function startServer(dataDir) {
  const app = await createApp({
    dataDir,
    enforceHttps: false,
    tokenTtlMs: 3600000,
    rateLimit: { windowMs: 60000, max: 100000 }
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
  await fetch(`${baseUrl}/signup`, { method: 'POST', headers, body });
  const res = await fetch(`${baseUrl}/login`, { method: 'POST', headers, body });
  assert.equal(res.status, 200);
  const { token, csrfToken } = await res.json();
  return {
    Authorization: `Bearer ${token}`,
    'X-CSRF-Token': csrfToken,
    'Content-Type': 'application/json'
  };
}

async function withDataDir(prefix, fn) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dataDir);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

async function listTempFiles(dir) {
  const names = await fs.readdir(dir, { recursive: true });
  return names.filter(name => name.endsWith('.tmp'));
}

describe('store files are written whole', () => {
  it('keeps snapshots.json valid under concurrent link creation and opening', async () => {
    await withDataDir('ctr-atomic-snapshots-', async dataDir => {
      const { server, baseUrl } = await startServer(dataDir);
      try {
        const headers = await signupAndLogin(baseUrl, 'eng');
        const save = await fetch(`${baseUrl}/projects/p`, {
          method: 'POST', headers, body: JSON.stringify({ data: { x: 1 } })
        });
        assert.equal(save.status, 200);
        const tokens = [];
        for (let round = 0; round < 8; round += 1) {
          const requests = [];
          for (let i = 0; i < 40; i += 1) {
            requests.push(fetch(`${baseUrl}/projects/p/snapshots`, { method: 'POST', headers, body: '{}' })
              .then(res => res.json())
              .then(body => tokens.push(body.token)));
          }
          for (const token of tokens.slice(-40)) requests.push(fetch(`${baseUrl}/shared/${token}`));
          await Promise.all(requests);
          const text = await fs.readFile(path.join(dataDir, 'snapshots.json'), 'utf-8');
          assert.doesNotThrow(() => JSON.parse(text), `snapshots.json corrupt after round ${round}`);
        }
        assert.deepEqual(await listTempFiles(dataDir), []);
      } finally {
        await closeServer(server);
      }
      // Every link created survives a restart.
      const restarted = await startServer(dataDir);
      try {
        const stored = JSON.parse(await fs.readFile(path.join(dataDir, 'snapshots.json'), 'utf-8'));
        assert.equal(stored.length, 8 * 40);
      } finally {
        await closeServer(restarted.server);
      }
    });
  });

  it('writes new store files readable by the owner only', { skip: process.platform === 'win32' }, async () => {
    await withDataDir('ctr-atomic-mode-', async dataDir => {
      const { server, baseUrl } = await startServer(dataDir);
      try {
        await signupAndLogin(baseUrl, 'eng');
        for (const name of ['users.json', 'sessions.json', 'snapshots.json', 'library-shares.json']) {
          const { mode } = await fs.stat(path.join(dataDir, name));
          assert.equal(mode & 0o777, 0o600, name);
        }
      } finally {
        await closeServer(server);
      }
    });
  });

  it('does not rewrite snapshots.json on every open of a link', async () => {
    await withDataDir('ctr-atomic-touch-', async dataDir => {
      const { server, baseUrl } = await startServer(dataDir);
      try {
        const headers = await signupAndLogin(baseUrl, 'eng');
        await fetch(`${baseUrl}/projects/p`, { method: 'POST', headers, body: JSON.stringify({ data: { x: 1 } }) });
        const created = await (await fetch(`${baseUrl}/projects/p/snapshots`, {
          method: 'POST', headers, body: '{}'
        })).json();
        const file = path.join(dataDir, 'snapshots.json');
        assert.equal((await fetch(`${baseUrl}/shared/${created.token}`)).status, 200);
        const afterFirst = await fs.readFile(file, 'utf-8');
        assert.ok(JSON.parse(afterFirst)[0].lastAccessAt, 'first open is recorded');
        await new Promise(resolve => setTimeout(resolve, 5));
        assert.equal((await fetch(`${baseUrl}/shared/${created.token}`)).status, 200);
        assert.equal(await fs.readFile(file, 'utf-8'), afterFirst);
      } finally {
        await closeServer(server);
      }
    });
  });

  it('keeps every account deletion request filed at the same time', async () => {
    await withDataDir('ctr-atomic-deletion-', async dataDir => {
      const { server, baseUrl } = await startServer(dataDir);
      try {
        // Sign-up and sign-in share a limit of 20 requests per address.
        const names = Array.from({ length: 8 }, (_, i) => `user${i}`);
        const sessions = [];
        for (const name of names) sessions.push(await signupAndLogin(baseUrl, name));
        const responses = await Promise.all(sessions.map(headers => fetch(`${baseUrl}/account/deletion-request`, {
          method: 'POST', headers, body: JSON.stringify({ confirmation: 'DELETE' })
        })));
        for (const res of responses) assert.equal(res.status, 201);
        const stored = JSON.parse(await fs.readFile(path.join(dataDir, 'account-deletion-requests.json'), 'utf-8'));
        assert.deepEqual(Object.keys(stored).sort(), [...names].sort());
      } finally {
        await closeServer(server);
      }
    });
  });
});

describe('unreadable store files', () => {
  it('serves the previous project version when the newest file is truncated', async () => {
    await withDataDir('ctr-atomic-version-', async dataDir => {
      let { server, baseUrl } = await startServer(dataDir);
      let version;
      try {
        const headers = await signupAndLogin(baseUrl, 'eng');
        const res = await fetch(`${baseUrl}/projects/p`, {
          method: 'POST', headers, body: JSON.stringify({ data: { x: 1 } })
        });
        version = (await res.json()).version;
      } finally {
        await closeServer(server);
      }
      // A crash or a full disk while the next version was written.
      await fs.writeFile(path.join(dataDir, 'eng', 'p', `${Number(version) + 1}.json`), '{\n  "x": ');

      ({ server, baseUrl } = await startServer(dataDir));
      try {
        const headers = await signupAndLogin(baseUrl, 'eng');
        const get = await fetch(`${baseUrl}/projects/p`, { headers });
        assert.equal(get.status, 200);
        assert.deepEqual(await get.json(), { version, data: { x: 1 } });

        const save = await fetch(`${baseUrl}/projects/p`, {
          method: 'POST', headers, body: JSON.stringify({ baseVersion: version, data: { x: 2 } })
        });
        assert.equal(save.status, 200);
        const reread = await fetch(`${baseUrl}/projects/p`, { headers });
        assert.deepEqual((await reread.json()).data, { x: 2 });
      } finally {
        await closeServer(server);
      }
    });
  });

  it('starts with no sessions, snapshots or shares when those files are corrupt', async () => {
    await withDataDir('ctr-atomic-corrupt-', async dataDir => {
      for (const name of ['sessions.json', 'snapshots.json', 'library-shares.json']) {
        await fs.writeFile(path.join(dataDir, name), '{"truncated": ');
      }
      const { server, baseUrl } = await startServer(dataDir);
      try {
        await signupAndLogin(baseUrl, 'eng');
        for (const name of ['sessions.json', 'snapshots.json', 'library-shares.json']) {
          const text = await fs.readFile(path.join(dataDir, name), 'utf-8');
          assert.doesNotThrow(() => JSON.parse(text), name);
        }
        const files = await fs.readdir(dataDir);
        for (const name of ['sessions.json', 'snapshots.json', 'library-shares.json']) {
          assert.ok(files.some(file => file.startsWith(`${name}.corrupt-`)), `${name} kept aside`);
        }
      } finally {
        await closeServer(server);
      }
    });
  });

  it('refuses to start, keeping users.json, when it is corrupt', async () => {
    await withDataDir('ctr-atomic-users-', async dataDir => {
      const usersFile = path.join(dataDir, 'users.json');
      await fs.writeFile(usersFile, '{"alice": {"password": ');
      await assert.rejects(
        createApp({ dataDir, enforceHttps: false }),
        err => /users\.json is not valid JSON/.test(err.message)
      );
      assert.equal(await fs.readFile(usersFile, 'utf-8'), '{"alice": {"password": ');
    });
  });
});
