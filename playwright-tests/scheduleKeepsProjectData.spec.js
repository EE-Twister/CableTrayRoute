/**
 * What only a browser can show about the schedules: the headings stay over their own cells when the
 * product catalog loads after the table, and a sample asks before it replaces a project's rows.
 */
import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';
import { startStaticServer } from './staticServer.helper.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let site;

test.use({ serviceWorkers: 'block' });
test.beforeAll(async () => { site = await startStaticServer(root); });
test.afterAll(async () => { await site?.close(); });

const TRAY = {
  tray_id: 'TR-1', start_x: 0, start_y: 0, start_z: 12, end_x: 40, end_y: 0, end_z: 12,
  inside_width: 24, tray_depth: 4, tray_type: 'Ladder (50 % fill)', material: 'Steel'
};

async function openWithTray(page) {
  await page.goto(site.url('racewayschedule.html?e2e=1&e2e_reset=1'));
  await page.waitForSelector('[data-raceway-ready="1"]');
  await page.evaluate(tray => {
    window.projectStorage.writeScenarioValue('traySchedule', [tray]);
  }, TRAY);
  await page.goto(site.url('racewayschedule.html?e2e=1'));
  await expect(page.locator('#trayTable tbody tr')).toHaveCount(1);
}

test('tray headings stay over their own cells when the catalog loads late', async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/data/manufacturer_catalog.json*', async route => {
    await held;
    await route.continue();
  });
  await openWithTray(page);
  const catalogLoaded = page.waitForResponse(/\/data\/manufacturer_catalog\.json/);
  release();
  await catalogLoaded;

  const width = page.locator('#trayTable tbody tr [name="inside_width"]');
  const heading = page.locator('#trayTable th[data-column-key="inside_width"]');
  await expect(width).toBeVisible();
  await expect(heading).toBeVisible();
  await expect(page.locator('#trayTable tbody tr [name="start_x"]')).toBeHidden();
  await expect(page.locator('#trayTable th[data-column-key="start_x"]')).toBeHidden();
  const [cellBox, headingBox] = [await width.boundingBox(), await heading.boundingBox()];
  const middle = cellBox.x + cellBox.width / 2;
  expect(middle).toBeGreaterThan(headingBox.x);
  expect(middle).toBeLessThan(headingBox.x + headingBox.width);

  await width.selectOption('36');
  await expect.poll(() => page.evaluate(() => {
    const [tray] = window.projectStorage.readScenarioValue('traySchedule');
    return [Number(tray.inside_width), Number(tray.start_x), Number(tray.start_z)];
  })).toEqual([36, 0, 12]);
});

test('a sample asks before it replaces raceways and can open as a practice project', async ({ page }) => {
  await openWithTray(page);
  const dialog = page.getByRole('dialog', { name: 'Replace 1 tray?' });
  await page.click('#raceway-load-samples');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#trayTable tbody tr [name="tray_id"]')).toHaveValue('TR-1');

  await page.click('#raceway-load-samples');
  await dialog.getByRole('button', { name: 'Open as a practice project' }).click();
  // The work above was never saved as a project, so leaving it is asked about.
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect.poll(() => page.evaluate(() => window.projectStorage?.getProjectState?.().name)).toBe('Sample raceways practice');
  await expect(page.locator('#conduitTable tbody tr')).not.toHaveCount(0);
});
