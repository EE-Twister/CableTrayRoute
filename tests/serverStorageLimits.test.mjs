/**
 * What one save may leave on the server's disk. A small, deeply nested save used
 * to become a file hundreds of times its size, because files were indented.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

const PASSWORD = 'Sup3rSecret!';

async function withServer(options, fn) {
  const dataDir = options.dataDir || await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-limits-'));
  const app = await createApp({
    enforceHttps: false, tokenTtlMs: 3600000, rateLimit: { windowMs: 60000, max: 100000 }, ...options, dataDir
  });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const request = async (method, url, headers, body) => {
    const res = await fetch(`${baseUrl}${url}`, {
      method, headers, body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body)
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    return await fn({ dataDir, request, login: username => signupAndLogin(request, username) });
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (!options.dataDir) await fs.rm(dataDir, { recursive: true, force: true });
  }
}

async function signupAndLogin(request, username) {
  const json = { 'Content-Type': 'application/json' };
  await request('POST', '/signup', json, { username, password: PASSWORD });
  const { body } = await request('POST', '/login', json, { username, password: PASSWORD });
  return { ...json, Authorization: `Bearer ${body.token}`, 'X-CSRF-Token': body.csrfToken };
}

async function storedBytes(dir) {
  const names = await fs.readdir(dir).catch(() => []);
  const sizes = await Promise.all(names.map(async name => (await fs.stat(path.join(dir, name))).size));
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** {"data":{"a":[[...[0,0,...]...]]}} with `arrays` nested arrays. */
const nested = (arrays, zeros = 1) =>
  `{"data":{"a":${'['.repeat(arrays)}${Array(zeros).fill('0').join(',')}${']'.repeat(arrays)}}}`;

describe('stored project size', () => {
  it('stores a save at the size it was sent, not indented', async () => {
    await withServer({}, async ({ dataDir, request, login }) => {
      const headers = await login('eng');
      // {"a": plus 90 arrays is 91 levels. 50,000 zeros: 100 KB sent; indented,
      // each zero took a line of about 185 characters, 9 MB in all.
      const body = nested(90, 50000);
      assert.equal((await request('POST', '/projects/p', headers, body)).status, 200);
      assert.equal(await storedBytes(path.join(dataDir, 'eng', 'p')), body.length - '{"data":}'.length);
    });
  });

  it('refuses the nested save that filled the disk, for an account and through an edit link', async () => {
    await withServer({}, async ({ dataDir, request, login }) => {
      const headers = await login('eng');
      await request('POST', '/projects/p', headers, { data: { x: 1 } });
      const link = (await request('POST', '/projects/p/snapshots', headers, { mode: 'edit' })).body;
      const before = await storedBytes(path.join(dataDir, 'eng', 'p'));
      const bomb = nested(400, 400000); // 0.8 MB sent, 322 MB stored before
      const attempts = [
        await request('POST', '/projects/bomb', headers, bomb),
        await request('POST', `/shared/${link.token}`, { 'Content-Type': 'application/json' }, bomb),
        // Deep enough to overflow a recursive check or merge
        await request('POST', '/projects/bomb', headers, `{"patch":${'{"a":'.repeat(100000)}1${'}'.repeat(100000)}}`),
        await request('PUT', '/api/v1/library', headers, bomb),
      ];
      for (const { status, body } of attempts) {
        assert.equal(status, 400);
        assert.equal(body.code, 'SAVE_TOO_DEEP');
        assert.match(body.error, /more than 100 levels/);
      }
      assert.equal(await storedBytes(path.join(dataDir, 'eng', 'p')), before);
      assert.equal(await storedBytes(path.join(dataDir, 'eng', 'bomb')), 0);
    });
  });

  it('accepts every sample project with the default limits', async () => {
    await withServer({}, async ({ request, login }) => {
      const headers = await login('eng');
      const dir = new URL('../samples/', import.meta.url);
      for (const name of (await fs.readdir(dir)).filter(file => file.endsWith('.json'))) {
        const data = JSON.parse(await fs.readFile(new URL(name, dir), 'utf-8'));
        const saved = await request('POST', `/projects/${name.replace(/\W/g, '-')}`, headers, { data });
        assert.equal(saved.status, 200, `${name}: ${saved.body.error}`);
      }
    });
  });

  it('refuses a project grown past the size limit by patches, and says so', async () => {
    await withServer({ maxProjectBytes: 1000 }, async ({ request, login }) => {
      const headers = await login('eng');
      const first = await request('POST', '/projects/p', headers, { data: { a: 'x'.repeat(600) } });
      assert.equal(first.status, 200);
      // {"a":"x*600"} is 608 bytes; adding ,"b":"x*600" makes 1215 bytes = 1.2 KB
      const grown = await request('POST', '/projects/p', headers, { patch: { b: 'x'.repeat(600) }, baseVersion: first.body.version });
      assert.equal(grown.status, 413);
      assert.equal(grown.body.code, 'SAVE_TOO_LARGE');
      assert.match(grown.body.error, /This save is 1\.2 KB\. This server stores at most 1000 bytes/);
      const kept = await request('GET', '/projects/p', headers);
      assert.equal(kept.body.version, first.body.version);
    });
  });

  it('answers a body that is too long with 413 and a reason', async () => {
    await withServer({ maxProjectBytes: 2 * 1024 * 1024 }, async ({ request, login }) => {
      const headers = await login('eng');
      // A save may be as large as a project may be (2 MB here), plus 64 KB.
      const tooLong = await request('POST', '/projects/p', headers, { data: { a: 'x'.repeat(2.1 * 1024 * 1024) } });
      assert.equal(tooLong.status, 413); // was 500 "Internal server error"
      assert.equal(tooLong.body.code, 'REQUEST_TOO_LARGE');
      assert.match(tooLong.body.error, /2\.1 MB/);
      // Any other request: 1 MB.
      const other = await request('POST', '/account/deletion-request', headers, { confirmation: 'x'.repeat(1024 * 1024) });
      assert.equal(other.status, 413);
      assert.match(other.body.error, /1 MB/);
    });
  });
});

