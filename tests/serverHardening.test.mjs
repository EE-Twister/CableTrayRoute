/**
 * Closing the server items of the second and third code reviews. Each test
 * failed on the server before its fix; the item ID is in the test's name.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from '../server.mjs';
import { verifyAuditLog } from '../analysis/auditLog.mjs';
import { clientAddressKey } from '../src/server/clientAddress.mjs';
import { normalizeProjectName, projectFolderName } from '../src/server/projectNames.mjs';

const PASSWORD = 'Hardening!123';
const JSON_TYPE = { 'Content-Type': 'application/json' };

/** Runs fn with a server; pass dataDir to keep the data between servers. */
async function withServer(options, fn) {
  const dataDir = options.dataDir || await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-hardening-'));
  const app = await createApp({ enforceHttps: false, rateLimit: { windowMs: 60000, max: 500 }, ...options, dataDir });
  const server = await new Promise((resolve, reject) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    listening.on('error', reject);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (method, url, headers = {}, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body === undefined ? {} : JSON_TYPE), ...headers },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
      redirect: 'manual',
    });
    const text = await res.text();
    let parsed = text;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, headers: res.headers, body: parsed };
  };
  const signIn = async username => {
    await request('POST', '/signup', {}, { username, password: PASSWORD });
    const { body } = await request('POST', '/login', {}, { username, password: PASSWORD });
    return { Authorization: `Bearer ${body.token}`, 'X-CSRF-Token': body.csrfToken };
  };
  try {
    return await fn({ base, dataDir, request, signIn });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (!options.dataDir) await fs.rm(dataDir, { recursive: true, force: true });
  }
}

async function setStoredRole(dataDir, username, role) {
  const file = path.join(dataDir, 'users.json');
  const users = JSON.parse(await fs.readFile(file, 'utf-8'));
  users[username].role = role;
  await fs.writeFile(file, JSON.stringify(users));
}

