import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const serviceWorker = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

function it(name, fn) {
  try {
    fn();
    console.log('  ✓', name);
  } catch (err) {
    console.error('  ✗', name, err.message || err);
    process.exitCode = 1;
  }
}

console.log('service worker scope handling');

it('resolves precache assets against the registration scope', () => {
  assert.match(serviceWorker, /new URL\(path, self\.registration\.scope\)\.href/);
  assert.match(serviceWorker, /new URL\('offline\.html', self\.registration\.scope\)\.href/);
});

it('keeps precache paths project-relative for GitHub Pages subpath hosting', () => {
  const listMatch = serviceWorker.match(/const PRECACHE_PATHS = \[([\s\S]*?)\];/);
  assert.ok(listMatch, 'Could not find PRECACHE_PATHS in sw.js');
  const entries = [...listMatch[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.ok(entries.length > 0, 'PRECACHE_PATHS should contain shell assets');
  assert.deepEqual(entries.filter(entry => entry.startsWith('/')), []);
});

it('precaches every script the offline page loads, so Retry works offline', () => {
  const listMatch = serviceWorker.match(/const PRECACHE_PATHS = \[([\s\S]*?)\];/);
  const entries = new Set([...listMatch[1].matchAll(/'([^']+)'/g)].map(match => match[1]));
  const offlineHtml = fs.readFileSync(path.join(__dirname, '..', 'offline.html'), 'utf8');
  const scripts = [...offlineHtml.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(match => match[1]);
  assert.ok(scripts.length > 0, 'offline.html should load its script from a file');
  assert.deepEqual(scripts.filter(src => !entries.has(src)), []);
});

// Behaviour: run sw.js against fake caches and fetch.
const vm = await import('node:vm');

function loadServiceWorker({ cached = null, networkBody = 'fresh', networkOk = true } = {}) {
  const listeners = {};
  const store = new Map(cached ? [['https://app.test/style.css', cached]] : []);
  const puts = [];
  const fetches = [];
  const response = body => ({ ok: networkOk, body, clone() { return response(body); } });
  const cache = {
    addAll: async () => {},
    put: async (request, res) => { puts.push([request.url, res.body]); store.set(request.url, res); },
  };
  const sandbox = {
    URL,
    Set,
    Promise,
    self: {
      registration: { scope: 'https://app.test/' },
      location: { origin: 'https://app.test' },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      skipWaiting() {},
      clients: { claim() {} },
    },
    caches: {
      open: async () => cache,
      match: async request => store.get(request.url),
      keys: async () => [],
      delete: async () => true,
    },
    fetch: async request => { fetches.push(request.url); return response(networkBody); },
  };
  vm.runInNewContext(serviceWorker, sandbox);
  async function request(url) {
    let responded = null;
    const pending = [];
    listeners.fetch({
      request: { url, mode: 'no-cors' },
      respondWith: value => { responded = value; },
      waitUntil: value => { pending.push(value); },
    });
    const result = await responded;
    await Promise.all(pending);
    await Promise.all(pending);
    return result;
  }
  return { request, puts, fetches };
}

async function itAsync(name, fn) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (err) {
    console.error('  ✗', name, err.message || err);
    process.exitCode = 1;
  }
}

await itAsync('serves a cached shell asset at once and refreshes it from the network', async () => {
  const sw = loadServiceWorker({ cached: { body: 'old' }, networkBody: 'new' });
  const res = await sw.request('https://app.test/style.css');
  assert.equal(res.body, 'old', 'the cached copy answers the request');
  assert.deepEqual(sw.fetches, ['https://app.test/style.css'], 'the network is still asked');
  assert.deepEqual(sw.puts, [['https://app.test/style.css', 'new']], 'the cache now holds the deployed copy');
});

await itAsync('fetches and caches a shell asset that is not cached yet', async () => {
  const sw = loadServiceWorker({ networkBody: 'first' });
  const res = await sw.request('https://app.test/style.css');
  assert.equal(res.body, 'first');
  assert.deepEqual(sw.puts, [['https://app.test/style.css', 'first']]);
});

await itAsync('does not overwrite the cache with an error response', async () => {
  const sw = loadServiceWorker({ cached: { body: 'old' }, networkBody: 'oops', networkOk: false });
  const res = await sw.request('https://app.test/style.css');
  assert.equal(res.body, 'old');
  assert.deepEqual(sw.puts, []);
});
