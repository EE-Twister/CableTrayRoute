/**
 * The notice at the top of a study page, and the grey of a result that is out of date.
 *
 * The notice says when the study was run and what changed since, in the words of describeStudyChanges()
 * (analysis/studyChanges.mjs): the first few changes, the rest behind "And 4 more changes", and a button that runs
 * the study again. The old result stays readable below it, in grey and with its date, so nobody takes it for a
 * current one. studyLifecycle.js calls this whenever the assessment changes.
 */
import { describeStudyChanges } from '../../analysis/studyChanges.mjs';
import { studyName } from '../../analysis/studyNames.mjs';

const STALE = 'data-result-stale';
const SHOWN_CHANGES = 3;

/** The date and time of a run as the user writes them, or ''. @param {string | null | undefined} capturedAt */
export function runDate(capturedAt) {
  const date = capturedAt ? new Date(capturedAt) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

const HEADLINES = {
  stale: 'Out of date',
  unknown: 'Not confirmed',
  incomplete: 'Not complete',
};
const NEXT_STEP = {
  stale: 'The old result below is kept for reference. Do not issue it.',
  unknown: 'Run it again before you use or issue it.',
  incomplete: 'Add what the answer below names as missing, if anything, and run the study again before you issue the result.',
};

/**
 * What the notice says, without a page, so that it can be tested.
 * @param {string} state 'current' | 'stale' | 'unknown' | 'incomplete'
 * @param {Array<{ studyKey: string, assessment: any, dirty?: boolean }>} assessments the page's saved studies
 * @param {{ inProject?: boolean, single?: boolean }} [options] `single`: the page has one study, so it isn't named
 * @returns {{ headline: string, items: string[], shown: number, next: string, run?: string }} `run`: the words of the button
 */
export function studyNoticeContent(state, assessments, { inProject = true, single = assessments.length < 2 } = {}) {
  const present = assessments.filter(item => item.assessment?.present);
  // A first visit has nothing to confirm, and nothing to run again.
  if (state === 'unknown' && !present.length) return { headline: '', items: [], shown: 0, next: 'No result is saved yet. Run the study to save one.', run: 'Run' };
  const dates = [...new Set(present.map(item => runDate(item.assessment?.provenance?.capturedAt)).filter(Boolean))];
  if (state === 'current') {
    const run = dates.length ? ` (run ${dates[0]})` : '';
    return { headline: '', items: [], shown: 0, next: inProject ? `Result is up to date with the project${run}.` : `Result matches the inputs on this page${run}.` };
  }
  // A page with several studies, of which some were never run.
  if (state === 'unknown' && present.length && present.every(item => !item.dirty && item.assessment.freshness === 'current' && item.assessment.eligible)) {
    const named = list => list.map(item => studyName(item.studyKey)).join(', ');
    const run = dates.length === 1 ? ` (run ${dates[0]})` : '';
    return { headline: '', items: [], shown: 0, next: `Up to date${run}: ${named(present)}. Not run yet: ${named(assessments.filter(item => !item.assessment?.present))}.` };
  }
  const items = present.flatMap(({ studyKey, assessment, dirty }) => {
    const words = describeStudyChanges(assessment, { limit: Infinity });
    // Another study of this page that is fine has nothing to say.
    const own = words.state === state || (state === 'incomplete' && words.state !== 'stale') ? words.items : [];
    const all = [...(dirty && state === 'stale' ? ['An input on this page changed after the run.'] : []), ...own];
    return all.map(item => (single ? item : `${studyName(studyKey)}: ${item}`));
  });
  const when = dates.length === 1 ? `. Run ${dates[0]}` : '';
  return { headline: `${HEADLINES[state]}${when}`, items, shown: items.length > SHOWN_CHANGES + 1 ? SHOWN_CHANGES : items.length, next: NEXT_STEP[state] };
}

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const list = items => {
  const node = element('ul', 'study-change-list');
  items.forEach(item => node.appendChild(element('li', '', item)));
  return node;
};

/**
 * Fill the notice. It is only drawn again when its words change, because it is read out each time.
 * @param {HTMLElement} notice
 * @param {ReturnType<typeof studyNoticeContent>} content
 * @param {HTMLElement | null} runControl the page's own button for this study
 */
export function drawStudyNotice(notice, content, runControl = null) {
  const words = JSON.stringify([content, runControl?.id || Boolean(runControl)]);
  if (notice.dataset.studyNotice === words) return;
  notice.dataset.studyNotice = words;
  notice.replaceChildren();
  if (content.headline) notice.appendChild(element('strong', 'study-change-headline', `${content.headline}.`));
  if (content.items.length) notice.appendChild(list(content.items.slice(0, content.shown)));
  const rest = content.items.slice(content.shown);
  if (rest.length) {
    const more = element('details', 'study-change-more');
    more.appendChild(element('summary', '', `And ${rest.length} more changes`));
    more.appendChild(list(rest));
    notice.appendChild(more);
  }
  notice.appendChild(element('p', 'study-change-next', content.next));
  if (runControl) {
    const button = element('button', 'btn secondary-btn study-change-run', content.run || 'Run again');
    button.type = 'button';
    button.addEventListener('click', () => {
      runControl.scrollIntoView?.({ block: 'nearest' });
      runControl.click();
    });
    notice.appendChild(button);
  }
}

/**
 * Grey the results that are out of date, each with the date of its run, and give the others their colors back.
 * @param {Array<{ region: HTMLElement, capturedAt: string | null }>} stale
 */
export function markStaleResults(stale) {
  const wanted = new Map(stale.filter(item => item.region).map(item => [item.region, item.capturedAt]));
  document.querySelectorAll(`[${STALE}]`).forEach(region => {
    if (!wanted.has(region)) region.removeAttribute(STALE);
  });
  wanted.forEach((capturedAt, region) => {
    // The label is drawn by the style sheet from this attribute, so pages that redraw their result can't remove it.
    const date = runDate(capturedAt);
    const label = date ? `Old result, run ${date}` : 'Old result';
    if (region.getAttribute(STALE) !== label) region.setAttribute(STALE, label);
  });
}
