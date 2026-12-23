/** What the scenario comparison shows first: the answer, paired bars for each study, and a way to make a copy. */
import { cloneScenario, listScenarios, getCurrentScenario } from '../dataStore.mjs';
import { describeComparison, pairAnswers, pairedRows } from '../analysis/scenarioReport.mjs';
import { describeStudyAnswer } from '../analysis/answers/all.mjs';
import { renderAnswer } from './components/answerStrip.mjs';
import { escapeText, statusBadgeHtml } from './components/resultViz.mjs';
import { isValidScenarioName } from '../projectStorage.js';
import { showFieldMessage } from './components/fieldMessage.js';

/** Results that both scenarios can stand behind; an out-of-date one is left out of the bars. */
export function comparablePairs(comparison, first, second) {
  return comparison.studies.flatMap(study => {
    if (!study.before.valid || !study.after.valid) return [];
    try {
      return pairAnswers(study.label, describeStudyAnswer(study.key, first.studies?.[study.key]), describeStudyAnswer(study.key, second.studies?.[study.key]));
    } catch (error) {
      console.warn(`Scenario comparison: ${study.key} could not be read`, error);
      return [];
    }
  });
}

const barHtml = bar => `<div class="pair-bar"><span class="pair-bar__name">${escapeText(bar.name)}</span>
  <span class="pair-bar__track" aria-hidden="true"><span class="pair-bar__fill" style="width:${bar.share.toFixed(1)}%"></span>${bar.limitShare === null || bar.limitShare === undefined ? '' : `<span class="pair-bar__limit" style="left:${Math.min(100, bar.limitShare).toFixed(1)}%"></span>`}</span>
  <span class="pair-bar__value">${escapeText(bar.text)}</span></div>`;

export function renderComparison(comparison, pairs) {
  renderAnswer(document.getElementById('sc-answer'), describeComparison(comparison, pairs));
  const host = document.getElementById('sc-pairs');
  if (!host) return;
  const rows = pairedRows(pairs, comparison.beforeScenario, comparison.afterScenario);
  host.hidden = !rows.length;
  host.innerHTML = rows.length ? `<h2>Results Side By Side</h2>
    <p class="field-hint">Each pair has its own scale. The upright line is the limit, where the study has one. Better means further from the limit.</p>
    <ul class="pair-list">${rows.map(row => `<li class="pair">
      <p class="pair__name"><strong>${escapeText(row.study)}</strong> ${escapeText(row.name)} ${statusBadgeHtml(row.badge, row.badgeText)}</p>
      ${row.bars.map(bar => barHtml({ ...bar, limitShare: row.limitShare })).join('')}
      ${row.limitText ? `<p class="pair__limit">${escapeText(row.limitText)}</p>` : ''}
    </li>`).join('')}</ul>` : '';
}

/** @param {{ onMade: (from: string, name: string) => void }} page */
export function mountCopyForm({ onMade }) {
  const button = document.getElementById('sc-copy-btn');
  const field = document.getElementById('sc-copy-name');
  const from = document.getElementById('sc-select-a');
  if (!button || !field) return;
  button.addEventListener('click', () => {
    // A space can't be part of a name.
    const name = field.value.trim().replace(/\s+/g, '-');
    const problem = !name ? 'Give the copy a name, for example second-transformer.'
      : !isValidScenarioName(name) ? 'Use letters, digits, dashes and underscores, 64 at most.'
        : listScenarios().some(item => item.toLowerCase() === name.toLowerCase()) ? `There is already a scenario named ${name}.` : '';
    if (problem) { showFieldMessage(field, problem, { focus: true }); return; }
    const source = from?.value || getCurrentScenario();
    cloneScenario(name, source);
    if (!listScenarios().includes(name)) { showFieldMessage(field, 'The copy could not be made. Open or create a project first.'); return; }
    field.value = '';
    onMade(source, name);
  });
}
