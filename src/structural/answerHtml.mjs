/**
 * The answer strip of a structural page as HTML, for results that are written as one text. The words come from the study's
 * own function (analysis/structuralAnswers.mjs), which the Dashboard and the reports use too.
 */
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import '../../analysis/answers/structural.mjs';
import { answerStripHtml } from '../components/answerStrip.mjs';
import { barChartHtml } from '../components/resultViz.mjs';

/** @param {string} studyKey @param {any} result the result as it is saved */
export const studyAnswerHtml = (studyKey, result) => answerStripHtml(describeStudyAnswer(studyKey, result));

/**
 * One bar per tray, worst first, under a heading. `rows` are those of barChartHtml().
 * @param {string} title @param {any[]} rows @param {{ ariaLabel?: string, max?: number }} [options]
 */
export const trayBarsHtml = (title, rows, { ariaLabel = title, max } = {}) => (rows.length ? `<section class="tray-bars"><h3>${title}</h3>${barChartHtml(rows, { ariaLabel, max })}</section>` : '');

/**
 * Draws a result again without closing what the reader had opened: the pages draw on every key.
 * @param {Element} host @param {string} html
 */
export function redraw(host, html) {
  const title = (/** @type {Element} */ item) => item.querySelector('summary')?.textContent;
  const open = [...host.querySelectorAll('details[open]')].map(title);
  host.innerHTML = html;
  host.querySelectorAll('details').forEach(item => { if (open.includes(title(item))) item.setAttribute('open', ''); });
}

/** The table behind an answer. The answer says the same in words, so it stays folded. @param {string} table */
export const numbersHtml = table => `<details class="method-note result-numbers"><summary>The numbers</summary>${table}</details>`;
