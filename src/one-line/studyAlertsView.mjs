// The One-Line right rail's Alerts tab: a ranked list of study alerts that zooms
// to the component when clicked. What counts as an alert is decided in
// studyAlertsModel.mjs.

import { ALERT_KIND_LABELS, alertSummaryLabel, countAlertsBySeverity } from './studyAlertsModel.mjs';

const ALERT_LIMIT = 200;

/**
 * @param {HTMLElement | null} root
 * @param {readonly import('./studyAlertsModel.mjs').StudyAlert[]} alerts
 * @param {{ hasResults: boolean, onShow: (componentId: string) => void, onApplyFix?: (fix: import('../../analysis/alertFixProposals.mjs').RatingFix) => void, changes?: { resolved: readonly import('./studyAlertsModel.mjs').StudyAlert[], added: readonly import('./studyAlertsModel.mjs').StudyAlert[] } | null }} options
 */
export function renderStudyAlerts(root, alerts, { hasResults, onShow, onApplyFix, changes = null }) {
  if (!root) return;
  const doc = root.ownerDocument;
  root.innerHTML = '';
  const header = doc.createElement('div');
  header.className = 'right-rail-validation-header';
  const summary = doc.createElement('strong');
  summary.id = 'study-alerts-summary';
  summary.textContent = hasResults ? alertSummaryLabel(countAlertsBySeverity(alerts)) : 'No study results yet';
  header.append(summary);
  root.appendChild(header);
  if (changes && (changes.resolved.length || changes.added.length)) {
    const diff = doc.createElement('p');
    diff.id = 'study-alerts-changes';
    diff.className = 'study-alerts-changes';
    const part = (label, list) => (list.length ? `${label}: ${list.map(alert => `${alert.tag} ${ALERT_KIND_LABELS[alert.kind].toLowerCase()}`).join(', ')}` : '');
    diff.textContent = `Since the last update - ${[part('Resolved', changes.resolved), part('New', changes.added)].filter(Boolean).join('. ')}.`;
    root.appendChild(diff);
  }
  if (!alerts.length) {
    const empty = doc.createElement('p');
    empty.className = 'right-rail-empty';
    empty.textContent = hasResults
      ? 'Every studied component is within its limits.'
      : 'Run short circuit, load flow or arc flash from the Studies panel to flag over-duty equipment, voltage deviations and high incident energy here.';
    root.appendChild(empty);
    return;
  }
  const list = doc.createElement('ul');
  list.className = 'right-rail-list study-alert-list';
  alerts.slice(0, ALERT_LIMIT).forEach(alert => {
    const li = doc.createElement('li');
    li.className = `right-rail-validation-item study-alert study-alert-${alert.severity}`;
    li.dataset.alertKind = alert.kind;
    const button = doc.createElement('button');
    button.type = 'button';
    button.dataset.componentId = alert.componentId;
    button.textContent = `${alert.tag} - ${ALERT_KIND_LABELS[alert.kind]}: ${alert.message}`;
    button.addEventListener('click', () => onShow(alert.componentId));
    li.appendChild(button);
    if (alert.fix && onApplyFix) {
      const apply = doc.createElement('button');
      apply.type = 'button';
      apply.className = 'study-alert-fix';
      apply.textContent = `Apply: set rating to ${alert.fix.to} kA`;
      apply.title = `${alert.fix.summary} ${alert.fix.caveat}`;
      apply.addEventListener('click', () => onApplyFix(alert.fix));
      li.appendChild(apply);
    }
    if (alert.explanation?.length) {
      const details = doc.createElement('details');
      details.className = 'study-alert-explanation';
      const toggle = doc.createElement('summary');
      toggle.textContent = 'Show calculation';
      const steps = doc.createElement('ol');
      alert.explanation.forEach(line => {
        const step = doc.createElement('li');
        step.textContent = line;
        steps.appendChild(step);
      });
      details.append(toggle, steps);
      li.appendChild(details);
    }
    list.appendChild(li);
  });
  root.appendChild(list);
  if (alerts.length > ALERT_LIMIT) {
    const more = doc.createElement('p');
    more.className = 'right-rail-empty';
    more.textContent = `${alerts.length - ALERT_LIMIT} more alerts not shown.`;
    root.appendChild(more);
  }
}
