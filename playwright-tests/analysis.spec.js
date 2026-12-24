/**
 * E2E smoke tests for core electrical analysis tools:
 * - Load Flow (Newton-Raphson)
 * - Arc Flash (IEEE 1584)
 * - Short Circuit (ANSI / IEC)
 */
import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';
import { startStaticServer } from './staticServer.helper.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const pageUrl = file => 'file://' + path.join(root, file);
const startupScriptsByPage = new WeakMap();

// ---------------------------------------------------------------------------
// Load Flow
// ---------------------------------------------------------------------------
test.describe('Load Flow', () => {
  let staticSite;

  test.beforeAll(async () => {
    staticSite = await startStaticServer(root);
  });

  test.afterAll(async () => {
    await staticSite?.close();
  });

  test.beforeEach(async ({ page }) => {
    const startupScripts = [];
    startupScriptsByPage.set(page, startupScripts);
    page.on('request', request => {
      if (request.resourceType() === 'script') startupScripts.push(new URL(request.url()).pathname);
    });
    await page.goto(staticSite.url('loadFlow.html?e2e=1&e2e_reset=1'));
    await page.waitForLoadState('networkidle');
  });

  test('page loads with correct heading', async ({ page, browserName }) => {
    await expect(page.locator('h1')).toContainText('Load Flow');
    // Firefox does not report file:// subresource requests, so the script list is only observable in Chromium.
    if (browserName === 'chromium') {
      const startupScripts = startupScriptsByPage.get(page) || [];
      // The page, and the patch library that the shared header's undo uses.
      expect(startupScripts.filter(pathname => !/\/dist\/projectSteps(?:\.[0-9a-f]{8,})?\.js$/.test(pathname)), 'besides the project steps of the left rail').toHaveLength(2);
      expect(startupScripts.some(pathname => /\/dist\/loadFlow(?:\.[0-9a-f]{8,})?\.js$/.test(pathname))).toBe(true);
      expect(startupScripts.some(pathname => pathname.endsWith('/dataStore.mjs'))).toBe(false);
      expect(startupScripts.some(pathname => pathname.endsWith('/studies/loadFlow.js'))).toBe(false);
    }
  });

  test('has form with Run Study button', async ({ page }) => {
    await expect(page.locator('#loadflow-form')).toBeVisible();
    await expect(page.locator('#loadflow-form button[type="submit"]')).toBeVisible();
  });

  test('explains balanced and A/B/C phase study modes', async ({ page }) => {
    const balanced = page.locator('input[name="balanced"]');
    await expect(balanced).toBeChecked();
    await expect(page.locator('#loadflow-form')).toContainText('Balanced three-phase');
    await expect(page.locator('#loadflow-form')).toContainText('Phase Assignment');
  });

  test('runs study and populates output', async ({ page }) => {
    await page.fill('input[name="baseMVA"]', '100');
    await page.locator('#network-from-typed').check();
    await page.locator('#loadflow-form button[type="submit"]').click();
    const output = page.locator('#loadflow-output');
    await expect(output.locator('.answer')).toContainText('It isn’t saved');
  });

  test('says why a study of an empty One-Line did not run', async ({ page }) => {
    await page.locator('#network-from-project').check();
    await page.locator('#loadflow-form button[type="submit"]').click();
    await expect(page.locator('#loadflow-readiness')).toContainText('Study not run');
  });
});

