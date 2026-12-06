// @ts-check
// The One-Line guided tour as data: the steps it walks through and where the
// step card goes beside the highlighted control. onboardingTourView.mjs shows
// the card.

/**
 * @typedef {{ element: string, text: string }} TourStep
 * @typedef {{ top: number, bottom: number, left: number }} TourTargetRect
 */

/** Gap between the card and the control it points at, in pixels. */
export const TOUR_CARD_GAP = 12;
/** Space kept between the card and the window edges, in pixels. */
export const TOUR_CARD_MARGIN = 16;

/** @type {readonly TourStep[]} */
export const ONE_LINE_TOUR_STEPS = Object.freeze([
  { element: '#component-buttons', text: 'Add components from the palette.' },
  { element: '#connect-btn', text: 'Connect components using this button then selecting two components.' },
  { element: '#diagram', text: 'Select a component to edit its properties.' },
  { element: '#export-btn', text: 'Use Export to download your diagram.' }
]);

/**
 * Where the step card goes: below the control, or above it when it would run
 * past the bottom of the window, and never closer than the margin to the left,
 * right or top edge.
 *
 * @param {TourTargetRect} target  the control's client rectangle
 * @param {{ width: number, height: number }} card  the card's size
 * @param {{ width: number, height: number }} viewport  the window's inner size
 * @returns {{ top: number, left: number }}
 */
export function tourCardPosition(target, card, viewport) {
  let top = target.bottom + TOUR_CARD_GAP;
  if (top + card.height > viewport.height - TOUR_CARD_MARGIN) {
    top = Math.max(TOUR_CARD_MARGIN, target.top - card.height - TOUR_CARD_GAP);
  }
  const maxLeft = Math.max(TOUR_CARD_MARGIN, viewport.width - card.width - TOUR_CARD_MARGIN);
  const left = Math.min(Math.max(TOUR_CARD_MARGIN, target.left), maxLeft);
  return { top, left };
}

/**
 * The label of the card's advance button: Finish on the last step.
 *
 * @param {number} index
 * @param {number} stepCount
 */
export function tourAdvanceLabel(index, stepCount) {
  return index === stepCount - 1 ? 'Finish' : 'Next';
}
