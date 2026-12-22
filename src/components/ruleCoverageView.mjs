/** Shows what the Design Rule Checker looked at, rule by rule, as HTML strings that need no DOM. */
import { checkedCountText, DRC_RULE_STATUS_TEXT } from '../../analysis/designRuleCoverage.mjs';
import { escapeText, stackedBarHtml, statusBadgeHtml } from './resultViz.mjs';

const BADGE = {
  failed: 'fail', 'not-checked': 'na', incomplete: 'na', skipped: 'na', none: 'na',
  warning: 'warn', accepted: 'warn', passed: 'pass',
};

/** One segment per outcome, so a rule that was not checked is never drawn as a pass. */
export function ruleOutcomeBarHtml(rules) {
  return stackedBarHtml([
    { label: 'Rules failed', count: rules.failed, status: 'fail' },
    { label: 'To review', count: rules.review, status: 'warn' },
    { label: 'Not checked or partly checked', count: rules.notChecked, status: 'na' },
    { label: 'Rules passed', count: rules.passed, status: 'pass' },
  ], { ariaLabel: 'Rules by outcome' });
}

export function ruleCoverageTableHtml(coverage) {
  const rows = coverage.map(rule => `<tr>
      <th scope="row">${escapeText(rule.title)} <span class="drc-rule-id">${escapeText(rule.ruleId)}</span></th>
      <td>${statusBadgeHtml(BADGE[rule.status], DRC_RULE_STATUS_TEXT[rule.status])}</td>
      <td>${escapeText(checkedCountText(rule))}</td>
      <td>${rule.notChecked}</td>
      <td>${escapeText(rule.note)}</td>
    </tr>`).join('');
  return `<div class="drc-coverage" data-no-auto-summary tabindex="0" role="region" aria-label="What was checked">
    <table class="data-table">
      <caption>What was checked</caption>
      <thead><tr><th scope="col">Rule</th><th scope="col">Result</th><th scope="col">Checked</th><th scope="col">Not checked</th><th scope="col">What is missing</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>
  <p class="field-hint">Equipment in hazardous areas isn't checked here. Use <a href="hazareaclassification.html">Hazardous Area Classification</a>.</p>`;
}