/** A server with accounts "admin" (admin) and "eng" (engineer), both signed in. */
async function withAdmin(options, fn) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-hardening-admin-'));
  try {
    await withServer({ dataDir }, ({ signIn }) => signIn('admin'));
    await setStoredRole(dataDir, 'admin', 'admin');
    await withServer({ ...options, dataDir }, async context => {
      await fn({ ...context, admin: await context.signIn('admin'), eng: await context.signIn('eng') });
    });
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

/** Console output of fn, as one string. */
async function captureConsole(fn) {
  const names = ['log', 'info', 'warn', 'error'];
  const originals = names.map(name => console[name]);
  let output = '';
  const { inspect } = await import('node:util');
  names.forEach(name => { console[name] = (...args) => { output += `${args.map(arg => (typeof arg === 'string' ? arg : inspect(arg, { depth: 9 }))).join(' ')}\n`; }; });
  try {
    await fn();
  } finally {
    names.forEach((name, index) => { console[name] = originals[index]; });
  }
  return output;
}

/** A utility feeding a chain of buses. */
function busChain(count) {
  const components = [{
    id: 'U', type: 'utility', subtype: 'utility_source', kv: 13.8, volts: 13800, thevenin_mva: 500, xr_ratio: 10,
    connections: [{ target: 'B0' }],
  }];
  for (let i = 0; i < count; i += 1) {
    components.push({
      id: `B${i}`, type: 'bus', subtype: 'Bus', kv: 13.8, volts: 13800,
      connections: i + 1 < count ? [{ target: `B${i + 1}` }] : [],
    });
  }
  return { cables: [], oneLine: { activeSheet: 0, sheets: [{ name: 'S', components, connections: [] }] } };
}

describe('studies (89)', () => {
  it('89: a long study does not hold up other requests, and is stopped at the time limit', async () => {
    await withServer({ studies: { timeoutMs: 3000 } }, async ({ request, signIn }) => {
      const headers = await signIn('eng');
      assert.equal((await request('POST', '/projects/big', headers, { data: busChain(1500) })).status, 200);
      let done = false;
      const study = request('POST', '/api/v1/projects/big/studies/short-circuit', headers, {}).finally(() => { done = true; });
      let slowest = 0;
      let answered = 0;
      while (!done) {
        const startedAt = performance.now();
        assert.equal((await request('GET', '/projects/big', headers)).status, 200);
        slowest = Math.max(slowest, performance.now() - startedAt);
        answered += 1;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      const result = await study;
      assert.equal(result.status, 422);
      assert.equal(result.body.code, 'STUDY_TIME_LIMIT');
      assert.match(result.body.error, /within 3 seconds/);
      assert.ok(answered > 10, `only ${answered} other requests were answered during the study`);
      assert.ok(slowest < 1500, `another request waited ${Math.round(slowest)} ms`);
    });
  });

  it('89: a normal study returns its result, and an unknown one is not found', async () => {
    await withServer({}, async ({ request, signIn }) => {
      const headers = await signIn('eng');
      await request('POST', '/projects/small', headers, { data: busChain(2) });
      const result = await request('POST', '/api/v1/projects/small/studies/short-circuit', headers, {});
      assert.equal(result.status, 200);
      // 500 MVA at 13.8 kV: 500 / (sqrt(3) x 13.8) = 20.92 kA. The project has no saved method, so this is an IEC
      // run, where the voltage factor of 1.10 is in the grid's impedance too and a fault there reads as declared.
      assert.ok(Math.abs(result.body.shortCircuit.B0.threePhaseKA - 20.92) < 0.01, JSON.stringify(result.body.shortCircuit.B0));
      assert.equal((await request('POST', '/api/v1/projects/small/studies/toString', headers, {})).status, 404);
    });
  });
});

describe('project saves (90)', () => {
  it('90: accepts the project names the browser accepts and keeps them apart', async () => {
    await withServer({}, async ({ dataDir, request, signIn }) => {
      const headers = await signIn('eng');
      const names = ['Plant 5', 'Plant-5', 'plant 5', 'Unit A/B (rev. 2)', '../../eng2', 'Café Süd', '变电站'];
      for (const name of names) {
        const saved = await request('POST', `/projects/${encodeURIComponent(name)}`, headers, { data: { name } });
        assert.equal(saved.status, 200, `${name}: ${JSON.stringify(saved.body)}`);
      }
      for (const name of names) {
        const loaded = await request('GET', `/projects/${encodeURIComponent(name)}`, headers);
        assert.deepEqual(loaded.body.data, { name });
      }
      // One folder per project, all inside the account's own folder.
      assert.equal((await fs.readdir(path.join(dataDir, 'eng'))).length, names.length);
      assert.deepEqual((await fs.readdir(dataDir, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name).sort(),
        ['eng', 'team-library-releases']);
      // A name that was allowed before keeps its folder.
      assert.ok((await fs.readdir(path.join(dataDir, 'eng'))).includes('Plant-5'));
    });
  });

  it('90: refuses a name with a colon, and says what the rule is', async () => {
    await withServer({}, async ({ request, signIn }) => {
      const headers = await signIn('eng');
      for (const name of ['a:b', 'x'.repeat(201), 'tab\there', '   ']) {
        const { status, body } = await request('POST', `/projects/${encodeURIComponent(name)}`, headers, { data: {} });
        assert.equal(status, 400, name);
        assert.equal(body.code, 'INVALID_PROJECT_NAME');
        assert.match(body.error, /up to 200 characters and cannot contain ":"/);
      }
    });
  });

  it('90: saves a 3 MB project, and reads such a body only from someone who may save', async () => {
    await withServer({}, async ({ base, request, signIn }) => {
      const headers = await signIn('eng');
      const data = { notes: 'x'.repeat(3 * 1024 * 1024) };
      const saved = await request('POST', '/projects/large', headers, { data });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      const loaded = await request('GET', '/projects/large', headers);
      assert.equal(loaded.body.data.notes.length, data.notes.length);
      const anonymous = await fetch(`${base}/projects/large`, { method: 'POST', headers: JSON_TYPE, body: JSON.stringify({ data }) });
      assert.equal(anonymous.status, 401);
      await anonymous.text();
    });
  });

  it('90: tells a reviewer why the save is refused, apart from a stale sign-in', async () => {
    await withAdmin({}, async ({ request, admin, eng }) => {
      await request('PATCH', '/api/v1/admin/users/eng/role', admin, { role: 'reviewer' });
      const refused = await request('POST', '/projects/p', eng, { data: {} });
      assert.equal(refused.status, 403);
      assert.deepEqual(refused.body, {
        error: 'Your account has the reviewer role, which cannot save projects on this server. Ask an administrator for the engineer role.',
        code: 'ROLE_NOT_ALLOWED',
        role: 'reviewer',
        requiredRole: 'engineer',
      });
      const stale = await request('POST', '/projects/p', { ...eng, 'X-CSRF-Token': 'ab' }, { data: {} });
      assert.equal(stale.status, 403);
      assert.equal(stale.body.code, 'CSRF_INVALID');
    });
  });

  it('90: maps names to folders that cannot collide or leave the account', () => {
    assert.equal(projectFolderName('Plant_5'), 'Plant_5');
    assert.match(projectFolderName('Plant 5'), /^Plant-5~[0-9a-f]{32}$/);
    assert.notEqual(projectFolderName('A B'), projectFolderName('a b'));
    assert.match(projectFolderName('con', 'win32'), /^con~/);
    assert.equal(projectFolderName('con', 'linux'), 'con');
    assert.equal(normalizeProjectName('..'), null); // a URL cannot name it
    // The same letters typed as one or as two code points are one name.
    assert.equal(normalizeProjectName('Cafe\u0301 '), normalizeProjectName('Caf\u00e9'));
  });
});

describe('project share links (S3, S4)', () => {
  const share = (request, headers, mode, project = 'p') => request('POST', `/projects/${project}/snapshots`, headers, { mode });

  it('S3: an edit link needs the current version, and its saves are audited', async () => {
    await withServer({}, async ({ dataDir, request, signIn }) => {
      const headers = await signIn('eng');
      await request('POST', '/projects/p', headers, { data: { rev: 1 } });
      const { token, id } = (await share(request, headers, 'edit')).body;
      const wiped = await request('POST', `/shared/${token}`, {}, { data: { wiped: true } });
      assert.equal(wiped.status, 409);
      assert.equal(wiped.body.code, 'VERSION_REQUIRED');
      const opened = (await request('GET', `/shared/${token}`)).body;
      assert.deepEqual(opened.data, { rev: 1 });
      const saved = await request('POST', `/shared/${token}`, {}, { data: { rev: 2 }, baseVersion: opened.version });
      assert.equal(saved.status, 200);
      const stale = await request('POST', `/shared/${token}`, {}, { data: { rev: 3 }, baseVersion: opened.version });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.currentVersion, saved.body.version);
      assert.deepEqual((await request('GET', '/projects/p', headers)).body.data, { rev: 2 });
      const entry = (await readAudit(dataDir)).find(item => item.actor === 'share-link');
      assert.equal(entry.action, 'UPDATE');
      assert.equal(entry.projectId, 'p');
      assert.deepEqual(entry.metadata, { owner: 'eng', linkId: id, version: saved.body.version });
    });
  });

  it('S3: demoting the owner or changing the password ends the links, and an owner can always revoke', async () => {
    await withAdmin({}, async ({ dataDir, request, admin, eng, signIn }) => {
      await request('POST', '/projects/p', eng, { data: { rev: 1 } });
      const first = (await share(request, eng, 'edit')).body;
      const changed = await request('POST', '/account/change-password', eng, { currentPassword: PASSWORD, newPassword: `${PASSWORD}x` });
      assert.equal(changed.body.revokedLinks, 1);
      assert.match(changed.body.message, /One project share link was revoked/);
      assert.equal((await request('GET', `/shared/${first.token}`)).status, 404);

      const owner = { Authorization: `Bearer ${changed.body.token}`, 'X-CSRF-Token': changed.body.csrfToken };
      const second = (await share(request, owner, 'edit')).body;
      const library = await request('POST', '/api/v1/library/shares', owner, {});
      await request('PATCH', '/api/v1/admin/users/eng/role', admin, { role: 'read-only' });
      const { version } = (await request('GET', '/projects/p', owner)).body;
      assert.equal((await request('POST', `/shared/${second.token}`, {}, { data: { wiped: true }, baseVersion: version })).status, 404);
      const shares = (await request('GET', '/api/v1/library/shares', owner)).body.shares;
      assert.ok(shares.find(item => item.id === library.body.id).revokedAt, 'library links end with the role too');
      // Back to engineer and down again behind the server's back: the role is checked at each use.
      await request('PATCH', '/api/v1/admin/users/eng/role', admin, { role: 'engineer' });
      const third = (await share(request, owner, 'read')).body;
      await request('PATCH', '/api/v1/admin/users/eng/role', admin, { role: 'read-only' });
      assert.equal((await request('DELETE', `/projects/p/snapshots/${third.id}`, owner)).status, 204);
      const change = (await readAudit(dataDir)).filter(item => item.action === 'ROLE_CHANGE')[0];
      assert.deepEqual(change.metadata, { revokedLinks: 2 });
      assert.ok(signIn);
    });
  });

  it('S4: a read-only link keeps showing the project as it was shared', async () => {
    await withServer({ maxSavedVersions: 1 }, async ({ dataDir, request, signIn }) => {
      const headers = await signIn('eng');
      let version = (await request('POST', '/projects/p', headers, { data: { rev: 1 } })).body.version;
      const link = (await share(request, headers, 'read')).body;
      for (const rev of [2, 3]) {
        ({ version } = (await request('POST', '/projects/p', headers, { data: { rev, secret: 'added later' }, baseVersion: version })).body);
      }
      const opened = (await request('GET', `/shared/${link.token}`)).body;
      assert.deepEqual(opened.data, { rev: 1 });
      assert.equal(opened.version, link.version);
      const copies = path.join(dataDir, 'shared-copies.d', 'eng');
      assert.deepEqual(await fs.readdir(copies), [`${link.id}.json`]);
      await request('DELETE', `/projects/p/snapshots/${link.id}`, headers);
      assert.deepEqual(await fs.readdir(copies), [], 'the copy goes with the link');
    });
  });

  it('S4: a read-only link from before copies were kept shows its own version or says it is gone', async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-hardening-old-links-'));
    try {
      let link;
      await withServer({ dataDir }, async ({ request, signIn }) => {
        const headers = await signIn('eng');
        const { version } = (await request('POST', '/projects/p', headers, { data: { rev: 1 } })).body;
        link = (await share(request, headers, 'read')).body;
        await request('POST', '/projects/p', headers, { data: { rev: 2 }, baseVersion: version });
      });
      await fs.rm(path.join(dataDir, 'shared-copies.d'), { recursive: true });
      await withServer({ dataDir }, async ({ request }) => {
        assert.deepEqual((await request('GET', `/shared/${link.token}`)).body.data, { rev: 1 });
        await fs.rm(path.join(dataDir, 'eng', 'p', `${link.version}.json`));
        const gone = await request('GET', `/shared/${link.token}`);
        assert.equal(gone.status, 410);
        assert.equal(gone.body.code, 'SHARE_VERSION_GONE');
      });
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });
});

const LIBRARY = { categories: ['Power'], components: [{ subtype: 'x', category: 'Power', type: 'x', label: 'X', icon: 'x' }], icons: { x: 'icons/x.svg' } };

describe('merge patches (S5)', () => {
  it('S5: "__proto__" in a patch is ignored, for a library and a project', async () => {
    await withServer({}, async ({ request, signIn }) => {
      const headers = await signIn('eng');
      const attack = `{"patch":{"__proto__":${JSON.stringify(LIBRARY)},"evil":1}}`;
      const refused = await request('PUT', '/api/v1/library', headers, attack);
      assert.equal(refused.status, 400);
      assert.equal(refused.body.error, 'Library payload validation failed');
      assert.equal((await request('GET', '/api/v1/library', headers)).status, 404, 'nothing was stored');

      const { version } = (await request('POST', '/projects/p', headers, { data: { a: { b: 1 } } })).body;
      await request('POST', '/projects/p', headers, `{"baseVersion":"${version}","patch":{"__proto__":{"x":1},"a":{"constructor":{"y":1},"c":2}}}`);
      assert.equal(JSON.stringify((await request('GET', '/projects/p', headers)).body.data), '{"a":{"b":1,"c":2}}');
    });
  });
});

describe('accounts (S6, S7, S8, LR-SERVER-3)', () => {
  it('S6: of simultaneous sign-ups for one name, in any case, one succeeds', async () => {
    await withServer({}, async ({ dataDir, request }) => {
      const names = ['carol', 'Carol', 'carol', 'CAROL'];
      const results = await Promise.all(names.map((username, i) => request('POST', '/signup', {}, { username, password: `${PASSWORD}${i}` })));
      assert.deepEqual(results.map(result => result.status).sort(), [201, 409, 409, 409]);
      const winner = results.findIndex(result => result.status === 201);
      assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(path.join(dataDir, 'users.json'), 'utf-8'))), [names[winner]]);
      assert.equal((await request('POST', '/login', {}, { username: names[winner], password: `${PASSWORD}${winner}` })).status, 200);
    });
  });

  it('S6: simultaneous deletion requests are all kept', async () => {
    await withServer({ rateLimit: { windowMs: 60000, max: 500 } }, async ({ dataDir, request, signIn }) => {
      const users = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
      const sessions = await Promise.all(users.map(signIn));
      const results = await Promise.all(sessions.map(headers => request('POST', '/account/deletion-request', headers, { confirmation: 'DELETE' })));
      assert.ok(results.every(result => result.status === 201));
      const stored = JSON.parse(await fs.readFile(path.join(dataDir, 'account-deletion-requests.json'), 'utf-8'));
      assert.deepEqual(Object.keys(stored).sort(), users);
    });
  });

  it('S7: a malformed sign-in is refused with 400 and its password is not logged', async () => {
    await withServer({}, async ({ request }) => {
      let reply;
      const output = await captureConsole(async () => {
        reply = await request('POST', '/login', {}, '{"username":"admin","password":"MyRealPassw0rd!"');
        await request('POST', '/login', {}, 'MyRealPassw0rd!');
        assert.equal((await request('GET', '/projects/%E0%A4%A')).status, 400);
      });
      assert.equal(reply.status, 400);
      assert.equal(reply.body.error, 'The request body is not valid JSON.');
      assert.doesNotMatch(output, /MyReal|Passw0rd/);
    });
  });

  it('S8: wrong guesses from one address do not lock the account for another', async () => {
    await withServer({ trustProxy: 1, loginLockout: { maxFailures: 2, windowMs: 60000 } }, async ({ request, signIn }) => {
      const from = address => ({ 'X-Forwarded-For': address });
      const login = (address, password) => request('POST', '/login', from(address), { username: 'admin', password });
      await signIn('admin'); // from 127.0.0.1, which the proxy setting makes the fallback address
      assert.equal((await login('198.51.100.1', PASSWORD)).status, 200);
      for (let i = 0; i < 2; i += 1) assert.equal((await login('203.0.113.9', 'wrong')).status, 401);
      assert.equal((await login('203.0.113.9', PASSWORD)).status, 429, 'the guesser is locked out');
      assert.equal((await login('198.51.100.1', PASSWORD)).status, 200, 'the owner is not');
      assert.equal((await login('198.51.100.2', PASSWORD)).status, 200, 'nor is a new address');

      // Guesses spread over many addresses stop at 10 times the limit (20 here),
      // except for an address that has signed in to this account.
      const statuses = [];
      for (let i = 0; i < 20; i += 1) statuses.push((await login(`203.0.113.${100 + i}`, 'wrong')).status);
      assert.equal(statuses.filter(status => status === 401).length, 18); // 2 were counted above
      assert.equal(statuses.at(-1), 429);
      assert.equal((await login('198.51.100.77', PASSWORD)).status, 429);
      assert.equal((await login('198.51.100.1', PASSWORD)).status, 200);
    });
  });

  it('S8: one IPv6 network counts as one address', () => {
    assert.equal(clientAddressKey('2001:db8:1:2:aaaa::1'), clientAddressKey('2001:db8:1:2::ffff'));
    assert.notEqual(clientAddressKey('2001:db8:1:2::1'), clientAddressKey('2001:db8:1:3::1'));
    assert.equal(clientAddressKey('2001:db8::1'), '2001:db8:0:0::/64');
    assert.equal(clientAddressKey('::1'), '0:0:0:0::/64');
    assert.equal(clientAddressKey('::ffff:192.0.2.1'), '192.0.2.1');
    assert.equal(clientAddressKey('192.0.2.1'), '192.0.2.1');
    assert.equal(clientAddressKey(undefined), 'unknown');
  });

  it('LR-SERVER-3: change-password stops accepting guesses', async () => {
    await withServer({ loginLockout: { maxFailures: 3, windowMs: 60000 } }, async ({ request, signIn }) => {
      const headers = await signIn('eng');
      const change = currentPassword => request('POST', '/account/change-password', headers, { currentPassword, newPassword: 'NewPassword!1' });
      const statuses = await Promise.all(Array.from({ length: 5 }, () => change('wrong')));
      assert.deepEqual(statuses.map(item => item.status).sort(), [401, 401, 401, 429, 429]);
      assert.equal((await change(PASSWORD)).status, 429);
      assert.equal((await request('POST', '/login', {}, { username: 'eng', password: PASSWORD })).status, 200, 'signing in still works');
    });
  });
});

