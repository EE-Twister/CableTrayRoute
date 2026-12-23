/** After a press on the main button the page moves to the new answer, unless it is in view or the person moved on. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { initAnswerInView } from '../src/components/answerInView.js';

function setUp(top) {
  const handlers = {};
  const documentHandlers = {};
  let report = null;
  let moved = 0;
  Object.assign(globalThis, {
    innerHeight: 800,
    requestAnimationFrame: run => run(),
    MutationObserver: class { constructor(run) { report = run; } observe() {} disconnect() { report = null; } },
    document: { activeElement: null, addEventListener: (type, run) => { documentHandlers[type] = run; }, removeEventListener: type => { delete documentHandlers[type]; } },
  });
  initAnswerInView({ addEventListener: (type, run) => { handlers[type] = run; }, contains: () => true });
  const answer = { isConnected: true, matches: selector => selector === '.answer', getClientRects: () => [1], getBoundingClientRect: () => ({ top }), scrollIntoView: () => { moved += 1; } };
  const button = { disabled: false, closest: selector => (selector.includes('.primary-btn') ? button : null) };
  return {
    press: () => handlers.click({ target: button }),
    draw: () => report?.([{ addedNodes: [answer] }]),
    person: type => documentHandlers[type]?.({}),
    moved: () => moved,
  };
}

it('moves to an answer that is out of view, once', () => {
  const page = setUp(-1400);
  page.draw();
  assert.equal(page.moved(), 0, 'nobody pressed the button: an answer that follows the inputs moves nothing');
  page.press();
  page.draw();
  page.draw();
  assert.equal(page.moved(), 1);
});

it('leaves the page where it is when the answer is in view or the person scrolls', () => {
  const seen = setUp(200);
  seen.press();
  seen.draw();
  assert.equal(seen.moved(), 0);
  const scrolled = setUp(1900);
  scrolled.press();
  scrolled.person('wheel');
  scrolled.draw();
  assert.equal(scrolled.moved(), 0);
});
