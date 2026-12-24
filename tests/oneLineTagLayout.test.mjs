/**
 * One-Line: the tag of a breaker, a transformer or a bus stood on the line to the next device, which ran
 * through its letters, and the sheet opened scrolled to its lower half because the canvas grew after the first drawing.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { tagShifts, moveTagsOffLines } from '../src/one-line/tagLayout.mjs';
import { onCanvasResize, openingZoomFor, READABLE_ZOOM } from '../src/one-line/openingView.mjs';

const down = x => [{ x, y: 0 }, { x, y: 200 }];
const tag = { left: 60, right: 140, top: 50, bottom: 66 };

describe('tags beside their line', () => {
  it('moves a tag to the right of the line that crosses it, by half its width and the gap', () => {
    // Line at x = 100, tag 80 wide and centered on it: 40 + 7 = 47 to the right.
    assert.deepEqual(tagShifts({ tags: [tag], lines: [down(100)] }), [47]);
  });

  it('takes the nearer side, and the other one when equipment is in the way', () => {
    assert.deepEqual(tagShifts({ tags: [tag], lines: [down(130)] }), [-17]);
    assert.deepEqual(tagShifts({ tags: [tag], lines: [down(100)], obstacles: [{ left: 150, right: 200, top: 40, bottom: 80 }] }), [-47]);
  });

  it('leaves a tag alone that no line crosses, or that has no free side', () => {
    assert.deepEqual(tagShifts({ tags: [tag], lines: [down(200)] }), [0]);
    assert.deepEqual(tagShifts({ tags: [tag], lines: [down(100)], obstacles: [{ left: 145, right: 200, top: 40, bottom: 80 }, { left: 0, right: 55, top: 40, bottom: 80 }] }), [0]);
  });

  it('never puts one tag on another', () => {
    const other = { left: 150, right: 230, top: 50, bottom: 66 };
    assert.deepEqual(tagShifts({ tags: [tag, other], lines: [down(100)] }), [-47, 0]);
  });

  it('keeps a tag that a person has placed', () => {
    const element = id => ({ dataset: { id }, x: '100', getAttribute() { return this.x; }, setAttribute(_name, value) { this.x = value; }, getBoundingClientRect: () => tag });
    const [own, moved] = [element('own'), element('moved')];
    for (const drawn of [own, moved]) {
      const svg = { querySelectorAll: selector => (selector === '.component-label' ? [drawn] : []) };
      moveTagsOffLines({ svg, offsetOf: id => (id === 'own' ? { x: 0, y: 12 } : { x: 0, y: 0 }), lines: [down(100)], boxes: [] });
    }
    assert.equal(own.x, '100');
    assert.equal(moved.x, '147');
  });
});

it('puts the opening view right when the canvas gets its size, until someone uses the page', () => {
  const calls = [];
  const listeners = {};
  let resized;
  const host = { offsetWidth: 600, offsetHeight: 200 };
  const win = {
    ResizeObserver: class { constructor(callback) { resized = callback; } observe() {} },
    addEventListener: (name, listener) => { listeners[name] = listener; }
  };
  onCanvasResize({ host, win, refit: () => calls.push('refit'), release: () => calls.push('release') });
  resized();
  resized();
  host.offsetHeight = 640;
  resized();
  assert.deepEqual(calls, ['refit', 'refit'], 'once for each size');
  listeners.wheel();
  assert.equal(calls.at(-1), 'release');
});

describe('the zoom a drawing opens at', () => {
  const view = { viewWidth: 1250, viewHeight: 700 };

  it('is the whole drawing when its tags can be read that way', () => {
    assert.deepEqual(openingZoomFor({ width: 500, height: 300, ...view }), { zoom: 1, whole: true });
    const fit = openingZoomFor({ width: 1300, height: 600, ...view });
    assert.ok(fit.whole && fit.zoom > READABLE_ZOOM && fit.zoom < 1);
  });

  it('is one that can be read when only the height has to scroll', () => {
    assert.deepEqual(openingZoomFor({ width: 1040, height: 1000, ...view }), { zoom: READABLE_ZOOM, whole: false });
  });

  it('is the whole drawing again when much of it would be cut off', () => {
    const large = openingZoomFor({ width: 5000, height: 3000, ...view });
    assert.ok(large.whole && large.zoom < 0.3);
    assert.ok(openingZoomFor({ width: 1040, height: 1000, viewWidth: 380, viewHeight: 500 }).whole, 'on a phone');
  });
});
