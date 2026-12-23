/**
 * What only a browser proves of the shared look (docs/ui-look.md): widths, colors on screen, focus.
 * The rules themselves are checked without one in tests/tableBox, themeContrast, themeColors, pageHelp
 * and fieldMessage.
 */
import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const open = (page, file) => page.goto(`file://${path.join(root, file)}?e2e=1&e2e_reset=1`);
const sideways = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('at 500 px', () => {
  test.use({ viewport: { width: 500, height: 800 } });

  for (const file of ['battery.html', 'conduitfill.html', 'heattracesizing.html', 'optimalpowerflow.html', 'voltagestability.html', 'tcc.html']) {
    test(`${file} does not move sideways`, async ({ page }) => {
      await open(page, file);
      await expect(page.locator('h1').first()).toBeVisible();
      await expect.poll(() => sideways(page)).toBeLessThanOrEqual(1);
    });
  }

  test('a wide table scrolls in its own box with the keyboard', async ({ page }) => {
    await open(page, 'conduitfill.html');
    const box = page.locator('.table-box.is-wide').first();
    await expect(box).toHaveAttribute('tabindex', '0');
    await box.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => box.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  });

  test('a drawing with a layout of its own scrolls and keeps its words readable', async ({ page }) => {
    await open(page, 'conduitbend.html');
    await page.locator('#example-btn').click();
    const drawing = page.locator('#conduit-iso-canvas .iso-svg');
    await expect(drawing).toBeVisible();
    // The words are 12 px in the drawing's own units.
    expect(await drawing.evaluate(svg => svg.getScreenCTM().a * 12)).toBeGreaterThanOrEqual(10.5);
    expect(await sideways(page)).toBeLessThanOrEqual(1);
  });

  test('the Equipment List search box keeps the height of one line', async ({ page }) => {
    await open(page, 'equipmentlist.html');
    await page.evaluate(() => document.querySelectorAll('[hidden]').forEach(element => { element.hidden = false; }));
    const heights = await page.locator('main input[type="search"], main input[type="text"]').evaluateAll(list => list.map(element => element.getBoundingClientRect().height));
    expect(Math.max(0, ...heights)).toBeLessThanOrEqual(60);
  });
});

test('Site Help opens on a page without help text of its own', async ({ page }) => {
  await open(page, 'loadFlow.html');
  await page.locator('#settings-btn').click();
  await page.locator('#help-btn').click();
  const dialog = page.getByRole('dialog', { name: 'Site Help' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('What to enter');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('a question mark shows the hint of its field', async ({ page }) => {
  await open(page, 'windload.html');
  await page.locator('label[for="wind-speed"] .helpBtn').click();
  const help = page.locator('.field-help');
  await expect(help).toBeFocused();
  await expect(help).toContainText('ASCE 7-22');
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
  await expect(page.locator('label[for="wind-speed"] .helpBtn')).toBeFocused();
});

test('a wrong input is named beside its box', async ({ page }) => {
  await open(page, 'capacitorbank.html');
  await page.locator('#p-kw').fill('0');
  await page.locator('#p-kw').evaluate(input => input.removeAttribute('min'));
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  await expect(page.locator('.field-message')).toContainText('Enter a load above 0 kW.');
  await expect(page.locator('#p-kw')).toBeFocused();
  await expect(page.locator('#p-kw')).toHaveAttribute('aria-invalid', 'true');
});

test('a disabled button does not look like one that works', async ({ page }) => {
  await open(page, 'loadFlow.html');
  const styles = await page.evaluate(() => {
    const main = document.querySelector('main');
    return [true, false].map(disabled => {
      const button = Object.assign(document.createElement('button'), { className: 'btn primary-btn', textContent: 'Export', disabled });
      main.append(button);
      const { backgroundColor, borderStyle, cursor } = getComputedStyle(button);
      return { backgroundColor, borderStyle, cursor };
    });
  });
  expect(styles[0].backgroundColor).not.toBe(styles[1].backgroundColor);
  expect(styles[0].borderStyle).toBe('dashed');
  expect(styles[0].cursor).toBe('not-allowed');
});

for (const theme of ['dark', 'high-contrast']) {
  test(`text on Ground Grid can be read in the ${theme} theme`, async ({ page }) => {
    await open(page, 'groundgrid.html');
    await page.locator('#settings-btn').click();
    await page.locator('#theme-select').selectOption(theme);
    await expect(page.locator('body')).toHaveClass(theme === 'dark' ? /dark-mode/ : /theme-high-contrast/);
    const weak = await page.evaluate(() => {
      // A mixed color is given as color(srgb 0.9 0.95 1), from 0 to 1 and not to 255.
      const channels = color => (color.match(/[\d.]+/g) || []).map((value, index) => Number(value) * (color.startsWith('color(srgb') && index < 3 ? 255 : 1));
      const luminance = ([r, g, b]) => [r, g, b].map(value => value / 255).map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
        .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
      const behind = element => {
        for (let node = element; node; node = node.parentElement) {
          const color = channels(getComputedStyle(node).backgroundColor);
          if (color.length === 3 || color[3] > 0.95) return color;
        }
        return [255, 255, 255];
      };
      return [...document.querySelectorAll('main label, main h2, main h3, main p, main td, main th')]
        .filter(element => element.offsetParent && element.textContent.trim())
        .filter(element => {
          const [a, b] = [luminance(channels(getComputedStyle(element).color)), luminance(behind(element))];
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5;
        }).map(element => element.textContent.trim().slice(0, 40)).slice(0, 5);
    });
    expect(weak).toEqual([]);
  });
}
