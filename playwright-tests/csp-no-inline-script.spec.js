// Every page must run under a script-src without 'unsafe-inline' (plan item H1).
// The pages are served by the real Express app; the test tightens its policy
// on the way to the browser and fails on any Content Security Policy violation.
import { test, expect } from '@playwright/test';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApp } from '../server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

// Inline module blocks still to be moved into their page bundles.
const PENDING = new Set(['harmonics.html', 'library.html']);

// index.html registers the service worker; navigations it serves bypass page.route().
test.use({ serviceWorkers: 'block' });

let dataDir;
let server;
let origin;
let pages = [];

test.beforeAll(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-csp-'));
  const app = await createApp({ dataDir, staticRoot: root, enforceHttps: false });
  server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  pages = (await fs.readdir(root)).filter(name => name.endsWith('.html') && !PENDING.has(name)).sort();
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

function strictPolicy(policy) {
  return policy
    .split(';')
    .map(part => part.trim())
    .map(part => (part.startsWith('script-src') ? part.replace(/\s'unsafe-inline'/g, '') : part))
    .join('; ');
}

test('pages run without inline script under a strict script-src', async ({ page }) => {
  test.setTimeout(300_000);
  await page.route('**/*', async route => {
    const request = route.request();
    if (request.resourceType() !== 'document') return route.continue();
    const response = await route.fetch();
    const headers = { ...response.headers() };
    const policy = headers['content-security-policy'];
    if (policy) headers['content-security-policy'] = strictPolicy(policy);
    return route.fulfill({ response, headers });
  });
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.__cspViolations.push(`${event.violatedDirective} ${event.blockedURI || ''} line ${event.lineNumber}`);
    });
  });

  const violations = [];
  let checkedPolicy = false;
  for (const name of pages) {
    const response = await page.goto(`${origin}/${name}`, { waitUntil: 'load' });
    const policy = response?.headers()['content-security-policy'] || '';
    if (policy) {
      expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
      checkedPolicy = true;
    }
    // Let DOMContentLoaded/load handlers and deferred work run.
    await page.waitForTimeout(150);
    const found = await page.evaluate(() => window.__cspViolations || []);
    found.forEach(entry => violations.push(`${name}: ${entry}`));
  }
  expect(checkedPolicy).toBe(true);
  expect(violations).toEqual([]);
});
