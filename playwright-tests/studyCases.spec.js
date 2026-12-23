/**
 * Two cases of a study in a real browser: the page really opens again on the
 * other case, and the keyboard and a narrow window reach everything.
 * tests/studyCasePages.test.mjs checks every page under Node.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 500, height: 900 } });

let server;
let base;
let dataDir;

test.beforeAll(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-cases-'));
  const app = await createApp({ dataDir, staticRoot: process.cwd(), enforceHttps: false, rateLimit: { windowMs: 60_000, max: 2000 } });
  server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir && path.basename(dataDir).startsWith('ctr-cases-')) await fs.rm(dataDir, { recursive: true, force: true });
});

test('two battery cases keep their own inputs', async ({ page }) => {
  await page.goto(`${base}/battery.html`);
  await page.waitForFunction(() => Boolean(window.dataStore));
  const cases = page.locator('#study-cases');
  await expect(cases).toHaveCount(0);

  await page.locator('#runtime-hours').fill('3');
  await page.locator('#battery-form button[type="submit"]').click();
  await page.locator('#unsaved-result-line').getByRole('button', { name: 'Save to a project' }).click();
  const save = page.getByRole('dialog', { name: 'Save to a project' });
  await save.getByRole('textbox').fill('Two batteries');
  let loaded = page.waitForEvent('load');
  await save.getByRole('button', { name: 'Save', exact: true }).click();
  await loaded;

  await cases.getByRole('button', { name: 'New case' }).click();
  const dialog = page.getByRole('dialog', { name: 'New case' });
  await dialog.getByLabel('Name').fill('BAT-2');
  loaded = page.waitForEvent('load');
  await page.keyboard.press('Enter');
  await loaded;
  await expect(cases.getByRole('status')).toHaveText('Showing BAT-2, a copy of Case 1.');
  await expect(cases.locator('[aria-current="true"]')).toContainText('BAT-2');
  await page.locator('#runtime-hours').fill('8');

  loaded = page.waitForEvent('load');
  await cases.getByRole('button', { name: /^Case 1/ }).click();
  await loaded;
  await expect(page.locator('#runtime-hours')).toHaveValue('3');
  await expect(cases.getByRole('button', { name: /^BAT-2/ })).toContainText('Inputs changed');

  await cases.getByRole('button', { name: 'Compare' }).click();
  const table = page.getByRole('dialog').getByRole('table');
  await expect(table.getByRole('row', { name: /Required runtime/i })).toContainText('8');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
