import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ONE_LINE_TOUR_STEPS,
  TOUR_CARD_GAP,
  TOUR_CARD_MARGIN,
  tourAdvanceLabel,
  tourCardPosition
} from '../src/one-line/onboardingTourModel.mjs';

describe('One-Line guided tour', () => {
  it('walks through the palette, connect, diagram and export controls', () => {
    assert.deepEqual(ONE_LINE_TOUR_STEPS.map(step => step.element), ['#component-buttons', '#connect-btn', '#diagram', '#export-btn']);
    assert.ok(ONE_LINE_TOUR_STEPS.every(step => step.text.endsWith('.')));
    assert.ok(Object.isFrozen(ONE_LINE_TOUR_STEPS));
  });

  it('labels the last step Finish', () => {
    assert.deepEqual([0, 1, 2, 3].map(index => tourAdvanceLabel(index, 4)), ['Next', 'Next', 'Next', 'Finish']);
  });

  const viewport = { width: 1000, height: 800 };
  const card = { width: 300, height: 120 };

  it('puts the card below the control', () => {
    assert.deepEqual(tourCardPosition({ top: 100, bottom: 140, left: 200 }, card, viewport), { top: 140 + TOUR_CARD_GAP, left: 200 });
  });

  it('puts the card above the control when it would run past the bottom', () => {
    assert.deepEqual(tourCardPosition({ top: 600, bottom: 700, left: 200 }, card, viewport), { top: 600 - 120 - TOUR_CARD_GAP, left: 200 });
    assert.equal(tourCardPosition({ top: 20, bottom: 790, left: 200 }, card, viewport).top, TOUR_CARD_MARGIN, 'never above the top margin');
  });

  it('keeps the card inside the left and right margins', () => {
    assert.equal(tourCardPosition({ top: 0, bottom: 10, left: -50 }, card, viewport).left, TOUR_CARD_MARGIN);
    assert.equal(tourCardPosition({ top: 0, bottom: 10, left: 900 }, card, viewport).left, 1000 - 300 - TOUR_CARD_MARGIN);
    assert.equal(tourCardPosition({ top: 0, bottom: 10, left: 900 }, { width: 2000, height: 10 }, viewport).left, TOUR_CARD_MARGIN);
  });
});
