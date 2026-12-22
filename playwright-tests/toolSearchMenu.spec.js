/** Finding a tool: the wide menu and tool search, where only a browser shows layout and focus. */
import { test, expect } from '@playwright/test';

const PAGE = 'loadFlow.html?e2e=1&e2e_reset=1';

test.describe('wide menu', () => {
  test('shows every study at once at 1280 x 720 and marks this page', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(PAGE);
    const button = page.locator('.nav-dropdown-trigger', { hasText: 'Studies' });
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');

    const layout = await page.locator('#nav-menu-studies').evaluate(menu => {
      const box = menu.getBoundingClientRect();
      const groups = [...menu.querySelectorAll('.nav-menu-group')].map(group => group.getBoundingClientRect());
      return {
        fitsAcross: box.left >= 0 && box.right <= window.innerWidth && menu.scrollWidth <= menu.clientWidth + 1,
        fitsDown: box.bottom <= window.innerHeight && menu.scrollHeight <= menu.clientHeight + 1,
        columns: new Set(groups.map(group => Math.round(group.left))).size,
        links: menu.querySelectorAll('a').length
      };
    });
    expect(layout).toMatchObject({ fitsAcross: true, fitsDown: true, links: 46 });
    expect(layout.columns).toBeGreaterThanOrEqual(4);
    await expect(page.locator('#nav-menu-studies a[aria-current="page"]')).toHaveText('Load Flow');
  });

  test('works from the keyboard and gives the focus back on Escape', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(PAGE);
    const button = page.locator('.nav-dropdown-trigger', { hasText: 'Studies' });
    await button.focus();
    await page.keyboard.press('ArrowDown');
    const links = page.locator('#nav-menu-studies a');
    await expect(links.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(links.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#nav-menu-studies .nav-menu-group').nth(1).locator('a').nth(1)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#nav-menu-studies')).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('stays a single column in the side menu on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(PAGE);
    await page.locator('.sidebar-toggle-btn').click();
    await page.locator('#sidebar-route-filter').fill('wire size');
    const shown = page.locator('#app-sidebar-nav .sidebar-nav-list li:visible');
    await expect(shown.filter({ hasText: 'Auto-Size Equipment' })).toBeVisible();
    const lefts = await shown.evaluateAll(items => new Set(items.map(item => Math.round(item.getBoundingClientRect().left))).size);
    expect(lefts).toBe(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('#app-sidebar-nav')).toBeHidden();
    await expect(page.locator('.sidebar-toggle-btn')).toBeFocused();
  });
});

test.describe('tool search', () => {
  test('finds a page by an engineer’s words and opens it', async ({ page }) => {
    await page.goto(PAGE);
    await page.keyboard.press('Control+K');
    const input = page.locator('.command-palette-input');
    await expect(input).toBeFocused();
    await input.fill('voltage drop');
    const active = page.locator('.command-palette-item.is-active');
    await expect(active).toContainText('Voltage Drop');
    await expect(active).toContainText('Studies › Cable');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/voltagedropstudy\.html/);
    await expect(page.locator('h1')).toHaveText('Voltage Drop');
  });

  test('offers the full list when nothing matches, and has one window per page', async ({ page }) => {
    // This page loads two bundles that each carry the search window.
    await page.goto('groundgrid.html?e2e=1&e2e_reset=1');
    await expect(page.locator('.command-palette-overlay')).toHaveCount(1);
    await page.locator('.nav-search-btn').click();
    await page.keyboard.press('Tab');
    await expect(page.locator('.command-palette-close')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.command-palette-input')).toBeFocused();
    await page.locator('.command-palette-input').fill('zzzz');
    await expect(page.locator('.command-palette-message')).toContainText('No tool matches');
    await page.locator('.command-palette-item', { hasText: 'Show all pages' }).click();
    await expect(page.locator('.command-palette-item', { hasText: 'Ground Grid' })).toBeAttached();
    await page.keyboard.press('Escape');
    await expect(page.locator('.command-palette-overlay')).toBeHidden();
    await expect(page.locator('.nav-search-btn')).toBeFocused();
  });
});
