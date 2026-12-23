/**
 * Schedules used with no project open, on ordinary URLs (no `?e2e`): entries
 * survive reloads and page changes, a project opened meanwhile gets none of
 * them, and "Save as a project" takes them all in. Then the quick calculation
 * switch. tests/scratchWorkspace.test.mjs covers the data-loss cases in Node.
 */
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
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-scratch-'));
  const app = await createApp({ dataDir, staticRoot: process.cwd(), enforceHttps: false, rateLimit: { windowMs: 60_000, max: 2000 } });
  server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir && path.basename(dataDir).startsWith('ctr-scratch-')) await fs.rm(dataDir, { recursive: true, force: true });
});

const lines = page => page.locator('#workspace-lines');

async function openPage(page, file) {
  await page.goto(`${base}/${file}`);
  await page.waitForFunction(() => window.__ctrProjectReady === true && Boolean(window.dataStore));
}

async function addEquipment(page, tag) {
  // An empty list offers its own button.
  await page.locator('#empty-add-equipment-btn:visible, #add-row-btn:visible').first().click();
  const dialog = page.getByRole('dialog', { name: 'Add Equipment' });
  await dialog.locator('[name="tag"]').fill(tag);
  await dialog.locator('[name="voltage"]').fill('480');
  await dialog.getByRole('button', { name: 'Add Equipment' }).click();
}

const equipmentTags = page => page.evaluate(() => window.dataStore.getEquipment().map(row => row.tag));

test('entries are kept without a project, set aside for one, and saved as one', async ({ page }) => {
  test.setTimeout(90_000); // nine page loads
  await openPage(page, 'equipmentlist.html');
  await expect(lines(page)).toContainText('Not in a project. What you enter is kept in this browser.');
  await addEquipment(page, 'SWBD-1');
  await expect(lines(page)).toContainText('Not in a project. Kept in this browser.');
  await expect(page.getByRole('dialog', { name: 'Create New Project' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#equipment-table tbody tr').first().locator('td[data-column-key="tag"] input')).toHaveValue('SWBD-1');

  await openPage(page, 'loadlist.html');
  await expect.poll(() => equipmentTags(page)).toEqual(['SWBD-1']);

  // A project starts empty and the entry waits.
  await page.evaluate(() => { window.dataStore.createNewProject('Plant'); });
  await openPage(page, 'equipmentlist.html#Plant');
  await expect.poll(() => equipmentTags(page)).toEqual([]);
  await expect(lines(page)).toContainText('Typed with no project open and still kept in this browser: 1 equipment item.');

  await page.locator('.project-actions-trigger').click();
  const reloaded = page.waitForEvent('load');
  await page.getByRole('menuitem', { name: 'Close Project' }).click();
  await reloaded;
  await expect.poll(() => equipmentTags(page)).toEqual(['SWBD-1']);
  expect(new URL(page.url()).hash).toBe('');

  await lines(page).getByRole('button', { name: 'Save as a project' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save as a project' });
  await dialog.getByRole('textbox').fill('From scratch');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('dialog', { name: 'Project Saved' }).getByRole('button').last().click();
  await expect(page.locator('#project-display')).toContainText('From scratch');
  await expect(page.locator('#project-sync-status')).toHaveText('Saved');
  await expect(lines(page)).toHaveCount(0);
  await page.reload();
  await expect.poll(() => equipmentTags(page)).toEqual(['SWBD-1']);
});

test('the line fits a narrow window and works by keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await openPage(page, 'equipmentlist.html');
  await page.evaluate(() => window.dataStore.setEquipment([{ tag: 'SWBD-1' }]));
  const save = lines(page).getByRole('button', { name: 'Save as a project' });
  await expect(save).toBeVisible();
  const box = await lines(page).boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(391);
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Save as a project' })).toBeVisible();
});

test('a quick calculation stays out of the project until it is saved', async ({ page }) => {
  await openPage(page, 'battery.html');
  await page.evaluate(() => { window.dataStore.createNewProject('Plant'); });
  await openPage(page, 'battery.html#Plant');
  await page.reload();
  const quick = page.getByRole('switch', { name: 'Quick calculation' });
  await expect(quick).toHaveAttribute('aria-checked', 'false');
  await quick.click();
  await expect(quick).toHaveAttribute('aria-checked', 'true');
  await page.locator('#runtime-hours').fill('3');
  await page.locator('#battery-form button[type="submit"]').click();
  await expect(lines(page)).toContainText('It is lost when you leave this page.');
  const stored = () => page.evaluate(() => /batterySizing/.test(localStorage.getItem('base:studyResults') || ''));
  expect(await stored()).toBe(false);
  await lines(page).getByRole('button', { name: 'Save to project' }).click();
  await expect(lines(page)).toContainText('Saved to "Plant".');
  await expect.poll(stored).toBe(true);
});
