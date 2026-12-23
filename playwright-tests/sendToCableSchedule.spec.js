/** Auto-Size takes a circuit from the open project and writes the size back only after a confirm. */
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
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-send-back-'));
  const app = await createApp({ dataDir, staticRoot: process.cwd(), enforceHttps: false, rateLimit: { windowMs: 60_000, max: 100_000 } });
  server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir && path.basename(dataDir).startsWith('ctr-send-back-')) await fs.rm(dataDir, { recursive: true, force: true });
});

test('a circuit fills Auto-Size and its size goes back to the schedule', async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  await page.goto(`${base}/samplegallery.html`);
  await page.getByRole('button', { name: 'Start guided Project Workflow Core sample project' }).click();
  await expect(page.locator('#project-sync-status')).toHaveText('Saved');

  await page.goto(`${base}/autosize.html`);
  await page.locator('#feeder-project-item').selectOption({ label: 'Circuit · CBL-MCC-PMP-101' });
  await expect(page.locator('#feeder-amps')).toHaveValue('28.61');
  await expect(page.locator('#row-amps .value-source')).toContainText('From Load List');
  await page.locator('#feeder-amps').fill('30');
  await expect(page.locator('#row-amps .value-source')).toContainText('Typed here');
  await page.locator('#row-amps .value-source button').click();
  await expect(page.locator('#feeder-amps')).toHaveValue('28.61');

  await page.locator('#panel-feeder button[type="submit"]').click();
  await page.getByRole('button', { name: 'Send this size to CBL-MCC-PMP-101' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send this size to CBL-MCC-PMP-101' });
  await expect(dialog.locator('tbody tr').filter({ hasText: 'Conductor size' }).first()).toContainText('#4 AWG');
  await dialog.getByRole('button', { name: /^Write \d+ changes?$/ }).click();
  await expect(page.locator('#feeder-results [role="status"]')).toContainText('in the Cable Schedule');
  const size = await page.evaluate(() => window.dataStore.getCables().find(cable => cable.tag === 'CBL-MCC-PMP-101').conductor_size);
  expect(size).toBe('#8 AWG');
});
