import { test, expect } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const pageUrl = file => 'file://' + path.join(root, file);

async function openToolbarMenu(page, label) {
  const menu = page.locator('details.toolbar-menu').filter({ has: page.locator(`summary:has-text("${label}")`) });
  if (!(await menu.evaluate(el => el.open))) {
    await menu.locator('summary').click();
  }
}

test.describe('loadlist experience', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(pageUrl('loadlist.html?e2e=1&e2e_reset=1'));
    await expect(page.locator('#load-empty-guide')).toBeVisible();
    await expect(page.locator('#load-table')).toBeHidden();
    await expect(page.locator('#add-row-btn')).toBeVisible();
  });

  test('starter loads populate summary cards and source cards', async ({ page }) => {
    await page.click('#load-sample-loads-btn');
    await expect(page.locator('#load-table tbody tr')).toHaveCount(5);
    await expect(page.locator('[data-load-metric="total"]')).toHaveText('5');
    await expect(page.locator('[data-load-metric="connectedKw"]')).not.toHaveText('0.00');
    await expect(page.locator('#source-summary .source-summary-card')).toHaveCount(3);
  });

  test('each heading stays above its own column, also when the table is scrolled sideways', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('#load-sample-loads-btn');
    const offsets = () => page.locator('#load-table').evaluate(table => {
      const cells = [...table.querySelector('tbody tr').children];
      return [...table.querySelectorAll('thead th')]
        .filter(th => th.getBoundingClientRect().width > 0)
        .map(th => {
          const cell = cells.find(td => td.dataset.column === th.dataset.column);
          // Actions is pinned to the right edge, and its cell is as wide as its buttons.
          const edge = th.dataset.column === 'actions' ? 'right' : 'left';
          return [th.dataset.column, Math.abs(th.getBoundingClientRect()[edge] - cell.getBoundingClientRect()[edge]) < 2];
        });
    });
    const allAligned = list => list.every(([, aligned]) => aligned);
    const before = await offsets();
    expect(before.length).toBeGreaterThan(6);
    expect(before.filter(([, aligned]) => !aligned)).toEqual([]);

    await page.locator('#load-table').evaluate(table => {
      let box = table.parentElement;
      while (box && box.scrollWidth <= box.clientWidth) box = box.parentElement;
      box.scrollLeft = 500;
    });
    await expect.poll(async () => allAligned(await offsets())).toBe(true);
    // The pinned heading is the one on top at its own place.
    const onTop = await page.locator('#load-table th[data-column="description"]').evaluate(th => {
      th.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const { left, top, width, height } = th.getBoundingClientRect();
      return document.elementFromPoint(left + width / 2, top + height / 2)?.closest('th')?.dataset.column;
    });
    expect(onTop).toBe('description');
  });

  test('add load modal creates a demand-ready row', async ({ page }) => {
    await page.click('#add-row-btn');
    const dialog = page.getByRole('dialog', { name: 'Add Load' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Description').fill('Booster pump');
    await dialog.getByLabel('Tag / ID').fill('MTR-200');
    await dialog.getByLabel('Source / Panel').fill('MCC-2');
    await dialog.getByLabel('Load Type').selectOption('Motor');
    await dialog.getByLabel('kW').fill('10');
    await dialog.getByLabel('Motor HP (Nameplate)').fill('15');
    await dialog.getByLabel('Power Factor').fill('0.88');
    await dialog.getByRole('button', { name: 'Add Load' }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#load-table tbody tr')).toHaveCount(1);
    await expect(page.locator('#load-table tbody tr:first-child input[name="description"]')).toHaveValue('Booster pump');
    await expect(page.locator('#load-table tbody tr:first-child input[name="hp"]')).toHaveValue('15');
    await expect(page.locator('#load-validation-summary')).toContainText('All loads have');
  });

  test('view presets and batch edit update selected loads', async ({ page }) => {
    await page.click('#load-sample-loads-btn');
    await openToolbarMenu(page, 'View');
    await page.getByRole('button', { name: 'Demand', exact: true }).click();
    const demandColumns = await page.locator('#load-table thead th:visible').evaluateAll(cells => cells.map(cell => cell.dataset.column));
    expect(demandColumns.slice(0, 6)).toEqual(['select', 'source', 'tag', 'demandFactor', 'demandKva', 'demandKw']);
    await openToolbarMenu(page, 'View');
    await page.getByRole('button', { name: 'Procurement' }).click();
    await expect(page.locator('th[data-column="manufacturer"]')).toBeVisible();
    await expect(page.locator('th[data-column="kw"]')).toBeHidden();

    await page.locator('#load-table tbody tr .row-select').nth(0).check();
    await page.locator('#load-table tbody tr .row-select').nth(1).check();
    await page.click('#open-load-batch-btn');
    const dialog = page.getByRole('dialog', { name: 'Batch Edit Loads' });
    await dialog.locator('[data-batch-toggle="source"]').check();
    await dialog.locator('[data-batch-field="source"]').fill('SWBD-BATCH');
    await dialog.getByRole('button', { name: 'Apply Changes' }).click();

    await expect(dialog).toHaveCount(0);
    await openToolbarMenu(page, 'View');
    await page.getByRole('button', { name: 'Basic Entry' }).click();
    await expect(page.locator('#load-table tbody tr').nth(0).locator('input[name="source"]')).toHaveValue('SWBD-BATCH');
    await expect(page.locator('#load-table tbody tr').nth(1).locator('input[name="source"]')).toHaveValue('SWBD-BATCH');
  });

  test('mobile view renders editable load cards without horizontal table overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('#load-sample-loads-btn');
    const firstRow = page.locator('#load-table tbody tr').first();
    await expect(firstRow).toBeVisible();
    await expect(firstRow.locator('td[data-column="source"]')).toHaveCSS('display', 'grid');
    const geometry = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      tableRight: document.querySelector('#load-table').getBoundingClientRect().right,
      tableLeft: document.querySelector('#load-table').getBoundingClientRect().left,
      searchHeight: document.querySelector('#load-search').getBoundingClientRect().height,
      summaryWidth: document.querySelector('#load-summary-panel').scrollWidth,
      summaryClientWidth: document.querySelector('#load-summary-panel').clientWidth
    }));
    expect(geometry.tableLeft).toBeGreaterThanOrEqual(0);
    expect(geometry.tableRight).toBeLessThanOrEqual(geometry.viewport + 1);
    expect(geometry.searchHeight).toBeLessThanOrEqual(60);
    expect(geometry.summaryWidth).toBeLessThanOrEqual(geometry.summaryClientWidth + 1);
  });

  test('CSV import mapping accepts non-native headers', async ({ page }) => {
    const csvPath = path.join(os.tmpdir(), `loadlist-import-${Date.now()}.csv`);
    fs.writeFileSync(csvPath, [
      'Panel,Equipment Tag,Load Name,Power,Horsepower,Volts,PF,Phase',
      'PNL-1,LD-1,Imported exhaust fan,7.5,10,480,0.86,3'
    ].join('\n'));

    await openToolbarMenu(page, 'Import / Export');
    const chooserPromise = page.waitForEvent('filechooser');
    await page.click('#import-csv-btn');
    const chooser = await chooserPromise;
    await chooser.setFiles(csvPath);

    const dialog = page.getByRole('dialog', { name: 'Map Load Import' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Import Loads' }).click();

    await expect(dialog).toHaveCount(0);
    const preview = page.getByRole('dialog', { name: 'Preview Load Import' });
    await expect(preview).toBeVisible();
    await preview.getByRole('button', { name: 'Replace Existing' }).click();
    await expect(preview).toHaveCount(0);
    await expect(page.locator('#load-table tbody tr')).toHaveCount(1);
    await expect(page.locator('#load-table tbody tr:first-child input[name="description"]')).toHaveValue('Imported exhaust fan');
    await expect(page.locator('#load-table tbody tr:first-child input[name="kw"]')).toHaveValue('7.5');
    await expect(page.locator('#load-table tbody tr:first-child input[name="hp"]')).toHaveValue('10');
  });
});
