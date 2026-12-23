import { test, expect } from '@playwright/test';
import { fillEMFInputs, navigateForE2E, runEMFCalculate, setupEMFPage } from './nextFeatures.helpers.js';

// tests/resultFreshness.test.mjs covers every page. Only a browser can show that the styles hide the
// old result, and that the page works in dark mode and at its real event order.
test.describe('a result never stays on screen for other inputs', () => {
  test('EMF calculates again while the current is typed', async ({ page }) => {
    await setupEMFPage(page);
    await fillEMFInputs(page, { loadCurrent: '100' });
    await runEMFCalculate(page);
    const results = page.locator('#results');
    const before = await results.innerText();
    await fillEMFInputs(page, { loadCurrent: '20000' });
    await expect(results).toBeVisible();
    expect(await results.innerText()).not.toBe(before);
    await expect(page.locator('.result-outdated')).toHaveCount(0);
  });

  test('DER Interconnection hides the old verdict until the next run', async ({ page }) => {
    await navigateForE2E(page, 'derinterconnect.html');
    await page.locator('#run-study-btn').click();
    await expect(page.locator('#study-results')).toBeVisible();
    await page.locator('#ai-trip-time').fill('3');
    await expect(page.locator('#overall-badge')).toBeHidden();
    await expect(page.locator('.result-outdated')).toBeVisible();
    await expect(page.locator('.result-outdated')).toContainText('Inputs changed. Run again.');
    await page.locator('#run-study-btn').click();
    await expect(page.locator('#summary-tbody')).toContainText('3.00 s');
    await expect(page.locator('#overall-badge')).toBeVisible();
    await expect(page.locator('.result-outdated')).toHaveCount(0);
  });

  test('Hazardous Area hides both result lists', async ({ page }) => {
    await navigateForE2E(page, 'hazareaclassification.html');
    await page.locator('#haz-example-btn').click();
    await page.locator('#run-study-btn').click();
    await expect(page.locator('#area-results')).toBeVisible();
    await page.locator('#haz-layout-width').fill('90');
    await expect(page.locator('#area-results')).toBeHidden();
    await expect(page.locator('.result-outdated').first()).toBeVisible();
    await page.locator('#run-study-btn').click();
    await expect(page.locator('#area-results')).toBeVisible();
    await expect(page.locator('.result-outdated')).toHaveCount(0);
  });
});
