/** What only a browser shows of the quick network and the typed tables: layout on a phone, pasting, and that nothing is kept. */
import { test, expect } from '@playwright/test';

const noSidewaysScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test('a fault current without a drawing, on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 900 });
  await page.goto('shortCircuit.html?e2e=1&e2e_reset=1');
  await expect(page.locator('#quick-network')).toBeVisible();
  await page.click('#quick-example-btn');
  await expect(page.locator('#quick-answer')).toContainText('The fault current at the equipment is 28.1 kA.');
  await expect(page.locator('#quick-sketch svg')).toBeVisible();
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.reload();
  await expect(page.locator('#quick-answer')).toContainText('Not checked');
});

test('the worker, the boundary and the clearing time of an arc flash', async ({ page }) => {
  await page.goto('arcFlash.html?e2e=1&e2e_reset=1');
  await page.click('#quick-example-btn');
  await expect(page.locator('#quick-answer')).toContainText('cal/cm²');
  await expect(page.locator('#quick-energy-chart svg')).toBeVisible();
});

test('cables pasted into a cell of the voltage drop table', async ({ page }) => {
  await page.goto('voltagedropstudy.html?e2e=1&e2e_reset=1');
  await page.locator('#vd-tag-1').focus();
  await page.evaluate(() => {
    const data = new DataTransfer();
    const text = 'Cable\tSize\tLength (ft)\tCurrent\tVoltage\tPF\nFDR-1\t500 kcmil\t300\t320\t480\t0.85';
    data.setData('text/plain', text);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, data: text, dataType: 'text/plain', bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#vd-length-1')).toHaveValue('300');
  await expect(page.locator('#typed-cables-answer')).toContainText('1.51%');
});

test('one pull and one price without a project', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 900 });
  await page.goto('pullcards.html?e2e=1&e2e_reset=1');
  await page.click('#tp-example-btn');
  await expect(page.locator('#tp-chart svg')).toBeVisible();
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.goto('costestimate.html?e2e=1&e2e_reset=1');
  await page.click('#typed-quantities [data-quick-do="example"]');
  await expect(page.locator('#cost-typed-answer')).toContainText('The estimate is $');
  await expect(page.locator('#typed-quantities .cost-split__bar')).toBeVisible();
  expect(await noSidewaysScroll(page)).toBe(true);
});
