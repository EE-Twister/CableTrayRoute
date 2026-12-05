import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const pageUrl = file => 'file://' + path.join(root, file);

/** Two 13.8 kV utilities, a main breaker to each bus, and a normally-open tie between the buses. */
const doubleEnded = () => ({
  activeSheet: 0,
  sheets: [{
    name: 'Transfer fixture',
    components: [
      { id: 'UA', type: 'utility_source', subtype: 'utility_source', label: 'UTIL-A', x: 100, y: 40, voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MA' }] },
      { id: 'MA', type: 'breaker', subtype: 'breaker', label: 'MAIN-A', x: 100, y: 140, props: { state: 'closed' }, connections: [{ target: 'BA' }] },
      { id: 'BA', type: 'bus', subtype: 'Bus', label: 'BUS-A', x: 100, y: 240, voltage: 13800, interrupt_rating_ka: 25, connections: [{ target: 'TIE' }] },
      { id: 'TIE', type: 'breaker', subtype: 'breaker', label: 'TIE-AB', x: 260, y: 240, props: { state: 'open', normally_open: true }, connections: [{ target: 'BB' }] },
      { id: 'BB', type: 'bus', subtype: 'Bus', label: 'BUS-B', x: 420, y: 240, voltage: 13800, interrupt_rating_ka: 25, connections: [] },
      { id: 'MB', type: 'breaker', subtype: 'breaker', label: 'MAIN-B', x: 420, y: 140, props: { state: 'closed' }, connections: [{ target: 'BB' }] },
      { id: 'UB', type: 'utility_source', subtype: 'utility_source', label: 'UTIL-B', x: 420, y: 40, voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MB' }] }
    ]
  }]
});

async function openReviewMenu(page) {
  await page.waitForTimeout(200);
  await page.locator('summary.command-menu-trigger', { hasText: /^Review/ }).first().click();
}

test.describe('Transfer Study dialog', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(diagram => {
      if (localStorage.getItem('transferStudySeeded')) return;
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem('transferStudySeeded', 'true');
      localStorage.setItem('onelineTourDone', 'true');
      localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
    }, doubleEnded());
    await page.goto(pageUrl('oneline.html?e2e=1'));
    await page.waitForSelector('[data-oneline-ready="1"]');
  });

  test('a closed-transition transfer shows the paralleled step over duty, and the sequence can be edited', async ({ page }) => {
    await openReviewMenu(page);
    await page.locator('#transfer-study-btn').click();
    const dialog = page.getByRole('dialog', { name: 'Transfer Study' });
    await expect(dialog).toBeVisible();

    // running with no step says what to do
    await dialog.locator('#transfer-run').click();
    await expect(dialog).toContainText('Add at least one step');

    await dialog.locator('#transfer-suggest').click();
    await expect(dialog.getByLabel('Step 1 operation 1 device')).toHaveValue('TIE');
    await expect(dialog.getByLabel('Step 1 operation 1 action')).toHaveValue('closed');

    await dialog.locator('#transfer-run').click();
    const results = dialog.locator('#transfer-results');
    await expect(results.getByRole('status').first()).toContainText('exceed');
    const steps = results.getByRole('table', { name: 'Transfer study steps' });
    await expect(steps).toContainText('Initial state');
    await expect(steps).toContainText('1. Close TIE-AB');
    await expect(steps).toContainText('Yes: sources in parallel');
    const worst = results.getByRole('table', { name: 'Worst-case duty by bus' });
    await expect(worst.getByRole('row', { name: /BUS-A/ })).toContainText('Over duty');
    await expect(worst.getByRole('row', { name: /BUS-A/ })).toContainText('1. Close TIE-AB');

    // add an open-transition step: open main B, which leaves nothing dead while the tie is closed
    await dialog.locator('#transfer-add-step').click();
    await dialog.getByLabel('Step 2 name').fill('Open main B');
    await dialog.getByLabel('Add an operation to step 2').click();
    await dialog.getByLabel('Step 2 operation 1 device').selectOption({ label: 'MAIN-B (closed now)' });
    await dialog.getByLabel('Step 2 operation 1 action').selectOption('open');
    await dialog.locator('#transfer-run').click();
    await expect(steps).toContainText('2. Open main B');

    // remove the paralleled step: only the single-source steps remain, so nothing is over duty
    await dialog.getByRole('button', { name: 'Remove step 1', exact: true }).click();
    await dialog.locator('#transfer-run').click();
    await expect(results.getByRole('status').first()).toContainText('No bus with a rating entered exceeds');
  });

  test('keeps the steps with the project across a reload', async ({ page }) => {
    await openReviewMenu(page);
    await page.locator('#transfer-study-btn').click();
    const dialog = page.getByRole('dialog', { name: 'Transfer Study' });
    await dialog.locator('#transfer-suggest').click();
    await expect(dialog.getByLabel('Step 1 name')).toHaveValue('Close TIE-AB');
    await dialog.getByRole('button', { name: 'Close' }).last().click();
    await expect(dialog).toBeHidden();

    await page.reload();
    await page.waitForSelector('[data-oneline-ready="1"]');
    await openReviewMenu(page);
    await page.locator('#transfer-study-btn').click();
    await expect(page.getByRole('dialog', { name: 'Transfer Study' }).getByLabel('Step 1 name')).toHaveValue('Close TIE-AB');
  });
});