describe('sessions (LR-SERVER-1, 4, 5, 9)', () => {
  it('LR-SERVER-1: a browser does not find the session token in a reply, a script does', async () => {
    await withServer({}, async ({ base, request }) => {
      await request('POST', '/signup', {}, { username: 'eng', password: PASSWORD });
      const browser = { Origin: base };
      const login = await request('POST', '/login', browser, { username: 'eng', password: PASSWORD });
      assert.equal(login.status, 200);
      assert.equal(login.body.token, undefined);
      assert.match(login.body.csrfToken, /^[0-9a-f]{64}$/);
      const cookie = login.headers.get('set-cookie').split(';')[0];
      assert.match(cookie, /^ctr_auth=[0-9a-f]{64}$/);
      const headers = { ...browser, Cookie: cookie, 'X-CSRF-Token': login.body.csrfToken };
      const changed = await request('POST', '/account/change-password', headers, { currentPassword: PASSWORD, newPassword: `${PASSWORD}x` });
      assert.equal(changed.status, 200);
      assert.equal(changed.body.token, undefined);
      const script = await request('POST', '/login', {}, { username: 'eng', password: `${PASSWORD}x` });
      assert.match(script.body.token, /^[0-9a-f]{64}$/);
    });
    await withServer({ tokenTtlMs: 60000 }, async ({ base, signIn, request }) => {
      const headers = await signIn('eng'); // under 5 minutes left, so it can be refreshed
      const refreshed = await request('POST', '/session/refresh', { ...headers, Origin: base });
      assert.equal(refreshed.status, 200);
      assert.equal(refreshed.body.token, undefined);
      assert.ok(refreshed.body.csrfToken);
    });
  });

  it('LR-SERVER-4: X-Forwarded-Proto counts only from a trusted proxy', async () => {
    const claim = { 'X-Forwarded-Proto': 'https' };
    await withServer({ enforceHttps: true, trustProxy: false }, async ({ request }) => {
      assert.equal((await request('GET', '/auth/oidc/status', claim)).status, 400);
    });
    await withServer({ enforceHttps: true }, async ({ request }) => { // one proxy trusted by default
      assert.equal((await request('GET', '/auth/oidc/status', claim)).status, 200);
      assert.equal((await request('GET', '/auth/oidc/status')).status, 400);
    });
  });

  it('LR-SERVER-5: a session never outlives the absolute cap', async () => {
    const hour = 3600 * 1000;
    await withServer({ tokenTtlMs: 24 * hour }, async ({ dataDir, request }) => {
      await request('POST', '/signup', {}, { username: 'eng', password: PASSWORD });
      const { body, headers } = await request('POST', '/login', {}, { username: 'eng', password: PASSWORD });
      assert.ok(body.expiresAt <= Date.now() + 8 * hour, `${(body.expiresAt - Date.now()) / hour} hours`);
      assert.match(headers.get('set-cookie'), /Max-Age=28800;/);
      const stored = Object.values(JSON.parse(await fs.readFile(path.join(dataDir, 'sessions.json'), 'utf-8')))[0];
      assert.equal(stored.expiresAt, stored.absoluteExpiresAt);
    });
  });

  it('LR-SERVER-9: the page after SSO takes nothing from its URL', async () => {
    const source = await fs.readFile(new URL('../src/page-scripts/oidcRelay.js', import.meta.url), 'utf-8');
    assert.doesNotMatch(source, /URLSearchParams|searchParams/);
    await withServer({}, async ({ request, signIn }) => {
      const headers = await signIn('eng');
      const session = await request('GET', '/session', { Authorization: headers.Authorization });
      assert.equal(session.body.user, 'eng');
      assert.equal(session.body.role, 'engineer');
      assert.equal(session.body.csrfToken, headers['X-CSRF-Token']);
      assert.equal(session.body.token, undefined);
      assert.equal((await request('GET', '/session')).status, 401);
    });
  });
});

