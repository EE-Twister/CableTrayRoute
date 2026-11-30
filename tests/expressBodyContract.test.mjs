// Express 5 leaves req.body undefined when a request carries no JSON; the
// server restores Express 4's `{}` default so handlers that pass req.body on
// behave as before. Once a project exists, a save without a JSON body must be
// refused as a client error, never overwrite it or crash with a 500.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server.mjs';

let server;
let base;
let dataDir;
let auth;

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-body-'));
  const app = await createApp({ dataDir, enforceHttps: false, rateLimit: { windowMs: 60000, max: 200 } });
  server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  base = `http://127.0.0.1:${server.address().port}`;
  const credentials = JSON.stringify({ username: 'bodyuser', password: 'TestPass123!' });
  await fetch(`${base}/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: credentials });
  const res = await fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: credentials });
  auth = await res.json();
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

function save(headers, body) {
  return fetch(`${base}/projects/body-contract`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'X-Csrf-Token': auth.csrfToken, ...headers },
    body
  });
}

describe('request bodies without JSON', () => {
  it('creates the project from a JSON save', async () => {
    assert.ok(auth?.token && auth?.csrfToken, 'login should return a session');
    const res = await save({ 'Content-Type': 'application/json' }, JSON.stringify({ data: { cables: [] } }));
    assert.ok(res.status < 300, `returned ${res.status}`);
  });

  it('refuses a plain-text save over the existing project', async () => {
    const res = await save({ 'Content-Type': 'text/plain' }, 'not json');
    assert.ok(res.status >= 400 && res.status < 500, `returned ${res.status}`);
  });

  it('refuses a save with no body over the existing project', async () => {
    const res = await save({}, undefined);
    assert.ok(res.status >= 400 && res.status < 500, `returned ${res.status}`);
  });
});