describe('projects stored before the limits', () => {
  it('are read, and saved as long as they do not grow', async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-limits-old-'));
    try {
      await withServer({ dataDir, maxProjectBytes: 1000, maxProjectDepth: 20 }, async ({ request, login }) => {
        const headers = await login('eng');
        const projectDir = path.join(dataDir, 'eng', 'old');
        await fs.mkdir(projectDir, { recursive: true });
        let deep = 1;
        for (let i = 0; i < 50; i += 1) deep = [deep];
        const old = { deep, notes: 'x'.repeat(3000) };
        await fs.writeFile(path.join(projectDir, '1000.json'), `${JSON.stringify(old, null, 2)}\n`);

        const read = await request('GET', '/projects/old', headers);
        assert.equal(read.status, 200);
        assert.deepEqual(read.body.data, old);

        const smaller = await request('POST', '/projects/old', headers, { patch: { notes: 'x'.repeat(2900) }, baseVersion: '1000' });
        assert.equal(smaller.status, 200, smaller.body.error);
        const larger = await request('POST', '/projects/old', headers, { patch: { notes: 'x'.repeat(3100) }, baseVersion: smaller.body.version });
        assert.equal(larger.status, 413);
      });
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe('storage per account', () => {
  const project = (letter, size = 990) => ({ data: { a: letter.repeat(size) } }); // {"a":"..."} = size + 8 bytes

  it('stops one account at its quota across projects and library, and leaves others alone', async () => {
    await withServer({ maxAccountBytes: 3000 }, async ({ dataDir, request, login }) => {
      const headers = await login('eng');
      // 3 x 998 = 2994 bytes fit in 3000; a fourth does not
      for (const name of ['p1', 'p2', 'p3']) {
        assert.equal((await request('POST', `/projects/${name}`, headers, project('x'))).status, 200);
      }
      const full = await request('POST', '/projects/p4', headers, project('x'));
      assert.equal(full.status, 507);
      assert.equal(full.body.code, 'ACCOUNT_STORAGE_FULL');
      assert.match(full.body.error, /administrator/);
      const library = await request('PUT', '/api/v1/library', headers, { data: { categories: ['Custom'], components: [], icons: {} } });
      assert.equal(library.status, 507);
      assert.equal((await request('GET', '/projects/p3', headers)).status, 200, 'reading still works');
      await assert.rejects(fs.stat(path.join(dataDir, 'eng', 'p4')), { code: 'ENOENT' });

      const other = await login('other');
      assert.equal((await request('POST', '/projects/p1', other, project('x'))).status, 200);
    });
  });

  it('counts simultaneous saves together', async () => {
    await withServer({ maxAccountBytes: 3000 }, async ({ request, login }) => {
      const headers = await login('eng');
      const saves = await Promise.all(Array.from({ length: 8 }, (_, i) => request('POST', `/projects/p${i}`, headers, project('x'))));
      assert.deepEqual(saves.map(save => save.status).sort(), [200, 200, 200, 507, 507, 507, 507, 507]);
    });
  });

  it('lets a full account keep saving when each save replaces an old version', async () => {
    await withServer({ maxAccountBytes: 2000, maxSavedVersions: 2 }, async ({ dataDir, request, login }) => {
      const headers = await login('eng');
      let baseVersion;
      for (const letter of ['a', 'b', 'c', 'd']) {
        const saved = await request('POST', '/projects/p', headers, { ...project(letter), baseVersion });
        assert.equal(saved.status, 200, saved.body.error);
        baseVersion = saved.body.version;
      }
      assert.equal(await storedBytes(path.join(dataDir, 'eng', 'p')), 2 * 998);
      const bigger = await request('POST', '/projects/p', headers, { ...project('e', 1100), baseVersion });
      assert.equal(bigger.status, 507);
    });
  });

  it('0 turns the limits off', async () => {
    await withServer({ maxAccountBytes: 0, maxProjectBytes: 0, maxProjectDepth: 0 }, async ({ request, login }) => {
      const headers = await login('eng');
      assert.equal((await request('POST', '/projects/p', headers, nested(150))).status, 200);
    });
  });
});
