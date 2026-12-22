import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer } from './staticServer.helper.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let server;
test.beforeAll(async () => { server = await startStaticServer(root); });
test.afterAll(async () => { await server?.close(); });

test('recorded references open Apply, and Apply saves the motor starter', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.goto(server.url('designsynthesis.html'));
  await page.evaluate(async () => {
    localStorage.clear();
    const store = await import('/dataStore.mjs');
    window.currentProjectId = 'Motor apply test';
    store.setProjectMeta({ name: window.currentProjectId });
    if (!store.saveProject(window.currentProjectId)) throw new Error('Test project save failed');
  });
  await page.reload();
  const status = page.locator('#synthesis-status');
  await expect(page.locator('#synthesis-generate')).toBeEnabled();
  await page.locator('#synthesis-load-motor-fault-sample').evaluate(button => button.click());
  await expect(status).toContainText('fault');
  const pickup = page.locator('[data-motor-nameplate-field="instantaneousPickupA"]').first();
  await pickup.evaluate(select => { select.value = '300'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.locator('#synthesis-generate').click();
  await expect(status).toContainText('Proposal blocked');
  const review = page.locator('#synthesis-motor-requirements-review');
  await expect(review).toContainText('4 open');
  await expect(review.locator('[data-motor-reference]')).toHaveCount(4);
  await expect(page.locator('#synthesis-apply')).toBeDisabled();
  if (process.env.MOTOR_APPLY_SCREENSHOTS) await review.screenshot({ path: testInfo.outputPath('open.png') });

  const inputs = review.locator('[data-motor-reference]');
  for (const [index, reference] of ['Relay study RS-1', 'Cable calculation C-2', '<b>Panel</b> marking', 'Drawing E-101'].entries()) {
    if (index < 3) await inputs.nth(index).fill(reference);
  }
  await review.locator('[data-motor-reference-save]').click();
  await expect(review).toContainText('1 open');
  await expect(inputs.nth(2)).toHaveValue('<b>Panel</b> marking');
  await expect(page.locator('#synthesis-apply')).toBeDisabled();
  await inputs.nth(3).fill('Drawing E-101');
  await review.locator('[data-motor-reference-save]').click();
  await expect(review).toContainText('complete');
  await expect(status).toContainText('Proposal generated');
  if (process.env.MOTOR_APPLY_SCREENSHOTS) await review.screenshot({ path: testInfo.outputPath('complete.png') });

  const apply = page.locator('#synthesis-apply');
  await expect(apply).toBeEnabled();
  await apply.click();
  await page.waitForURL(/cableschedule\.html/);
  const starter = await page.evaluate(async () => (await import('/dataStore.mjs')).getCables().find(row => row.motor?.starter)?.motor.starter);
  expect(starter.contactor.catalogNumber).toBe('3RT2027-1BB40');
  expect(starter.overloadRelay.dialSettingA).toBe(12.8);
  expect(starter.branchBreaker.instantaneousPickupA).toBe(300);
  expect(starter.requirements.find(row => row.id === 'installation').reference).toBe('Drawing E-101');
});
