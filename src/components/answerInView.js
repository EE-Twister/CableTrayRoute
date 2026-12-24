/**
 * Brings the answer into view after a run. The main button stands under the inputs and the answer above or beside
 * them, so on a long form pressing it seemed to do nothing.
 *
 * It waits for the answer strip (answerStrip.mjs) to be drawn after a press on the page's main button or Enter in a
 * form, and moves the page only when the headline is out of view. A run that stops at a wrong input moves nothing: the
 * page is then at that field. So does anything the person does while the run is going.
 */
const MAIN_BUTTONS = '.primary-btn, .btn-primary, button[type="submit"]';
const NOT_THESE = 'dialog, .modal, [role="dialog"], .site-strip, .study-review-panel, [data-study-lifecycle-ignore]';
const WAIT_MS = 60000;
const MOVES = ['wheel', 'touchmove', 'pointerdown', 'keydown'];

/** The first answer strip among nodes that were just put in the page. */
function drawnAnswer(records) {
  for (const { addedNodes } of records) {
    for (const node of addedNodes) {
      const answer = node.matches?.('.answer') ? node : node.querySelector?.('.answer');
      if (answer?.isConnected !== false && answer) return answer;
    }
  }
  return null;
}

/** Is the first line of the answer where a person looks: under the header and not at the very bottom? */
export function isInView(element, view = globalThis) {
  const { top } = element.getBoundingClientRect();
  return top >= 60 && top <= view.innerHeight * 0.7;
}

export function initAnswerInView(main = document.querySelector('main')) {
  if (!main || typeof MutationObserver === 'undefined') return;
  let stop = () => {};

  function wait() {
    stop();
    const observer = new MutationObserver(records => {
      const answer = drawnAnswer(records);
      if (!answer) return;
      stop();
      requestAnimationFrame(() => {
        if (!answer.isConnected || document.activeElement?.getAttribute?.('aria-invalid') === 'true') return;
        // A page whose panel opens with the number (docs/ui-look.md) shows that, and the answer in words below it.
        const lead = answer.closest?.('.sleek-panel')?.querySelector('[data-leads-answer]');
        const first = lead?.getClientRects().length ? lead : answer;
        if (first.getClientRects().length && !isInView(first)) first.scrollIntoView({ block: first === lead ? 'center' : 'start' });
      });
    });
    const timer = setTimeout(() => stop(), WAIT_MS);
    stop = () => {
      clearTimeout(timer);
      observer.disconnect();
      MOVES.forEach(type => document.removeEventListener(type, stop, true));
      stop = () => {};
    };
    observer.observe(main, { childList: true, subtree: true });
    MOVES.forEach(type => document.addEventListener(type, stop, { capture: true, passive: true }));
  }

  const own = element => element && main.contains(element) && !element.closest(NOT_THESE);
  // Before the page's own handler, which can draw the answer at once.
  main.addEventListener('click', event => {
    const button = event.target?.closest?.(MAIN_BUTTONS);
    if (own(button) && !button.disabled) wait();
  }, true);
  main.addEventListener('submit', event => { if (own(event.target)) wait(); }, true);
}
