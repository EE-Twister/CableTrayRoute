// The One-Line guided tour: a card that walks through the main controls and
// highlights each one. Next, Enter, Space or a click on the backdrop advances;
// Skip or Escape ends it. The steps and where the card goes come from
// onboardingTourModel.mjs.
import { ONE_LINE_TOUR_STEPS, tourAdvanceLabel, tourCardPosition } from './onboardingTourModel.mjs';

/**
 * @param {{ doc: Document, win: Window, steps?: readonly { element: string, text: string }[] }} deps
 * @returns {{ start: () => void, end: () => void }}
 */
export function createOneLineTour({ doc, win, steps = ONE_LINE_TOUR_STEPS }) {
  let tourIndex = 0;
  let tourOverlay = null;
  let tourModal = null;
  let tourResizeHandler = null;
  let tourKeyHandler = null;

  function positionTourModal(target) {
    if (!tourModal) return;
    if (target) {
      const rect = target.getBoundingClientRect();
      const card = { width: tourModal.offsetWidth, height: tourModal.offsetHeight };
      const { top, left } = tourCardPosition(rect, card, { width: win.innerWidth, height: win.innerHeight });
      tourModal.style.top = `${top}px`;
      tourModal.style.left = `${left}px`;
      tourModal.style.transform = 'none';
      tourModal.classList.add('anchored');
    } else {
      tourModal.style.top = '50%';
      tourModal.style.left = '50%';
      tourModal.style.transform = 'translate(-50%, -50%)';
      tourModal.classList.remove('anchored');
    }
  }

  function showTourStep() {
    if (!tourModal) return;
    const step = steps[tourIndex];
    const textEl = tourModal.querySelector('#tour-text');
    if (textEl) textEl.textContent = step.text;
    doc.querySelectorAll('.tour-highlight').forEach(el => el.classList.remove('tour-highlight'));
    const target = step.element ? doc.querySelector(step.element) : null;
    if (target) target.classList.add('tour-highlight');
    const next = tourModal.querySelector('#tour-next');
    if (next) next.textContent = tourAdvanceLabel(tourIndex, steps.length);
    positionTourModal(target);
  }

  function endTour() {
    doc.querySelectorAll('.tour-highlight').forEach(el => el.classList.remove('tour-highlight'));
    if (tourResizeHandler) {
      win.removeEventListener('resize', tourResizeHandler);
      tourResizeHandler = null;
    }
    if (tourKeyHandler) {
      doc.removeEventListener('keydown', tourKeyHandler, true);
      tourKeyHandler = null;
    }
    tourOverlay?.remove();
    tourModal?.remove();
    tourOverlay = null;
    tourModal = null;
  }

  function startTour() {
    tourIndex = 0;
    tourOverlay = doc.createElement('div');
    tourOverlay.className = 'tour-overlay';
    tourModal = doc.createElement('div');
    tourModal.className = 'tour-modal';
    tourModal.setAttribute('tabindex', '-1');
    // The markup keeps its original indentation: it becomes the card's text nodes.
    tourModal.innerHTML = `
    <div class="tour-content">
      <p id="tour-text"></p>
      <div class="tour-actions">
        <button type="button" id="tour-skip">Skip</button>
        <button type="button" id="tour-next">Next</button>
      </div>
    </div>`;
    doc.body.appendChild(tourOverlay);
    doc.body.appendChild(tourModal);
    const advance = () => {
      tourIndex++;
      if (tourIndex >= steps.length) {
        endTour();
      } else {
        showTourStep();
      }
    };
    tourModal.querySelector('#tour-next').addEventListener('click', advance);
    tourModal.querySelector('#tour-skip').addEventListener('click', () => endTour());
    tourOverlay.addEventListener('click', advance);
    tourKeyHandler = e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        endTour();
      } else if (e.key === 'Enter' || e.key === ' ') {
        if (!tourModal) return;
        if (tourModal.contains(doc.activeElement)) {
          e.preventDefault();
          advance();
        }
      }
    };
    doc.addEventListener('keydown', tourKeyHandler, true);
    tourResizeHandler = () => showTourStep();
    win.addEventListener('resize', tourResizeHandler);
    showTourStep();
    try {
      tourModal.focus();
    } catch { /* element may have been detached between render and focus; tour still works without focus ring */ }
  }

  return { start: startTour, end: endTour };
}
