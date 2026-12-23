// @ts-check
/**
 * The answer strip: the verdict in words, each value on a bar with its limit marked, the worst item, how much was
 * checked, what it means and the next step. Its content is an answer from analysis/answerModel.mjs.
 *
 *   import { buildAnswer } from '../../analysis/answerModel.mjs';
 *   import { renderAnswer } from '../components/answerStrip.mjs';
 *
 *   renderAnswer(document.getElementById('answer'), buildAnswer({
 *     headline: '0.36% drop, limit 3%.',
 *     measures: [{ label: 'Voltage drop', value: 0.36, unit: '%', digits: 2, max: 3 }],
 *     meaning: 'At 26.3 A the same cable could be about 2,500 ft long.',
 *     next: [{ label: 'Add the feeder', action: 'feeder' }, { label: 'Open the Cable Schedule', href: 'cableschedule.html' }],
 *   }), { onAction: action => { if (action === 'feeder') addFeeder(); } });
 *
 * Put it above the numbers, in the element that holds the result, so that it is hidden and announced with them.
 */
import { barGeometry, countOf, withUnit } from '../../analysis/answerModel.mjs';
import { escapeText, statusBadgeHtml } from './resultViz.mjs';

const ITEMS_SHOWN = 12;

/** @param {{ item?: string, label?: string, href?: string }} entry */
const linked = ({ item, label = item, href }) => (href ? `<a href="${escapeText(href)}">${escapeText(label)}</a>` : escapeText(label));

