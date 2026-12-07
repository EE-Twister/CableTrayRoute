// Projects larger than localStorage are kept in IndexedDB (docs/project-storage-size.md). These run
// against the real Express app so every page shares one http origin, as in production.
import { test, expect } from '@playwright/test';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApp } from '../server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const INDEX_KEY = 'ctr_storage_overflow_v1';
const MB = 1024 * 1024;

// index.html registers a service worker, which would otherwise serve later pages.
test.use({ serviceWorkers: 'block' });

let dataDir;
let server;
let origin;

test.beforeAll(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-large-project-'));
  const app = await createApp({ dataDir, staticRoot: root, enforceHttps: false });
  server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

const movedKeys = page => page.evaluate(key => Object.keys(JSON.parse(localStorage.getItem(key) || '{"keys":{}}').keys), INDEX_KEY);
const readBackDone = page => page.waitForFunction(() => {
  const storage = window[Symbol.for('cabletrayroute.overflowStorage')];
  return !storage || !storage.needsHydration();
});

/** A project file of the core workflow sample's cables, repeated until the file reaches `targetChars`. */
async function writeLargeProject(targetChars) {
  const sample = JSON.parse(await fs.readFile(path.join(root, 'samples', 'project-workflow-core.json'), 'utf8'));
  const project = {
    meta: { version: 1, scenario: 'base', scenarios: ['base'] },
    cables: [], loads: [], trays: [], conduits: [], ductbanks: [], equipment: [], panels: [], mccLineups: [], cableTypicals: [], oneLine: [], settings: {}
  };
  let size = JSON.stringify(project).length;
  for (let i = 0; size <= targetChars; i += 1) {
    const cable = { ...sample.cables[i % sample.cables.length], tag: `CBL-LARGE-${i}`, name: `CBL-LARGE-${i}` };
    project.cables.push(cable);
    size += JSON.stringify(cable).length + 1;
  }
  const text = JSON.stringify(project);
  const file = path.join(dataDir, 'large-project.ctr.json');
  await fs.writeFile(file, text);
  return { file, chars: text.length, cables: project.cables };
}

test('a 50 MB project imports, reloads from IndexedDB and exports with every cable', async ({ page }) => {
  test.setTimeout(900_000);
  const { file, chars, cables } = await writeLargeProject(50 * MB);
  expect(chars).toBeGreaterThanOrEqual(50 * MB);
  await page.goto(`${origin}/index.html?e2e=1`);
  await page.setInputFiles('#import-project-input', file);
  const dialog = page.getByRole('dialog', { name: 'Review project import' });
  await expect(dialog).toBeVisible({ timeout: 300_000 });
  // The import reloads the page once everything it wrote to IndexedDB has committed.
  await Promise.all([
    page.waitForEvent('load', { timeout: 600_000 }),
    dialog.getByRole('button', { name: 'Import project' }).click()
  ]);
  await readBackDone(page);
  expect(await movedKeys(page)).toContain('CTR_PROJECT_V1');
  await expect(page.locator('.ctr-quota-banner')).toHaveCount(0);
  await page.waitForFunction(() => typeof window.dataStore?.getCables === 'function');
  expect(await page.evaluate(() => window.dataStore.getCables().length)).toBe(cables.length);
  // The project export reads every collection back through project storage.
  const exported = await page.evaluate(() => {
    const project = window.dataStore.exportProject();
    return { count: project.cables.length, last: project.cables.at(-1)?.tag, chars: JSON.stringify(project).length };
  });
  expect(exported.count).toBe(cables.length);
  expect(exported.last).toBe(cables.at(-1).tag);
  expect(exported.chars).toBeGreaterThan(50 * MB);
});

/**
 * About 13 million characters: larger than any browser's localStorage quota. Resolves once the move
 * to IndexedDB has committed and been recorded, which is when other pages and tabs can see it.
 */
const writeLargeConduitCache = page => page.evaluate(async () => {
  const conduits = Array.from({ length: 120_000 }, (_, i) => ({
    conduit_id: `C-${i}`, ductbank_id: 'DB-1', trade_size: '4', type: 'PVC Sch 40', note: 'n'.repeat(40)
  }));
  globalThis.persistConduits({ ductbanks: [], conduits });
  return window[Symbol.for('cabletrayroute.overflowStorage')].flush();
});

test('a change saved in the same moment the page is left is on the next page', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`${origin}/index.html?e2e=1`);
  await writeLargeConduitCache(page);
  expect(await movedKeys(page)).toContain('CTR_CONDUITS');
  // The page holds its own navigations until the write has committed through the Navigation API.
  const canHold = await page.evaluate(() => typeof window.navigation?.addEventListener === 'function');
  await Promise.all([
    page.waitForURL(/cableschedule\.html/),
    page.evaluate(() => {
      const cached = globalThis.loadConduits();
      cached.conduits[0].conduit_id = 'WRITTEN-AS-THE-PAGE-CLOSED';
      globalThis.persistConduits(cached);
      location.href = 'cableschedule.html?e2e=1';
    }).catch(() => {})
  ]);
  await readBackDone(page);
  const arrived = await page.evaluate(() => globalThis.loadConduits().conduits[0].conduit_id) === 'WRITTEN-AS-THE-PAGE-CLOSED';
  if (canHold) {
    expect(arrived).toBe(true);
    await expect(page.locator('.ctr-quota-banner')).toHaveCount(0);
  } else if (!arrived) {
    // Without the Navigation API a write can be lost to the unload, but never silently.
    await expect(page.locator('.ctr-quota-banner')).toContainText('had not finished writing');
  }
});

