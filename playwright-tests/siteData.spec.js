/**
 * What only a browser can show of the site data: one page saves it and the next one shows it, the old address of
 * Load Combinations opens the same project, and the strip and the chart fit a narrow window.
 * tests/siteStrip.test.mjs covers the values under Node.
 */
import { test, expect } from '@playwright/test';
import { startStaticServer } from './staticServer.helper.js';

let server;
test.beforeAll(async () => { server = await startStaticServer(process.cwd()); });
test.afterAll(async () => { await server?.close(); });

const open = (page, name, more = '') => page.goto(server.url(`${name}.html?e2e=1${more}`));
const strip = page => page.getByRole('region', { name: 'Site data' });

test('site data entered on one page is on the next, with its source', async ({ page }) => {
  await open(page, 'windload', '&e2e_reset=1');
  await strip(page).getByRole('button', { name: 'Edit site data' }).click();
  await strip(page).getByLabel('Basic wind speed V (mph)').fill('120');
  await strip(page).getByRole('button', { name: 'Save site data' }).click();
  await expect(page.locator('#wind-speed')).toHaveValue('120');
  await expect(page.locator('#wind-speed ~ .value-source .value-source__text').first()).toContainText('From site data');

  await open(page, 'structuralcombinations');
  await expect(page.locator('#wind-speed')).toHaveValue('120');
  await expect(page.locator('#wind-speed ~ .value-source .value-source__text').first()).toContainText('From site data');
});

test('the old addresses open Load Combinations and keep what follows them', async ({ page }) => {
  for (const name of ['seismicwindcombined', 'loadcombinations']) {
    await page.goto(server.url(`${name}.html?e2e=1#Plant`));
    await page.waitForURL(/structuralcombinations(\.html)?\?e2e=1#Plant$/);
    await expect(page.locator('h1')).toHaveText('Load Combinations');
  }
});

test('the strip and the chart fit a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 900 });
  await open(page, 'structuralcombinations', '&e2e_reset=1');
  await page.locator('#wind-speed').fill('115');
  await page.locator('#sds').fill('1');
  await page.locator('#sd1').fill('0.6');
  await page.locator('#span-length').fill('10');
  await page.locator('#vert-capacity').fill('60');
  await page.locator('#calc-btn').click();
  await expect(page.locator('#results svg').first()).toBeVisible();
  await strip(page).getByRole('button', { name: 'Edit site data' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});
