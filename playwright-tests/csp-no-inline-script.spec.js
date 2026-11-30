// Every page must run under the production script-src, which has no
// 'unsafe-inline' (plan item H1). The pages are served by the real Express app
// with its real headers, and the test fails on any Content Security Policy
// violation.
import { test, expect } from '@playwright/test';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApp } from '../server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

// Keep every navigation on the server's own response (index.html registers a
// service worker, which would otherwise serve later pages).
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
  pages = (await fs.readdir(root)).filter(name => name.endsWith('.html')).sort();
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

test('every page runs without inline script under the server CSP', async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.__cspViolations.push(`${event.violatedDirective} ${event.blockedURI || ''} line ${event.lineNumber}`);
    });
  });

  const violations = [];
  for (const name of pages) {
    const response = await page.goto(`${origin}/${name}`, { waitUntil: 'load' });
    const policy = response?.headers()['content-security-policy'] || '';
    const scriptSrc = policy.split(';').map(part => part.trim()).find(part => part.startsWith('script-src'));
    expect(scriptSrc, `${name} script-src`).toBe("script-src 'self'");
    // Let DOMContentLoaded/load handlers and deferred work run.
    await page.waitForTimeout(150);
    const found = await page.evaluate(() => window.__cspViolations || []);
    found.forEach(entry => violations.push(`${name}: ${entry}`));
  }
  expect(pages.length).toBeGreaterThan(90);
  expect(violations).toEqual([]);
});
