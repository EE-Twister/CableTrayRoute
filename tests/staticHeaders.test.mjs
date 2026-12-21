// The static deployment's _headers file must send the same security headers
// as the Express server, so a change to one is made to the other.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SECURITY_HEADERS = [
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Content-Security-Policy',
  'Permissions-Policy',
  'Strict-Transport-Security',
];

// Directives the static site needs beyond the Express policy: it signs in and
// saves projects through Supabase.
const STATIC_ONLY_SOURCES = { 'connect-src': ['https://*.supabase.co'] };

async function readStaticHeaders() {
  const text = await fs.readFile(path.join(root, '_headers'), 'utf8');
  const rules = new Map();
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = new Map();
      rules.set(line.trim(), current);
      continue;
    }
    const index = line.indexOf(':');
    current.set(line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim());
  }
  return rules;
}

function parseCsp(value) {
  return Object.fromEntries(value.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const [name, ...sources] = part.split(/\s+/);
    return [name, sources];
  }));
}

async function expressHeaders() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-static-headers-'));
  const app = await createApp({ dataDir, enforceHttps: true });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, () => resolve(listening));
  });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`, {
      headers: { 'X-Forwarded-Proto': 'https' },
    });
    return res.headers;
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('_headers applies the Express security headers to every static path', async () => {
  const rules = await readStaticHeaders();
  const all = rules.get('/*');
  assert.ok(all, '_headers has a /* rule');
  const express = await expressHeaders();

  for (const name of SECURITY_HEADERS) {
    const expressValue = express.get(name);
    const staticValue = all.get(name.toLowerCase());
    assert.ok(expressValue, `Express sends ${name}`);
    assert.ok(staticValue, `_headers sends ${name}`);
    if (name !== 'Content-Security-Policy') {
      assert.equal(staticValue, expressValue, `${name} matches the Express value`);
    }
  }

  const expressCsp = parseCsp(express.get('Content-Security-Policy'));
  const staticCsp = parseCsp(all.get('content-security-policy'));
  assert.deepEqual(Object.keys(staticCsp).sort(), Object.keys(expressCsp).sort());
  for (const [directive, sources] of Object.entries(expressCsp)) {
    const expected = [...sources, ...(STATIC_ONLY_SOURCES[directive] || [])];
    assert.deepEqual(staticCsp[directive], expected, `${directive} matches the Express policy`);
  }
});
