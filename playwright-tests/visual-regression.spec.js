import { test, expect } from '@playwright/test';

const STABLE_VISUAL_CSS = `
  *, *::before, *::after {
    animation: none !important;
    caret-color: transparent !important;
    transition: none !important;
  }
  html, body, button, input, select, textarea {
    font-family: Arial, sans-serif !important;
  }
  #last-saved-indicator,
  [data-project-sync-status],
  .operation-toast,
  .tour-overlay,
  #tour-overlay {
    visibility: hidden !important;
  }
`;

async function openStablePage(page, path, readySelector) {
  await page.addInitScript(() => {
    localStorage.setItem('themePreference', JSON.stringify('light'));
    localStorage.setItem('onboarding', JSON.stringify({ completed: true, version: '2026.06' }));
  });
  await page.goto(path);
  await expect(page.locator(readySelector)).toBeVisible();
  await page.addStyleTag({ content: STABLE_VISUAL_CSS });
  await settleVisualState(page);
}

async function settleVisualState(page) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

// TEMPORARY: prints the current pictures so new baselines can be read from the job log.
async function printPicture(page, name, fullPage) {
  const text = (await page.screenshot({ fullPage, animations: 'disabled', caret: 'hide', scale: 'css' })).toString('base64');
  for (let i = 0; i < text.length; i += 4000) console.log(`PNG ${name} ${i / 4000} ${text.slice(i, i + 4000)}`);
}

test.describe('critical desktop visual contracts', () => {
  test('homepage command center', async ({ page }) => {
    await openStablePage(page, 'index.html?e2e=1&e2e_reset=1', 'main');
    await printPicture(page, 'homepage-desktop.png', true);
    await expect(page).toHaveScreenshot('homepage-desktop.png', { fullPage: true });
  });

  test('cable schedule populated workspace', async ({ page }) => {
    await openStablePage(page, 'cableschedule.html?e2e=1&e2e_reset=1', '#cableScheduleTable');
    // The empty-state button runs the same loader as More > Load Sample Cables
    // and leaves no toolbar menu open in the screenshot.
    await page.locator('#empty-load-sample-btn').click();
    await expect(page.locator('#cableScheduleTable tbody tr')).toHaveCount(3);
    await settleVisualState(page);
    await printPicture(page, 'cable-schedule-desktop.png', false);
    await expect(page).toHaveScreenshot('cable-schedule-desktop.png');
  });

  test('ductbank route engineering workspace', async ({ page }) => {
    await openStablePage(page, 'ductbankroute.html?e2e=1&e2e_reset=1', '#gridWrapper');
    await page.locator('#loadDuctbankExample').click();
    await expect(page.locator('#conduitTable tbody tr')).not.toHaveCount(0);
    await settleVisualState(page);
    await printPicture(page, 'ductbank-route-desktop.png', true);
    await expect(page).toHaveScreenshot('ductbank-route-desktop.png', { fullPage: true });
  });

  test('panel schedule workspace', async ({ page }) => {
    await openStablePage(page, 'panelschedule.html?e2e=1&e2e_reset=1', '#panel-container');
    await printPicture(page, 'panel-schedule-desktop.png', true);
    await expect(page).toHaveScreenshot('panel-schedule-desktop.png', { fullPage: true });
  });
});
