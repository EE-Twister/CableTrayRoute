// @ts-check
/**
 * The answer of a structural page above its tables, from analysis/structuralAnswers.mjs.
 *
 * A thin stand-in: when the shared answer strip is on the page (src/components/answerStrip.mjs), answerBoxHtml() is
 * the one place to change, to answerStripHtml(buildAnswer(answer)).
 */
import { barChartHtml, escapeText, statusBadgeHtml } from './resultViz.mjs';

const WORDS = /** @type {Record<string, string>} */ ({ pass: 'Passes', warn: 'Partly checked', fail: 'Fails', info: 'Result', na: 'Not checked' });

/** A pass that leaves something out is never green. @param {any} answer */
const statusOf = answer => (answer.status === 'pass' && answer.coverage && answer.coverage.done < answer.coverage.total ? 'warn' : answer.status || 'info');

/** @param {any} measure */
function barStatus(measure) {
  if (!Number.isFinite(measure.max)) return undefined;
  return measure.value > measure.max ? 'fail' : 'pass';
}

/** @param {any} answer an answer of analysis/structuralAnswers.mjs @param {{ bars?: boolean }} [options] */
export function answerBoxHtml(answer, { bars = true } = {}) {
  if (!answer) return '';
  const status = statusOf(answer);
  const measures = (answer.measures || []).filter((/** @type {any} */ item) => Number.isFinite(item.value));
  const limited = measures.some((/** @type {any} */ item) => Number.isFinite(item.max));
  const chart = bars && (limited || measures.length > 2) ? barChartHtml(measures.map((/** @type {any} */ item) => ({
    label: item.label, value: item.value, limit: item.max, status: barStatus(item),
    valueLabel: `${item.value.toFixed(item.digits ?? 1)} ${item.unit || ''}${Number.isFinite(item.max) ? ` of ${Number(item.max.toFixed(2))} ${item.unit || ''}` : ''}`,
    note: item.note || '',
  })), { ariaLabel: 'Each value against its limit' }) : '';
  const coverage = answer.coverage && answer.coverage.done < answer.coverage.total
    ? `<p>${answer.coverage.done} of ${answer.coverage.total} ${escapeText(answer.coverage.unit || 'items')} checked. Not checked: ${
      (answer.coverage.missed || []).slice(0, 5).map((/** @type {any} */ item) => escapeText(`${item.label} (${item.reason})`)).join('; ')}${(answer.coverage.missed || []).length > 5 ? ` and ${answer.coverage.missed.length - 5} more` : ''}</p>` : '';
  const next = (answer.next || []).map((/** @type {any} */ step) => `<a href="${escapeText(step.href)}">${escapeText(step.label)}</a>`).join(' ');
  return `<section class="structural-answer" data-status="${status}" aria-label="The answer">
    <p class="structural-answer__headline">${statusBadgeHtml(status, answer.status === 'pass' && status === 'warn' ? 'Partly checked' : answer.label || WORDS[status])} <strong>${escapeText(answer.headline)}</strong></p>
    ${answer.worst?.text ? `<p>Worst: ${escapeText(answer.worst.item)}. ${escapeText(answer.worst.text)}</p>` : ''}
    ${chart}${coverage}
    ${answer.meaning ? `<p class="field-hint">${escapeText(answer.meaning)}</p>` : ''}
    ${next ? `<p>Next: ${next}</p>` : ''}
  </section>`;
}
