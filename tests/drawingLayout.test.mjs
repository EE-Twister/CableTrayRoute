/**
 * Two things a stylesheet can be asked without a browser.
 *
 * A sketch "position: sticky" stays in view only when no box between it and the window scrolls by itself.
 * .main-content has overflow-y: auto and no height, so it was that box and it left with the page: the sketches of the
 * typed network and of Transient Stability never stayed. https://www.w3.org/TR/css-position-3/#stickypos-insets
 *
 * A drawing with words of 11 px on a sheet 1000 px wide has words of 5 px in a window of 500 px. It keeps a width
 * and scrolls in its own box.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { MiniDocument } from './helpers/miniDom.mjs';
import { pageEntry } from './helpers/oneOffPageList.mjs';
import { openAlone, runPageCases } from './helpers/samplePages.mjs';
import { PageColors, pageCss } from '../scripts/cssCascade.mjs';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const scrolls = values => ['overflow-x', 'overflow-y'].some(name => /auto|scroll|hidden/.test(values.get(name)?.value || ''));

/** The boxes that keep a sticky element from the window. */
function scrollBoxesAround(element, view) {
  const found = [];
  for (let up = element.parentElement; up && up.localName !== 'body'; up = up.parentElement) if (scrolls(view.own(up))) found.push(up.id || up.className || up.localName);
  return found;
}

if (!process.send) {
  describe('sketches that stay in view', () => {
    const html = read('transientstability.html');
    const document = new MiniDocument(html);
    const sketch = document.querySelector('.ts-picture');

    it('stick to the window on Transient Stability', () => {
      const view = new PageColors(document, pageCss(html), 'light');
      assert.equal(view.own(sketch).get('position').value, 'sticky');
      // The inputs stay in view as a panel with its own scroll, and the sketch stays at the top of that panel.
      assert.deepEqual(scrollBoxesAround(sketch, view), ['ts-form']);
      const panel = document.getElementById('ts-form');
      assert.equal(view.own(panel).get('position').value, 'sticky');
      assert.deepEqual(scrollBoxesAround(panel, view), []);
    });

    it('do not in a narrow window, where they stand between the inputs', () => {
      const view = new PageColors(document, pageCss(html, { width: 500 }), 'light');
      assert.equal(view.own(sketch).get('position'), undefined);
      assert.deepEqual(scrollBoxesAround(sketch, view), ['main-content']);
    });
  });

  describe('drawings in a window of 500 px', () => {
    const FULL = 1;
    // page, drawing, the width of its sheet in the drawing's own units, its smallest words
    const DRAWINGS = [
      ['hazareaclassification', '.haz-map-canvas', '<svg class="haz-map-svg"></svg>', 1080, 11],
      ['spoolsheets', '#spoolVisualCanvas', '', 860, 11],
      ['cathodicprotection', '#cp-layout-canvas', '', 980, 11],
      ['equipmentarrangements', '#equipment-elevation-canvas', '', 1000, 12]
    ];
    for (const [page, selector, inside, sheet, words] of DRAWINGS) {
      it(`keep their words readable: ${page}`, () => {
        const html = read(`${page}.html`);
        const document = new MiniDocument(html);
        let drawing = document.querySelector(selector);
        if (inside) { drawing.innerHTML = inside; drawing = drawing.firstElementChild; }
        const view = new PageColors(document, pageCss(html, { width: 500 }), 'light');
        const width = parseFloat(view.own(drawing).get('min-width').value) * 16;
        assert.ok(words * Math.min(FULL, width / sheet) >= 8, `${width} px for a sheet of ${sheet}`);
        assert.match(view.own(drawing.parentElement).get('overflow-x')?.value || '', /auto/);
        const wide = new PageColors(document, pageCss(html), 'light');
        assert.ok(!/rem/.test(wide.own(drawing).get('min-width')?.value || ''), 'nothing changes in a wide window');
      });
    }
  });
}

await runPageCases(import.meta.url, {
  async 'the sketch of a typed network sticks to the window'() {
    const page = await openAlone(pageEntry('loadFlow'));
    const typed = page.byId('network-from-typed');
    typed.checked = true;
    typed.dispatchEvent(new Event('change', { bubbles: true }));
    await page.wait(50);
    const sketch = page.document.querySelector('.network-typed__columns > .sketch');
    const view = new PageColors(page.document, pageCss(read('loadFlow.html')), 'light');
    assert.equal(view.own(sketch).get('position').value, 'sticky');
    assert.deepEqual(scrollBoxesAround(sketch, view), ['loadflow-form'], 'it stays at the top of the inputs, which stay in the window');
  }
});