/** @param {string} value */
function dateText(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * A value on its bar. The text beside it says the same, so the bar itself is only a picture.
 * @param {import('../../analysis/answerModel.mjs').Measure} measure
 */
export function measureBarHtml(measure) {
  const bar = barGeometry(measure);
  const status = measure.status;
  const head = `<div class="answer-measure__head"><span class="answer-measure__label">${escapeText(measure.label)}</span>
    <span class="answer-measure__value">${escapeText(measure.valueText)}</span>${measure.item ? ` <span class="answer-measure__item">${escapeText(measure.item)}</span>` : ''}</div>`;
  if (!bar) return `<li class="answer-measure viz-bar--${status}">${head}${measure.value === null ? '<div class="answer-bar answer-bar--none" aria-hidden="true"></div>' : ''}${measure.note ? `<p class="answer-measure__note">${escapeText(measure.note)}</p>` : ''}</li>`;
  const min = bar.limits.find(limit => limit.kind === 'min');
  const max = bar.limits.find(limit => limit.kind === 'max');
  const past = [
    ...(min ? [`<span class="answer-bar__past" style="left:0;width:${min.at.toFixed(2)}%"></span>`] : []),
    ...(max ? [`<span class="answer-bar__past" style="left:${max.at.toFixed(2)}%;width:${(100 - max.at).toFixed(2)}%"></span>`] : []),
  ].join('');
  // A lower limit's text ends at its line and an upper one's starts there, so that the two never meet. Past the middle an only one turns round.
  const name = measure.limitName || 'limit';
  const words = limit => (min && max
    ? (limit.kind === 'min' ? `${name} ${withUnit(limit.value)}` : measure.maxText)
    : `${name} ${measure.above ? 'more than ' : ''}${limit.kind === 'min' ? measure.minText : measure.maxText}`);
  const turned = limit => (min && max ? limit.kind === 'min' : limit.at > 50);
  const limits = bar.limits.map(limit => `<span class="answer-bar__limit${turned(limit) ? ' answer-bar__limit--before' : ''}" style="left:${limit.at.toFixed(2)}%"><span>${escapeText(words(limit))}</span></span>`).join('');
  const value = bar.filled
    ? `<span class="answer-bar__fill" style="width:${bar.value.toFixed(2)}%"></span>`
    : `<span class="answer-bar__mark" style="left:${bar.value.toFixed(2)}%"></span>`;
  return `<li class="answer-measure viz-bar--${status}">${head}
    <div class="answer-bar" aria-hidden="true">${past}${value}${limits}</div>
    <span class="visually-hidden">${escapeText(measure.limitText)}${measure.scale === 'log' ? ', on a logarithmic scale' : ''}</span>
    ${measure.note ? `<p class="answer-measure__note">${escapeText(measure.note)}</p>` : ''}
  </li>`;
}

/** @param {import('../../analysis/answerModel.mjs').Answer} answer */
function coverageHtml({ coverage }) {
  if (!coverage) return '';
  const missed = coverage.missed || [];
  const list = missed.length ? `<details class="answer__missed"><summary>What was left out</summary><ul>${missed.slice(0, ITEMS_SHOWN)
    .map(entry => `<li>${linked(entry)}${entry.reason ? `: ${escapeText(entry.reason)}` : ''}</li>`).join('')}${missed.length > ITEMS_SHOWN ? `<li>and ${countOf(missed.length - ITEMS_SHOWN, 'more', 'more')}</li>` : ''}</ul></details>` : '';
  const share = coverage.total ? Math.min(100, (coverage.done / coverage.total) * 100) : 0;
  return `<div class="answer__fact"><dt>Checked</dt><dd>${coverage.complete ? '' : `<span class="answer-coverage" aria-hidden="true"><span style="width:${share.toFixed(1)}%"></span></span>`}${escapeText(coverage.text)}${list}</dd></div>`;
}

/**
 * @param {import('../../analysis/answerModel.mjs').Answer} answer
 * @param {{ heading?: 'h2' | 'h3' | 'h4' | 'p' }} [options] the level of the headline in the page
 */
export function answerStripHtml(answer, { heading = 'h2' } = {}) {
  const { status, outdated } = answer;
  const saved = outdated ? dateText(outdated.savedAt) : '';
  const next = answer.next.map(step => (step.href
    ? `<li><a class="answer__step" href="${escapeText(step.href)}">${escapeText(step.label)}</a></li>`
    : `<li><button type="button" class="answer__step" data-answer-action="${escapeText(step.action)}">${escapeText(step.label)}</button></li>`)).join('');
  return `<section class="answer answer--${status}${outdated ? ' answer--outdated' : ''}" aria-label="Answer">
    <div class="answer__verdict">${statusBadgeHtml(status, answer.label)}
      ${outdated ? `<p class="answer__outdated">${escapeText(outdated.reason)} The answer below is from ${saved ? escapeText(saved) : 'the last run'}. Run again for a new one.</p>` : ''}
      <${heading} class="answer__headline">${escapeText(answer.headline)}</${heading}>
    </div>
    ${answer.measures.length ? `<ul class="answer__measures" role="list">${answer.measures.map(measureBarHtml).join('')}</ul>` : ''}
    ${answer.worst || answer.coverage || answer.meaning ? `<dl class="answer__facts">
      ${answer.meaning ? `<div class="answer__fact answer__fact--wide"><dt>What it means</dt><dd>${escapeText(answer.meaning)}</dd></div>` : ''}
      ${answer.worst ? `<div class="answer__fact"><dt>${escapeText(answer.worst.label || 'Worst item')}</dt><dd>${linked({ item: answer.worst.item, href: answer.worst.href })}${answer.worst.text ? `, ${escapeText(answer.worst.text)}` : ''}</dd></div>` : ''}
      ${coverageHtml(answer)}
    </dl>` : ''}
    ${answer.notes.map(note => `<p class="answer__note">${escapeText(note)}</p>`).join('')}
    ${next ? `<div class="answer__next"><strong>Next</strong><ul role="list">${next}</ul></div>` : ''}
  </section>`;
}

/**
 * Draws the answer in `host`, or empties it when there is none.
 * @param {any} host
 * @param {import('../../analysis/answerModel.mjs').Answer | null} answer
 * @param {{ heading?: 'h2' | 'h3' | 'h4' | 'p', onAction?: (action: string) => void }} [options] `onAction` gets the `action` of a next step
 */
export function renderAnswer(host, answer, { heading, onAction } = {}) {
  if (!host) return;
  // A next step often draws the answer again. The one who pressed it by keyboard stays here, and not at the top of the page.
  const focused = /** @type {any} */ (globalThis.document?.activeElement);
  const pressed = focused && focused !== host && host.contains?.(focused) ? focused.dataset?.answerAction || ' ' : '';
  host.innerHTML = answer ? answerStripHtml(answer, { heading }) : '';
  if (onAction) {
    host.querySelectorAll('[data-answer-action]').forEach(button => button.addEventListener('click', () => onAction(button.dataset.answerAction)));
  }
  if (!pressed || !answer) return;
  const again = [...host.querySelectorAll('[data-answer-action]')].find(button => button.dataset.answerAction === pressed) || host.querySelector('.answer__headline');
  if (again?.matches('.answer__headline')) again.setAttribute('tabindex', '-1');
  again?.focus({ preventScroll: true });
}