async function readAudit(dataDir) {
  await new Promise(resolve => setTimeout(resolve, 100)); // entries are written after the reply
  return (await fs.readFile(path.join(dataDir, 'auditLog.ndjson'), 'utf-8')).trim().split('\n').map(line => JSON.parse(line));
}

describe('roles, storage and audit (LR-SERVER-2, 6, 7, 8, 10)', () => {
  it('LR-SERVER-2: read-only and reviewer accounts cannot write a library or make public links', async () => {
    await withAdmin({}, async ({ request, admin, eng }) => {
      const link = (await request('POST', '/api/v1/library/shares', eng, {})).body;
      for (const role of ['reviewer', 'read-only']) {
        await request('PATCH', '/api/v1/admin/users/eng/role', admin, { role });
        for (const [method, url, body] of [['PUT', '/api/v1/library', { data: LIBRARY }], ['POST', '/api/v1/library/shares', {}]]) {
          const refused = await request(method, url, eng, body);
          assert.equal(refused.status, 403);
          assert.equal(refused.body.code, 'ROLE_NOT_ALLOWED');
        }
      }
      assert.equal((await request('GET', '/api/v1/library/shares', eng)).status, 200);
      assert.equal((await request('DELETE', `/api/v1/library/shares/${link.id}`, eng)).status, 200);
    });
  });

  it('LR-SERVER-6: store files are for the server\'s user only, also those made by older versions', { skip: process.platform === 'win32' }, async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-hardening-modes-'));
    const mode = async name => ((await fs.stat(path.join(dataDir, name))).mode & 0o777).toString(8);
    try {
      await withServer({ dataDir }, async ({ request, signIn }) => {
        await request('POST', '/projects/p', await signIn('eng'), { data: { a: 1 } });
        await readAudit(dataDir);
      });
      assert.equal(await mode('auditLog.ndjson'), '600');
      assert.equal(await mode('eng'), '700');
      for (const file of ['users.json', 'auditLog.ndjson']) await fs.chmod(path.join(dataDir, file), 0o644);
      await fs.chmod(path.join(dataDir, 'eng'), 0o755);
      await fs.chmod(path.join(dataDir, 'snapshots.json'), 0o640); // set on purpose for a backup group
      await fs.writeFile(path.join(dataDir, 'notes.txt'), 'not ours', { mode: 0o644 });
      await fs.chmod(path.join(dataDir, 'notes.txt'), 0o644);
      await withServer({ dataDir }, async () => {});
      assert.equal(await mode('users.json'), '600');
      assert.equal(await mode('auditLog.ndjson'), '600');
      assert.equal(await mode('eng'), '700');
      assert.equal(await mode('snapshots.json'), '640');
      assert.equal(await mode('notes.txt'), '644');
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it('LR-SERVER-7: the audit log records creations, passwords, shares and libraries, and is chained', async () => {
    await withServer({}, async ({ dataDir, request, signIn }) => {
      let headers = await signIn('eng');
      const { version } = (await request('POST', '/projects/p', headers, { data: { rev: 1 } })).body;
      await request('POST', '/projects/p', headers, { data: { rev: 2 }, baseVersion: version });
      const link = (await request('POST', '/projects/p/snapshots', headers, { mode: 'read' })).body;
      await request('DELETE', `/projects/p/snapshots/${link.id}`, headers);
      await request('PUT', '/api/v1/library', headers, { data: LIBRARY });
      const shared = (await request('POST', '/api/v1/library/shares', headers, {})).body;
      await request('DELETE', `/api/v1/library/shares/${shared.id}`, headers);
      const changed = (await request('POST', '/account/change-password', headers, { currentPassword: PASSWORD, newPassword: `${PASSWORD}x` })).body;
      headers = { Authorization: `Bearer ${changed.token}`, 'X-CSRF-Token': changed.csrfToken };
      const entries = await readAudit(dataDir);
      assert.deepEqual(entries.map(entry => `${entry.action} ${entry.entityType}`), [
        'CREATE user',
        'LOGIN session',
        'CREATE project',
        'UPDATE project',
        'SHARE_CREATE project_share',
        'SHARE_REVOKE project_share',
        'CREATE library',
        'SHARE_CREATE library_share',
        'SHARE_REVOKE library_share',
        'PASSWORD_CHANGE user',
      ]);
      assert.equal(entries[2].metadata.version, version);
      assert.equal(entries[4].metadata.mode, 'read');
      const logPath = path.join(dataDir, 'auditLog.ndjson');
      assert.deepEqual((await verifyAuditLog(logPath)).problems, []);
      assert.doesNotMatch(await fs.readFile(logPath, 'utf-8'), new RegExp(`${PASSWORD}|${link.token}|${shared.token}`));
    });
  });

  it('LR-SERVER-8: links that ended more than a week ago are removed from the files', async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-hardening-prune-'));
    try {
      const day = 24 * 3600 * 1000;
      const now = Date.now();
      const entry = (id, expiresAt, revokedAt = null) => ({ id, owner: 'eng', project: 'p', mode: 'edit', version: '1', createdAt: now - 40 * day, expiresAt, revokedAt, lastAccessAt: null, tokenHash: id });
      const links = [entry('old', now - 8 * day), entry('ended', now - day), entry('working', now + day), entry('revoked', now + day, now - 8 * day)];
      for (const file of ['snapshots.json', 'library-shares.json']) await fs.writeFile(path.join(dataDir, file), JSON.stringify(links));
      await withServer({ dataDir }, async () => {});
      for (const file of ['snapshots.json', 'library-shares.json']) {
        assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir, file), 'utf-8')).map(item => item.id).sort(), ['ended', 'working'], file);
      }
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it('LR-SERVER-10: replies are not cached, a shared library names nobody, and device names cannot sign up', async () => {
    await withServer({}, async ({ request, signIn }) => {
      const headers = await signIn('eng');
      await request('PUT', '/api/v1/library', headers, { data: LIBRARY });
      const { token } = (await request('POST', '/api/v1/library/shares', headers, {})).body;
      const shared = await request('GET', `/api/v1/library/shared/${token}`);
      assert.deepEqual(shared.body.data, LIBRARY);
      assert.equal(JSON.stringify(shared.body).includes('eng"'), false);
      for (const url of ['/api/v1/library', '/projects/none', '/account/sessions', `/api/v1/library/shared/${token}`]) {
        assert.equal((await request('GET', url, headers)).headers.get('cache-control'), 'no-store', url);
      }
      for (const username of ['con', 'NUL', 'com1']) {
        assert.equal((await request('POST', '/signup', {}, { username, password: PASSWORD })).status, 400, username);
      }
    });
  });
});
