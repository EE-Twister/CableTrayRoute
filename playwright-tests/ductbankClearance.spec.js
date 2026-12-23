import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';
import { startStaticServer } from './staticServer.helper.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test.describe('Ductbank clear space', () => {
  let staticSite;

  test.beforeAll(async () => {
    staticSite = await startStaticServer(root);
  });

  test.afterAll(async () => {
    await staticSite?.close();
  });

  test('each side adds its own space between the conduits and the edge of the bank', async ({ page }) => {
    await page.goto(staticSite.url('ductbankroute.html'));
    await expect(page.locator('#gridRes')).toHaveValue('20');
    await page.evaluate(() => document.getElementById('loadDuctbankExample').click());
    await expect(page.locator('#conduitTable tbody tr')).toHaveCount(16);

    // Inches from each edge of the drawn bank to the nearest conduit.
    const clearSpace = pads => page.evaluate(values => {
      Object.entries(values).forEach(([id, value]) => { document.getElementById(id).value = value; });
      document.getElementById('calc').click();
      const bank = document.querySelector('#grid .ductbank-envelope-fill').getBBox();
      const conduits = [...document.querySelectorAll('#grid clipPath circle')].map(circle => ({
        x: Number(circle.getAttribute('cx')), y: Number(circle.getAttribute('cy')), r: Number(circle.getAttribute('r')),
      }));
      const inches = pixels => Math.round(pixels / 40 * 100) / 100;
      return {
        topPad: inches(Math.min(...conduits.map(c => c.y - c.r)) - bank.y),
        bottomPad: inches(bank.y + bank.height - Math.max(...conduits.map(c => c.y + c.r))),
        leftPad: inches(Math.min(...conduits.map(c => c.x - c.r)) - bank.x),
        rightPad: inches(bank.x + bank.width - Math.max(...conduits.map(c => c.x + c.r))),
      };
    }, pads);

    const pads = { topPad: 6, bottomPad: 2, leftPad: 3, rightPad: 4 };
    expect(await clearSpace(pads)).toEqual(pads);
  });

  test('the drawing keeps its place and size when Thermal adds the temperature scale', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(staticSite.url('ductbankroute.html'));
    await expect(page.locator('#gridRes')).toHaveValue('20');
    await page.evaluate(() => document.getElementById('loadDuctbankExample').click());
    await expect(page.locator('#conduitTable tbody tr')).toHaveCount(16);
    const place = () => page.evaluate(() => {
      const [drawing, key] = ['gridWrapper', 'ductbankCableKey'].map(id => document.getElementById(id).getBoundingClientRect());
      return { left: drawing.left, width: drawing.width, keyIsBeside: key.left >= drawing.right };
    });
    const before = await place();
    expect(before.keyIsBeside).toBe(true);

    await page.evaluate(() => document.getElementById('thermalBtn').click());
    await expect(page.locator('#heat-scale')).toBeVisible({ timeout: 60000 });
    expect(await place()).toEqual(before);
  });
});
