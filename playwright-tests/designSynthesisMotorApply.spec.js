import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer } from './staticServer.helper.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let server;
test.beforeAll(async () => { server = await startStaticServer(root); });
test.afterAll(async () => { await server?.close(); });

test('recorded references open Apply, Apply saves the motor starter, and an engineer signs it off for issue', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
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

  const gate = page.locator('#dashboard-review-gates li').filter({ hasText: 'motor protection' });
  const openGate = async () => {
    await page.goto(server.url('workflowdashboard.html'));
    await page.evaluate(async () => (await import('/dataStore.mjs')).setItem('workflowDashboardFocus', 'full'));
    await page.reload();
    await gate.scrollIntoViewIfNeeded();
  };
  const shot = async (name, target = gate) => { if (process.env.MOTOR_APPLY_SCREENSHOTS) await target.screenshot({ path: testInfo.outputPath(`${name}.png`) }); };
  await openGate();
  await expect(gate).toContainText('An engineer must sign off before issue');
  await shot('gate-open');
  await gate.getByRole('button', { name: 'Sign off' }).click();
  const form = page.locator('#review-gate-form');
  await expect(form.locator('.motor-signoff-list')).toContainText('Drawing E-101');
  await expect(form.locator('.motor-signoff-list')).toContainText('<b>Panel</b> marking');
  await form.locator('#review-gate-reviewer').fill(' ');
  await page.getByRole('button', { name: 'Save Review' }).click();
  await expect(form).toBeVisible();
  await form.locator('#review-gate-reviewer').fill('Pat Example, PE');
  await form.locator('#review-gate-date').fill('2026-12-23');
  await shot('sign-off', page.getByRole('dialog'));
  await page.getByRole('button', { name: 'Save Review' }).click();
  await expect(gate).toContainText('Reviewed by Pat Example, PE on 2026-12-23');
  await shot('gate-signed');
  const notice = () => page.evaluate(async () => (await import('/src/design-synthesis/preliminaryProjectNotice.mjs')).motorReviewNotice());
  expect(await notice()).toBe('Motor protection reviewed by Pat Example, PE on 2026-12-23. References not checked by the app.');

  await page.goto(server.url('oneline.html'));
  await expect(page.locator('#diagram g.component').first()).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => document.querySelector('#export-menu [data-format="svg"], [data-format="svg"]').click()),
  ]);
  const svgPath = testInfo.outputPath('one-line.svg');
  await download.saveAs(svgPath);
  expect(fs.readFileSync(svgPath, 'utf8')).toContain('Motor protection reviewed by Pat Example, PE on 2026-12-23');

  await page.evaluate(async () => {
    const store = await import('/dataStore.mjs');
    const cables = store.getCables();
    cables.find(row => row.motor?.starter).conductor_size = '#2 AWG';
    store.setCables(cables);
    store.saveProject(window.currentProjectId || 'Motor apply test');
  });
  await openGate();
  await expect(gate).toContainText('Changed since the motor checks ran: Cable');
  await expect(gate.locator('[data-review-gate]')).toHaveCount(0);
  await shot('gate-changed');
});
