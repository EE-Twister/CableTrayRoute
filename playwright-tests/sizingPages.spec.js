/**
 * What only a browser proves of the sizing pages: the answer is on the screen in a narrow window, and the drawing of a
 * duct bank shows the whole bank. What the pages say is checked without one in tests/sizingPages.test.mjs.
 */
import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const open = (page, file) => page.goto(`file://${path.join(root, file)}?e2e=1&e2e_reset=1`);
const sideways = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('at 500 px', () => {
  test.use({ viewport: { width: 500, height: 900 } });

  const RUNS = {
    'directburial.html': async page => { await page.locator('#db-run-btn').click(); return /^Lay 6 circuits/; },
    'intlCableSize.html': async page => { await page.locator('[data-method="C"]').click(); await page.locator('#loadAmps').fill('100'); await page.locator('#calcBtn').click(); return /^Use a 25 mm² copper XLPE cable/; },
    'demandschedule.html': async page => { await page.locator('.typed-kva').first().fill('40'); await page.locator('#run-btn').click(); return /^The demand is 40\.0 kVA/; },
    'sustainability.html': async page => { await page.locator('#typed-items-length-1').fill('1000'); await page.locator('#calculate-btn').click(); return /^The materials add up to/; },
  };
  for (const [file, run] of Object.entries(RUNS)) {
    test(`${file} answers first and does not move sideways`, async ({ page }) => {
      await open(page, file);
      const answer = await run(page);
      await expect(page.locator('.answer__headline').first()).toHaveText(answer);
      await expect.poll(() => sideways(page)).toBeLessThanOrEqual(1);
    });
  }
});

test('the drawing of a duct bank shows the whole bank', async ({ page }) => {
  await open(page, 'ductbankroute.html');
  await page.locator('#loadDuctbankExample').click();
  await expect(page.locator('#ductbank-answer .answer__headline')).toContainText('All 30 cables are within their limits');
  const hidden = () => page.evaluate(() => {
    const [frame, drawing] = ['gridWrapper', 'grid'].map(id => document.getElementById(id).getBoundingClientRect());
    return Math.max(drawing.right - frame.right, drawing.bottom - frame.bottom);
  });
  await expect.poll(hidden).toBeLessThanOrEqual(2);
});