// ---------------------------------------------------------------------------
// Arc Flash
// ---------------------------------------------------------------------------
test.describe('Arc Flash', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      // Seed only the first page load. Subsequent reloads must read the
      // canonical project written through window.dataStore.setOneLine().
      if (localStorage.getItem('CTR_PROJECT_V1')) return;
      const oneLine = {
        activeSheet: 0,
        sheets: [{
          name: 'Arc Flash Fixture',
          components: [{
            id: 'CB-1',
            label: 'CB-1',
            type: 'breaker',
            subtype: 'Breaker',
            kV: 0.48,
            clearing_time: 0.1,
            enclosure: 'box',
            gap: 32,
            working_distance: 455,
            electrode_config: 'VCB',
            enclosure_height: 508,
            enclosure_width: 508,
            enclosure_depth: 508,
            z1: { r: 0.012, x: 0.045 },
            z2: { r: 0.012, x: 0.045 },
            z0: { r: 0.03, x: 0.09 },
            sources: [{
              z1: { r: 0, x: 0.02 },
              z2: { r: 0, x: 0.02 },
              z0: { r: 0, x: 0.02 },
            }],
          }],
        }],
      };
      localStorage.setItem('base:oneLineDiagram', JSON.stringify(oneLine));
    });
    await page.goto(pageUrl('arcFlash.html?e2e=1'));
    await page.waitForLoadState('networkidle');
  });

  test('page loads with correct heading', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('Arc Flash');
  });

  test('has Run Study button', async ({ page }) => {
    await expect(page.locator('#arcflash-form button[type="submit"]')).toBeVisible();
  });

  test('runs study and populates output', async ({ page }) => {
    await page.locator('#arcflash-form button[type="submit"]').click();
    const output = page.locator('#arcflash-output');
    await expect(output).not.toBeEmpty();
    await expect(page.locator('#arcflash-readiness')).toHaveAttribute('data-status', /ready|review/);
    await expect(page.locator('#arcflash-results-table')).toBeVisible();
    await expect(page.locator('#arcflash-results-table')).toContainText('Clearing time basis');
    await expect(page.locator('#arcflash-export-btn')).toBeEnabled();
  });

  test('a narrow window shows the boundary of every place, and the table scrolls in its own box', async ({ page }) => {
    await page.setViewportSize({ width: 500, height: 900 });
    await page.locator('#arcflash-form button[type="submit"]').click();
    await expect(page.locator('#arcflash-results-table')).toBeVisible();
    const width = await page.locator('main .arcflash-study').evaluate(section => {
      const notes = [...section.querySelectorAll('.viz-bar__note')].map(note => note.getBoundingClientRect());
      return { page: document.documentElement.scrollWidth, shown: notes.length > 0 && notes.every(note => note.height > 0), notes: Math.max(...notes.map(note => note.right)) };
    });
    expect(width.page).toBeLessThanOrEqual(501);
    expect(width.shown).toBe(true);
    expect(width.notes).toBeLessThanOrEqual(501);
  });

  test('capture guard blocks a stale export after the controller re-enables its button', async ({ page }) => {
    await page.locator('#arcflash-form button[type="submit"]').click();
    await expect(page.locator('#arcflash-export-btn')).toBeEnabled();

    await page.evaluate(() => {
      const oneLine = window.dataStore.getOneLine();
      oneLine.sheets[0].components[0].clearing_time = 0.2;
      window.dataStore.setOneLine(oneLine);
    });
    await page.reload();
    await expect(page.locator('#arcflash-status')).toContainText('Out of date');

    await page.evaluate(() => {
      const exportButton = document.getElementById('arcflash-export-btn');
      window.__arcFlashExportGuardClicks = 0;
      exportButton.addEventListener('click', () => { window.__arcFlashExportGuardClicks += 1; });
      // Simulate a controller render pass that accidentally enables the stale control.
      exportButton.disabled = false;
      exportButton.click();
    });
    expect(await page.evaluate(() => window.__arcFlashExportGuardClicks)).toBe(0);
    await expect(page.locator('#arcflash-export-btn')).toBeDisabled();
  });
});

// ---------------------------------------------------------------------------
// Short Circuit
// ---------------------------------------------------------------------------
test.describe('Short Circuit', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const oneLine = {
        activeSheet: 0,
        sheets: [
          {
            name: 'Short Circuit Fixture',
            components: [
              {
                id: 'BUS-1',
                label: 'BUS-1',
                type: 'bus',
                subtype: 'Bus',
                prefault_voltage: 0.48,
                z1: { r: 0.012, x: 0.045 },
                z2: { r: 0.012, x: 0.045 },
                z0: { r: 0.03, x: 0.09 },
                xr_ratio: 3
              }
            ]
          }
        ]
      };

      localStorage.setItem('base:oneLineDiagram', JSON.stringify(oneLine));
    });
    await page.goto(pageUrl('shortCircuit.html?e2e=1'));
    await page.waitForLoadState('networkidle');
  });

  test('page loads with correct heading', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('Short Circuit');
  });

  test('has method selector and Run Study button', async ({ page }) => {
    await expect(page.locator('#method')).toBeVisible();
    await expect(page.locator('#shortcircuit-form button[type="submit"]')).toBeVisible();
  });

  test('runs ANSI study and populates output', async ({ page }) => {
    await page.selectOption('#method', 'ANSI');
    await page.locator('#shortcircuit-form button[type="submit"]').click();
    await expect(page.locator('#shortcircuit-output')).not.toBeEmpty();
  });

  test('runs IEC study and populates output', async ({ page }) => {
    await page.selectOption('#method', 'IEC');
    await page.locator('#shortcircuit-form button[type="submit"]').click();
    await expect(page.locator('#shortcircuit-output')).not.toBeEmpty();
  });

  test('ANSI and IEC produce different output', async ({ page }) => {
    await page.selectOption('#method', 'ANSI');
    await page.locator('#shortcircuit-form button[type="submit"]').click();
    const ansiText = await page.locator('#shortcircuit-output').textContent();

    await page.selectOption('#method', 'IEC');
    await page.locator('#shortcircuit-form button[type="submit"]').click();
    const iecText = await page.locator('#shortcircuit-output').textContent();

    expect(ansiText).not.toBe(iecText);
  });
});
