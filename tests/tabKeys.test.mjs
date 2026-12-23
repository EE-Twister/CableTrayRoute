import assert from 'node:assert/strict';
import { it } from 'node:test';
import { MiniDocument, MiniEvent } from './helpers/miniDom.mjs';

it('moves between tabs with the arrow keys, Home and End, and leaves a page with keys of its own alone', async () => {
  const document = new MiniDocument(`<html><body><div role="tablist"><button role="tab" id="a">A</button><button role="tab" id="b" disabled>B</button><button role="tab" id="c">C</button><button role="tab" id="d">D</button></div>
    <button id="other">Other</button></body></html>`);
  globalThis.document = document;
  await import('../src/components/tabKeys.js');
  const pressed = [];
  document.querySelectorAll('button').forEach(button => button.addEventListener('click', () => pressed.push(button.id)));
  const key = (id, name, more = {}) => document.getElementById(id).dispatchEvent(new MiniEvent('keydown', { key: name, bubbles: true, ...more }));
  key('a', 'ArrowRight');
  assert.deepEqual([pressed, document.activeElement.id], [['c'], 'c'], 'a tab that is off is passed over');
  key('d', 'ArrowRight');
  key('c', 'End');
  key('c', 'Home');
  assert.deepEqual(pressed, ['c', 'a', 'd', 'a']);
  key('a', 'ArrowDown');
  key('a', 'ArrowRight', { ctrlKey: true });
  key('other', 'ArrowRight');
  document.getElementById('a').addEventListener('keydown', event => event.preventDefault());
  key('a', 'ArrowRight');
  assert.equal(pressed.length, 4);
});
