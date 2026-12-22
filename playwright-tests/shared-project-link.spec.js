import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

test.use({ serviceWorkers: 'block' });
let server;
let base;
let dataDir;

test.beforeAll(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-shared-link-'));
  const app = await createApp({ dataDir, staticRoot: process.cwd(), enforceHttps: false, rateLimit: { windowMs: 60_000, max: 500 } });
  server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

const ready = page => page.waitForFunction(() => window.__ctrProjectReady === true && Boolean(window.dataStore?.exportProject));

test('an edit link opens the shared project and sends changes back (S4)', async ({ page, request }) => {
  test.setTimeout(60_000);
  await page.goto(`${base}/oneline.html`);
  await ready(page);
  const data = await page.evaluate(() => {
    const project = window.dataStore.exportProject();
    return { ...project, cables: [{ id: 'c1', tag: 'SHARED-CABLE' }] };
  });

  const credentials = { username: 'owner', password: 'SharedLink123!' };
  await request.post(`${base}/signup`, { data: credentials });
  const { csrfToken } = await (await request.post(`${base}/login`, { data: credentials })).json();
  const headers = { 'X-CSRF-Token': csrfToken };
  expect((await request.post(`${base}/projects/Plant%205`, { headers, data: { data } })).ok()).toBeTruthy();
  const link = await (await request.post(`${base}/projects/Plant%205/snapshots`, { headers, data: { mode: 'edit' } })).json();

  await page.goto(link.url);
  const dialog = page.getByRole('dialog', { name: 'Open shared project?' });
  await expect(dialog).toContainText('Plant 5 (shared)');
  await Promise.all([
    page.waitForEvent('load'),
    dialog.getByRole('button', { name: 'Open', exact: true }).click(),
  ]);
  await ready(page);
  expect(page.url()).not.toContain('snapshotToken');
  expect(await page.evaluate(() => window.dataStore.getCables().map(cable => cable.tag))).toEqual(['SHARED-CABLE']);

  await page.evaluate(() => window.dataStore.setCables([{ id: 'c1', tag: 'EDITED-BY-GUEST' }]));
  await page.locator('.shared-project-bar').getByRole('button', { name: 'Send changes' }).click();
  await expect(page.locator('.shared-project-bar')).toContainText('Your changes are in the shared project "Plant 5".');
  const saved = await (await request.get(`${base}/projects/Plant%205`, { headers })).json();
  expect(saved.data.cables[0].tag).toBe('EDITED-BY-GUEST');
});
