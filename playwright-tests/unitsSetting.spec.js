import { test, expect } from '@playwright/test';

// Only a real browser shows that a field's own value, the form's data and the number on screen
// stay apart while the Units setting is metric. unitsBothWays.test.mjs checks the results.

async function chooseUnits(page, units) {
  await page.locator('#settings-btn').click();
  await expect(page.locator('#unit-select')).toBeVisible();
  await page.selectOption('#unit-select', units);
  await page.keyboard.press('Escape');
}

test('a page shows metric while its script reads US units', async ({ page }) => {
  await page.goto('windload.html');
  await page.waitForFunction(() => Boolean(window.dataStore));
  await page.locator('#tray-height').fill('30');
  await page.locator('#wind-speed').fill('115');
  await chooseUnits(page, 'metric');

  const height = page.locator('#tray-height');
  // 30 ft x 0.3048 = 9.144 m. The box shows it short, and the page still works with 30 ft.
  await expect(height).toHaveValue(/^9\.14/);
  await expect(page.locator('label[for="tray-height"]')).toContainText('(m)');
  expect(await page.evaluate(() => document.getElementById('tray-height').value)).toBe('30');

  // 15.24 m = 50 ft, typed the way a person types it
  await height.fill('');
  await height.pressSequentially('15.24');
  expect(await page.evaluate(() => document.getElementById('tray-height').value)).toBe('50');
  expect(await page.evaluate(() => {
    const form = document.createElement('form');
    const field = document.getElementById('tray-height');
    const home = field.nextSibling;
    const parent = field.parentNode;
    field.name = 'height';
    form.append(field);
    document.body.append(form);
    const sent = new FormData(form).get('height');
    parent.insertBefore(field, home);
    form.remove();
    return sent;
  })).toBe('50');

  await page.locator('#calc-btn').click();
  await expect(page.locator('#results')).toContainText('15.2 m');

  await chooseUnits(page, 'imperial');
  await expect(height).toHaveValue('50');
  await expect(page.locator('#results')).toContainText('50 ft');
});

test('the Units setting stays after a reload and says what it changes', async ({ page }) => {
  await page.goto('supportspan.html');
  await page.waitForFunction(() => Boolean(window.dataStore));
  await chooseUnits(page, 'metric');
  await page.reload();
  await expect(page.locator('label[for="cableWeightPerFt"]')).toContainText('kg/m');
  await page.locator('#settings-btn').click();
  await expect(page.locator('#unit-select')).toHaveValue('metric');
  await expect(page.locator('#unit-select-note')).toContainText('on this page. Saved values and results stay the same.');
});

test('the Units setting is hidden where nothing on the page uses it', async ({ page }) => {
  await page.goto('custom-components.html');
  await page.locator('#settings-btn').click();
  await expect(page.locator('#unit-select')).toBeHidden();
});
