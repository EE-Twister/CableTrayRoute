/**
 * Charts take the width of their box. Before: Harmonics, Quasi-Dynamic, EMF,
 * Flicker and Reliability were drawn 680 to 800 px wide and cut off at 500 px.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MiniDocument } from './helpers/miniDom.mjs';
import { drawToFit, fittedWidth } from '../src/components/drawToFit.mjs';

describe('fittedWidth', () => {
  it('uses the room there is, between the least and the most', () => {
    assert.equal(fittedWidth(440, { max: 800 }), 440);
    assert.equal(fittedWidth(1200, { max: 800 }), 800);
    assert.equal(fittedWidth(200, { max: 800 }), 280);
    assert.equal(fittedWidth(440, { min: 600, max: 800 }), 600);
    assert.equal(fittedWidth(0, { max: 700 }), 700); // hidden for now: drawn full size, then again when shown
  });
});

describe('drawToFit', () => {
  const observers = [];
  globalThis.getComputedStyle = () => ({ paddingLeft: '20px', paddingRight: '20px' });
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; observers.push(this); } observe() {} disconnect() { this.stopped = true; } };
  const setup = () => {
    const document = new MiniDocument('<html><body><div><svg id="c" width="800" height="300"><title>T</title><g></g></svg></div></body></html>');
    const svg = document.getElementById('c');
    return { svg, box: svg.parentElement, room: px => Object.defineProperty(svg.parentElement, 'clientWidth', { configurable: true, value: px }) };
  };

  it('clears the chart but its title, sets the size and draws', () => {
    const { svg, box, room } = setup();
    room(480);
    const sizes = [];
    drawToFit(svg, size => sizes.push(size));
    assert.deepEqual(sizes, [{ width: 440, height: 300 }]); // 480 less 20 px of padding on each side
    assert.equal(svg.getAttribute('viewBox'), '0 0 440 300');
    assert.deepEqual(svg.children.map(node => node.localName), ['title']);
    assert.ok(box.classList.contains('drawing-box'));
  });

  it('draws again when the box changes, and only then', () => {
    const { svg, room } = setup();
    room(480);
    let count = 0;
    drawToFit(svg, () => { count += 1; });
    observers.at(-1).callback();
    assert.equal(count, 1);
    room(1240);
    observers.at(-1).callback();
    assert.equal(count, 2);
    assert.equal(svg.getAttribute('width'), '800'); // back to full size, not stuck at the narrow one
  });

  it('stops watching the last drawing when the chart is drawn anew', () => {
    const { svg, room } = setup();
    room(480);
    drawToFit(svg, () => {});
    const first = observers.at(-1);
    drawToFit(svg, () => {});
    assert.equal(first.stopped, true);
  });
});