test('another open tab receives a change to a value kept in IndexedDB', async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.goto(`${origin}/index.html?e2e=1`);
  await writeLargeConduitCache(page);
  const other = await context.newPage();
  await other.goto(`${origin}/cableschedule.html?e2e=1`);
  await readBackDone(other);
  expect(await other.evaluate(() => globalThis.loadConduits().conduits[0].conduit_id)).toBe('C-0');
  await page.evaluate(() => {
    const cached = globalThis.loadConduits();
    cached.conduits[0].conduit_id = 'CHANGED-IN-THE-FIRST-TAB';
    globalThis.persistConduits(cached);
  });
  await expect.poll(() => other.evaluate(() => globalThis.loadConduits().conduits[0].conduit_id), { timeout: 30_000 })
    .toBe('CHANGED-IN-THE-FIRST-TAB');
});

test('a moved value that IndexedDB no longer holds is reported, and the project can be saved again', async ({ page }) => {
  await page.goto(`${origin}/index.html?e2e=1`);
  // The index lists a moved project record that IndexedDB does not hold (cleared by the browser, say).
  await page.evaluate(key => {
    localStorage.removeItem('CTR_PROJECT_V1');
    localStorage.setItem(key, JSON.stringify({ next: 4, keys: { CTR_PROJECT_V1: 4 } }));
  }, INDEX_KEY);
  await page.goto(`${origin}/index.html?e2e=1`);
  await readBackDone(page);
  await expect(page.locator('.ctr-quota-banner')).toContainText('could not be found');
  expect(await movedKeys(page)).toEqual([]);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('CTR_PROJECT_V1') !== null)).toBe(true);
});

test('every page starts its shell the same way while a project is read back from IndexedDB', async ({ page }) => {
  test.setTimeout(900_000);
  const pages = (await fs.readdir(root)).filter(name => name.endsWith('.html')).sort();
  const visit = async name => {
    const errors = [];
    const onError = error => errors.push(String(error?.message || error));
    page.on('pageerror', onError);
    await page.goto(`${origin}/${name}`, { waitUntil: 'load' });
    await readBackDone(page);
    // Let DOMContentLoaded/load handlers (including the ones run late) and deferred work run.
    await page.waitForTimeout(250);
    const state = await page.evaluate(() => ({
      shell: Object.keys(globalThis.__ctrSharedShellFeatures || {}).sort(),
      visual: document.body?.dataset.pageVisual || '',
      theme: document.body?.dataset.theme || '',
      workflowNav: Boolean(document.querySelector('.workflow-step-nav')),
      navLinks: document.querySelectorAll('nav a[href]').length,
      waited: Boolean(window[Symbol.for('cabletrayroute.lateReadyListeners')])
    }));
    page.off('pageerror', onError);
    return { ...state, errors };
  };

  const plain = {};
  for (const name of pages) plain[name] = await visit(name);

  // Move the project record the pages wrote to IndexedDB, as a quota refusal would.
  await page.goto(`${origin}/index.html?e2e=1`);
  await page.evaluate(async key => {
    const value = localStorage.getItem('CTR_PROJECT_V1');
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('ctr-storage-overflow', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('values');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('values', 'readwrite');
      transaction.objectStore('values').put({ value, gen: 1 }, 'CTR_PROJECT_V1');
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    localStorage.removeItem('CTR_PROJECT_V1');
    localStorage.setItem(key, JSON.stringify({ next: 1, keys: { CTR_PROJECT_V1: 1 } }));
  }, INDEX_KEY);

  const waited = [];
  const differences = [];
  for (const name of pages) {
    const { waited: didWait, errors, ...state } = await visit(name);
    const { waited: _plainWaited, errors: plainErrors, ...expected } = plain[name];
    if (didWait) waited.push(name);
    if (JSON.stringify(state) !== JSON.stringify(expected)) differences.push(`${name}: ${JSON.stringify(state)} != ${JSON.stringify(expected)}`);
    const newErrors = errors.filter(error => !plainErrors.includes(error));
    if (newErrors.length) differences.push(`${name} errors: ${newErrors.join(' | ')}`);
  }
  expect(pages.length).toBeGreaterThan(90);
  expect(differences).toEqual([]);
  // Every page that loads project storage waited for the read-back.
  expect(waited.length).toBeGreaterThan(80);
  expect(await movedKeys(page)).toContain('CTR_PROJECT_V1');
});
