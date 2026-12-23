/**
 * Each tool used once by someone with no project: an ordinary URL (no `?e2e`)
 * in an empty browser. The result is drawn with the "Not saved" line and no
 * project dialog. The last test saves one to a new project.
 * tests/oneOffPages.test.mjs checks the same pages in more detail under Node.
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
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-one-off-'));
  const app = await createApp({ dataDir, staticRoot: process.cwd(), enforceHttps: false, rateLimit: { windowMs: 60_000, max: 2000 } });
  server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir && path.basename(dataDir).startsWith('ctr-one-off-')) await fs.rm(dataDir, { recursive: true, force: true });
});

const submit = form => `${form} button[type="submit"]`;
const RUN_BUTTONS = {
  battery: submit('#battery-form'),
  bessHazard: '#calculate-btn',
  busdust: '#calculate-btn',
  cablethermalenv: '#ctenv-run-btn',
  capacitorbank: submit('#cap-bank-form'),
  cathodicprotection: submit('#cp-form'),
  conduitbend: '#run-btn',
  dcshortcircuit: submit('#dc-sc-form'),
  derinterconnect: '#run-study-btn',
  differentialprotection: '#run-btn',
  dissimilarmetals: submit('#dissimilar-metals-form'),
  frequencyscan: submit('#freq-scan-form'),
  harmonics: '#fs-run-btn',
  hazareaclassification: '#run-study-btn',
  heattracesizing: 'button[type="submit"][form="heat-trace-form"]',
  ibr: '#pv-run-btn',
  iec60287: submit('#iec60287-form'),
  insulationcoordination: submit('#inscoord-form'),
  lighting: '#calculate-btn',
  lightningprotection: '#run-btn',
  optimalpowerflow: '#run-btn',
  sagtension: '#run-btn',
  seismicBracing: '#calcBtn',
  structuralcombinations: '#calc-btn',
  substationlayout: '#run-btn',
  sustainability: '#calculate-btn',
  transientstability: '#calc-btn',
  voltageflicker: submit('#flicker-form'),
  voltagestability: '#run-btn',
  windload: '#calc-btn',
};

/** Values a page asks for before it gives a result, because it has no safe default. */
const TYPE_FIRST = {
  conduitbend: { '.bend-dim': '6' },
  seismicBracing: { '#sds': '1', '#sd1': '0.6', '#wpPerFt': '30' },
  structuralcombinations: { '#tray-weight': '8', '#cable-weight': '22', '#wind-speed': '115', '#sds': '1', '#sd1': '0.6', '#span-length': '10' },
  substationlayout: { '.e-tag': 'TX-1', '.e-kv': '138' },
  windload: { '#wind-speed': '115' },
};
/** Pages that start empty and offer an example. */
const EXAMPLE_BUTTONS = { hazareaclassification: '#haz-example-btn' };

async function openBlank(page, name) {
  await page.goto(`${base}/${name}.html`);
  await page.waitForFunction(() => Boolean(window.dataStore));
}

const line = page => page.locator('#unsaved-result-line');
const result = page => page.locator('#unsaved-result-line + *');

for (const [name, button] of Object.entries(RUN_BUTTONS)) {
  test(`${name} shows its result with no project open`, async ({ page }) => {
    await openBlank(page, name);
    for (const [field, value] of Object.entries(TYPE_FIRST[name] || {})) await page.locator(field).first().fill(value);
    if (EXAMPLE_BUTTONS[name]) await page.locator(EXAMPLE_BUTTONS[name]).click();
    await page.locator(button).first().click();
    // Cathodic Protection stores its form in the browser, so its result can be kept with it.
    await expect(line(page)).toContainText(name === 'cathodicprotection' ? /Not saved\. This result is lost|Kept in this browser with what you typed/ : 'Not saved. This result is lost when you leave this page.');
    await expect(result(page)).toBeVisible();
    await expect(page.locator(button).first()).toBeEnabled();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('generator sizing and cyber compliance run on what was typed', async ({ page }) => {
  await openBlank(page, 'generatorsizing');
  await page.locator('#add-load-btn').click();
  await page.locator('.load-kw').first().fill('250');
  await page.locator(submit('#gen-sizing-form')).click();
  await expect(line(page)).toContainText('Not saved.');

  await openBlank(page, 'cybercompliance');
  await page.locator('#run-cyber-study-btn').click();
  await expect(page.locator('#cyber-summary')).toContainText('Nothing to assess yet.');
  await page.locator('#add-cyber-asset-btn').click();
  await page.locator('#cyber-assets tbody input').first().fill('RELAY-1');
  await page.locator('#run-cyber-study-btn').click();
  // The assets are records, so they are kept in this browser, and the result with them.
  await expect(line(page)).toContainText('Not in a project. Kept in this browser with what you typed.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a result is saved to a new project with the inputs that were typed', async ({ page }) => {
  await openBlank(page, 'battery');
  await page.locator('#runtime-hours').fill('3');
  await page.locator(submit('#battery-form')).click();

  // A result of other inputs can't be saved.
  await page.locator('#runtime-hours').fill('4');
  await expect(line(page)).toContainText('Inputs changed. Run again before you save.');
  await expect(line(page).getByRole('button', { name: 'Save to a project' })).toBeDisabled();
  await page.locator('#runtime-hours').fill('3');
  await page.locator(submit('#battery-form')).click();
  await expect(line(page)).toContainText('This result is lost when you leave this page.');

  // Cancel leaves the result on the page.
  await line(page).getByRole('button', { name: 'Save to a project' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save to a project' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(line(page)).toContainText('Not saved.');
  await expect(result(page)).toBeVisible();

  await line(page).getByRole('button', { name: 'Save to a project' }).click();
  await dialog.getByRole('textbox').fill('One-off battery');
  const reloaded = page.waitForEvent('load');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await reloaded;
  await expect(line(page)).toContainText('Saved to "One-off battery".');
  await expect(page.locator('#runtime-hours')).toHaveValue('3');
  await expect(result(page)).toBeVisible();
  await expect(page.locator('.study-global-freshness')).toHaveAttribute('data-study-lifecycle-state', 'current');

  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(window.dataStore?.getStudies().batterySizing))).toBe(true);
});
