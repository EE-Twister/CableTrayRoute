import path from 'path';
import { fileURLToPath } from 'url';
import { test, expect } from '@playwright/test';
import { startStaticServer } from './staticServer.helper.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test.describe('TCC fault line', () => {
  let staticSite;
  test.beforeAll(async () => { staticSite = await startStaticServer(root); });
  test.afterAll(async () => { await staticSite?.close(); });

  test('a second device can be ticked with the mouse, and the line can be dragged', async ({ page }) => {
    await page.goto(staticSite.url('tcc.html?e2e=1&e2e_reset=1'));
    await page.waitForLoadState('networkidle');
    await page.click('#device-modal-btn');
    const list = page.locator('.device-model-list');
    expect((await list.boundingBox()).height).toBeGreaterThan(150);
    await page.fill('#device-search', 'IEC very inverse');
    await page.locator('.device-model-item input').first().click();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.fill('#tcc-fault-ka', '1');
    await page.click('#plot-btn');
    await expect(page.locator('#tcc-trip-times tbody tr')).toHaveCount(2);
    const line = page.locator('.tcc-fault-line');
    await expect(line).toBeVisible();
    await line.focus();
    await page.keyboard.press('ArrowRight');
    expect(Number(await page.inputValue('#tcc-fault-ka'))).toBeGreaterThan(1);
    await line.evaluate(part => part.closest('svg').scrollIntoView({ block: 'center', behavior: 'instant' }));
    const box = await line.locator('rect').boundingBox();
    const before = Number(await page.inputValue('#tcc-fault-ka'));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    // A short drag: the relay's curve ends at 2 kA, and past it there is no time for its setting to move.
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    expect(Number(await page.inputValue('#tcc-fault-ka'))).toBeGreaterThan(before);
    expect(Number(await page.inputValue('#tcc-fault-ka'))).toBeLessThan(2);
    await expect(page.locator('#device-settings .device-settings')).toHaveCount(2);
    // A setting of the relay moves its own time and nothing else.
    const times = page.locator('#tcc-trip-times tbody tr');
    const relay = times.filter({ hasText: /IEC/i }).first();
    const relayBefore = await relay.innerText();
    await page.locator('#device-settings select[data-field="tms"]').first().selectOption('1');
    await expect.poll(() => relay.innerText()).not.toBe(relayBefore);
  });
});
