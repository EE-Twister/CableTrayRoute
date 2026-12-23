/**
 * Brings the answer into view after a run. On a long form the run button stands at the bottom and the answer at the top,
 * so without this a run seems to do nothing. An answer that can be seen already stays where it is.
 */

/** The answer needs this much of the window to count as seen: its headline and first bar. */
const ENOUGH = 160;

/** @param {{ top: number, bottom: number }} box @param {number} windowHeight @param {number} [cover] height of the bar that stays at the top */
export const isAnswerSeen = ({ top, bottom }, windowHeight, cover = 60) => top >= cover - 1 && Math.min(bottom, top + ENOUGH) <= windowHeight;

/** @param {Element[]} regions the elements the result is drawn in */
export function showAnswer(regions) {
  const drawn = regions.filter(region => region.isConnected !== false && !region.hidden && region.getClientRects?.().length);
  const target = drawn.map(region => region.querySelector('.answer')).find(answer => answer?.getClientRects?.().length) || drawn[0];
  if (!target?.scrollIntoView) return;
  const bar = document.querySelector('.top-nav')?.getBoundingClientRect?.();
  if (isAnswerSeen(target.getBoundingClientRect(), window.innerHeight, Math.max(0, bar?.bottom ?? 0))) return;
  target.classList.add('answer-in-view');
  target.scrollIntoView({ block: 'start' });
}
