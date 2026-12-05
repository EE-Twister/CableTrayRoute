import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pageUrl = file => 'file://' + path.join(path.join(__dirname, '..'), file);

test('an S&C catalog number plots the curve it is linked to', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('tcc.html?e2e=1'));
  await page.click('#device-modal-btn');
  await page.getByRole('button', { name: /^Fuse \(\d+\)$/ }).click();
  await page.getByRole('button', { name: /^S&C Electric \(\d+\)$/ }).click();
  const row = page.locator('.device-model-item', { hasText: 'S&C SMU-20 fuse unit 702003' });
  await row.locator('input[type="checkbox"]').evaluate(input => input.click());
  await page.getByRole('button', { name: 'Done' }).click();
  await page.click('#plot-btn');
  // 702003 is a bare catalog number with no curve of its own; its 3K curve comes from the linked record
  // the sample breaker is already plotted; the fuse is the second curve, and a record with no curve draws an empty path
  await expect(page.locator('.tcc-device-layer path[tabindex="0"]')).toHaveCount(2);
  await expect(page.locator('.tcc-device-layer path[tabindex="0"]').nth(1)).toHaveAttribute('d', /.+/);
});
