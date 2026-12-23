/**
 * After a run the answer must be in view, and it must not jump when it is, or when the page draws because of an edit.
 */
import assert from 'node:assert/strict';
import { isAnswerSeen, showAnswer } from '../src/components/showAnswer.js';
import { openPage } from './helpers/calculatorPage.mjs';

// A window of 900 px with a bar of 60 px on top.
assert.equal(isAnswerSeen({ top: 200, bottom: 700 }, 900), true, 'in view');
assert.equal(isAnswerSeen({ top: -1400, bottom: -900 }, 900), false, 'far above, beside a long form');
assert.equal(isAnswerSeen({ top: 850, bottom: 1500 }, 900), false, 'only its edge shows at the bottom');
assert.equal(isAnswerSeen({ top: 820, bottom: 880 }, 900), true, 'a short one that fits');

const page = await openPage('voltageflicker.html', 'src/pages/voltageflicker.js', { registry: true });
const scrolled = [];
const Element = Object.getPrototypeOf(page.document.getElementById('results'));
Element.getClientRects = () => [1];
Element.getBoundingClientRect = () => ({ top: -1400, bottom: -900 });
Element.scrollIntoView = function scrollIntoView() { scrolled.push(this.id || this.className); };
globalThis.requestAnimationFrame = callback => callback();
await page.click(page.document.querySelector('#flicker-form [type="submit"]'));
assert.equal(scrolled.length, 1, 'a run brings the answer into view');
assert.match(scrolled[0], /answer/);

scrolled.length = 0;
await page.set('xr-ratio', '12');
assert.deepEqual(scrolled, [], 'an edit leaves the page where it is');

showAnswer([]);
console.log('✓ the answer comes into view after a run');
