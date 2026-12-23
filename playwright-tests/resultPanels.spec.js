/**
 * The answer strip, the input sketch and the chart marker, where only a browser shows focus, dragging, layout and
 * colors. The parts are loaded from their modules into the Voltage Drop page, which has the app's own styles.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

test.use({ serviceWorkers: 'block' });

let server;
let base;
let dataDir;

test.beforeAll(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctr-result-panels-'));
  const app = await createApp({ dataDir, staticRoot: process.cwd(), enforceHttps: false, rateLimit: { windowMs: 60_000, max: 500 } });
  server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir && path.basename(dataDir).startsWith('ctr-result-panels-')) await fs.rm(dataDir, { recursive: true, force: true });
});

const noSidewaysScroll = page => page.locator('#parts').evaluate(parts => parts.scrollWidth <= parts.clientWidth + 1);

/** Puts a sketch with two fields, a chart with a marker and an answer into the page. */
async function openParts(page) {
  await page.goto(`${base}/voltagedropstudy.html`);
  await expect(page.locator('#summary .answer')).toContainText('There are no cables to check.');
  await page.evaluate(async () => {
    const main = document.getElementById('main-content');
    main.insertAdjacentHTML('beforeend', `<div id="parts"><label>Span <input id="t-span" type="number" min="1" max="40" value="12"></label>
      <label>Depth <input id="t-depth" type="number"></label><div id="t-sketch"></div><div id="t-chart"></div><div id="t-answer"></div></div>`);
    const [{ createInputSketch }, shapes, { mountChart }, { renderAnswer }, { buildAnswer }] = await Promise.all([
      import('/src/components/inputSketch.mjs'), import('/src/components/sketchParts.mjs'), import('/src/components/chartKit.mjs'),
      import('/src/components/answerStrip.mjs'), import('/analysis/answerModel.mjs'),
    ]);
    createInputSketch({
      host: document.getElementById('t-sketch'), title: 'Tray on two supports',
      fields: { span: { input: '#t-span', label: 'Span', unit: 'ft' }, depth: { input: '#t-depth', label: 'Depth', unit: 'in' } },
      draw: ({ span, depth }, { width }) => ({
        height: 130,
        parts: [
          shapes.part('depth', shapes.traySide({ x: 20, y: 30, length: width - 40, depth: Math.min(40, depth.num(4) * 5) })),
          shapes.dimension({ field: 'span', x1: 50, y1: 50, x2: width - 50, y2: 50, offset: 40, text: span.text }),
        ],
      }),
    });
    mountChart(document.getElementById('t-chart'), {
      type: 'line', title: 'Energy against clearing time', x: { label: 'Time', unit: 's', min: 0, max: 2 }, y: { label: 'Energy', unit: 'cal/cm²', min: 0 },
      series: [{ name: 'MCC-101', points: [[0, 0], [2, 80]] }], limits: [{ value: 40, label: '40 cal/cm²' }], marker: { x: 0.5 },
    });
    renderAnswer(document.getElementById('t-answer'), buildAnswer({
      headline: '0.36% drop, limit 3%.', measures: [{ label: 'Voltage drop', value: 0.36, unit: '%', digits: 2, max: 3 }, { label: 'Voltage', value: 0.96, unit: 'pu', digits: 2, min: 0.95, max: 1.05 }],
      coverage: { done: 1, total: 2, unit: 'cables', missed: [{ label: 'CBL-2', reason: 'no length' }] }, meaning: 'It could be longer.',
    }));
  });
}

test('the sketch follows typing, lights up the edited part and goes to a field on a click', async ({ page }) => {
  await openParts(page);
  const span = page.locator('#t-sketch [data-sketch-field="span"]');
  await expect(span).toContainText('12 ft');
  await page.locator('#t-span').fill('18');
  await expect(span).toContainText('18 ft');
  await expect(span).toHaveClass(/sk-part--active/);
  await page.locator('#t-sketch [data-sketch-field="depth"] rect').first().click();
  await expect(page.locator('#t-depth')).toBeFocused();
  await expect(page.locator('#t-sketch .sketch__problems')).toContainText('Still to enter: Depth.');
});

test('the chart marker moves by mouse and by keyboard', async ({ page }) => {
  await openParts(page);
  const marker = page.locator('#t-chart .ck-marker');
  const says = page.locator('#t-chart .viz-figure__marker');
  await expect(says).toHaveText('Time 0.5 s: 20 cal/cm²');
  await marker.focus();
  await page.keyboard.press('End');
  await expect(says).toHaveText('Time 2 s: 80 cal/cm²');
  await expect(marker).toBeFocused();
  // The mouse goes by the window, so the whole chart must be in it.
  await page.locator('#t-chart svg').evaluate(chart => chart.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const box = await page.locator('#t-chart svg').boundingBox();
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const seconds = Number(await marker.getAttribute('aria-valuenow'));
  expect(seconds).toBeGreaterThan(0.7);
  expect(seconds).toBeLessThan(1.2);
});

for (const width of [360, 500, 1200]) {
  test(`everything fits at ${width} px, and words don't run out of their bars`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openParts(page);
    expect(await noSidewaysScroll(page)).toBe(true);
    const outside = await page.evaluate(() => {
      const strip = document.querySelector('#t-answer .answer').getBoundingClientRect();
      return [...document.querySelectorAll('#t-answer .answer-bar__limit > span')].filter(name => { const box = name.getBoundingClientRect(); return box.left < strip.left || box.right > strip.right; }).map(name => name.textContent);
    });
    expect(outside).toEqual([]);
    const drawn = await page.locator('#t-sketch svg').evaluate(svg => ({ shown: svg.getBoundingClientRect().width, drawn: svg.viewBox.baseVal.width }));
    expect(Math.abs(drawn.shown - drawn.drawn), 'text keeps its size, because the drawing is made at the width it is shown at').toBeLessThan(2);
  });
}

test('words can be read in the dark theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openParts(page);
  await page.waitForFunction(() => document.body.classList.contains('dark-mode'));
  const colors = await page.evaluate(() => ['.answer', '#t-sketch'].map(selector => {
    const element = document.querySelector(selector);
    const lightness = color => { const [r, g, b] = color.match(/[\d.]+/g).map(Number); return (r * 0.299 + g * 0.587 + b * 0.114) / 255; };
    const word = element.querySelector('.sk-text');
    return [lightness(getComputedStyle(element).backgroundColor), lightness(word ? getComputedStyle(word).fill : getComputedStyle(element).color)];
  }));
  colors.forEach(([surface, ink]) => { expect(surface).toBeLessThan(0.3); expect(ink).toBeGreaterThan(0.8); });
});
