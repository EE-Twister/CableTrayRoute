// The One-Line validation issues on screen: the red badges and tooltips on
// flagged components, the Fix-it list, and the right rail's Validation tab.
// What each shows is decided in validationIssueModel.mjs.

import {
  RIGHT_RAIL_ISSUE_LIMIT,
  componentTooltip,
  groupIssueMessagesByComponent,
  issueBadge,
  issueCountLabel,
  quickFixLabel,
  remainingIssuesMessage,
  tooltipWithIssues
} from './validationIssueModel.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Clear every component's issue badge and `invalid` class, and reset its
 * tooltip to label, voltage and rating.
 *
 * @param {SVGSVGElement | null} svg
 * @param {object[]} components
 * @param {{ resolveComponentVoltageVolts: Function, formatVoltage: Function }} deps
 */
export function resetValidationIssueMarkers(svg, components, deps) {
  if (!svg) return;
  const componentsById = new Map();
  components.forEach(c => {
    if (!componentsById.has(c.id)) componentsById.set(c.id, c);
  });
  svg.querySelectorAll('g.component').forEach(g => {
    g.classList.remove('invalid');
    g.querySelectorAll('.issue-badge').forEach(b => b.remove());
    const comp = componentsById.get(g.dataset.id);
    if (!comp) return;
    g.setAttribute('data-tooltip', componentTooltip(comp, deps));
  });
}

/**
 * Reset the markers, then flag each component that has issues: the `invalid`
 * class, the issue messages appended to its tooltip, and a badge in its
 * top-right corner.
 *
 * @param {SVGSVGElement | null} svg
 * @param {object[]} components
 * @param {object[]} issues
 * @param {{
 *   resolveComponentVoltageVolts: Function,
 *   formatVoltage: Function,
 *   componentBounds: (comp: object) => { top: number, right: number }
 * }} deps
 */
export function applyValidationIssueMarkers(svg, components, issues, deps) {
  if (!svg) return;
  resetValidationIssueMarkers(svg, components, deps);
  if (!issues.length) return;
  const doc = svg.ownerDocument;

  groupIssueMessagesByComponent(issues).forEach((messages, id) => {
    const g = svg.querySelector(`g.component[data-id="${id}"]`);
    if (!g) return;
    g.classList.add('invalid');
    g.setAttribute('data-tooltip', tooltipWithIssues(g.getAttribute('data-tooltip'), messages));
    const comp = components.find(c => c.id === id) || {};
    const badge = issueBadge(messages, deps.componentBounds(comp));
    const group = doc.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'issue-badge');
    group.dataset.issueCount = String(badge.count);
    const title = doc.createElementNS(SVG_NS, 'title');
    title.textContent = badge.title;
    const circ = doc.createElementNS(SVG_NS, 'circle');
    circ.setAttribute('cx', badge.x);
    circ.setAttribute('cy', badge.y);
    circ.setAttribute('r', badge.radius);
    const txt = doc.createElementNS(SVG_NS, 'text');
    txt.setAttribute('x', badge.x);
    txt.setAttribute('y', badge.textY);
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('dominant-baseline', 'middle');
    txt.textContent = badge.text;
    group.appendChild(title);
    group.appendChild(circ);
    group.appendChild(txt);
    g.appendChild(group);
  });
}

/**
 * Fill the Fix-it list: one row per issue with a Show button.
 *
 * @param {HTMLElement} list
 * @param {object[]} issues
 * @param {{ onShow: (componentId: string) => void }} handlers
 */
export function renderValidationFixList(list, issues, { onShow }) {
  const doc = list.ownerDocument;
  list.innerHTML = '';
  issues.forEach(issue => {
    const li = doc.createElement('li');
    const message = doc.createElement('span');
    message.textContent = issue.message;
    const showBtn = doc.createElement('button');
    showBtn.type = 'button';
    showBtn.className = 'cross-probe-link';
    showBtn.textContent = 'Show';
    showBtn.setAttribute('aria-label', `Show ${issue.component || 'issue'} on the one-line`);
    showBtn.addEventListener('click', () => onShow(issue.component));
    li.append(message, showBtn);
    list.appendChild(li);
  });
}

/**
 * Fill the right rail's Validation tab: the count, a Validate button, and the
 * first issues with their quick fixes.
 *
 * @param {HTMLElement | null} root
 * @param {object[]} issues
 * @param {{
 *   onValidate: () => void,
 *   onShow: (componentId: string) => void,
 *   onQuickFix: (issue: object) => void
 * }} handlers
 */
export function renderRightRailValidation(root, issues, { onValidate, onShow, onQuickFix }) {
  if (!root) return;
  const doc = root.ownerDocument;
  root.innerHTML = '';
  const header = doc.createElement('div');
  header.className = 'right-rail-validation-header';
  const count = doc.createElement('strong');
  count.textContent = issueCountLabel(issues.length);
  const validateBtn = doc.createElement('button');
  validateBtn.type = 'button';
  validateBtn.className = 'btn';
  validateBtn.textContent = 'Validate';
  validateBtn.addEventListener('click', () => onValidate());
  header.append(count, validateBtn);
  root.appendChild(header);
  if (!issues.length) {
    const empty = doc.createElement('p');
    empty.className = 'right-rail-empty';
    empty.textContent = 'Run Validate after drawing or editing to refresh code and connectivity checks.';
    root.appendChild(empty);
    return;
  }
  const list = doc.createElement('ul');
  list.className = 'right-rail-list';
  issues.slice(0, RIGHT_RAIL_ISSUE_LIMIT).forEach(issue => {
    const li = doc.createElement('li');
    li.className = 'right-rail-validation-item';
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = issue.message;
    button.addEventListener('click', () => onShow(issue.component));
    li.appendChild(button);
    const fixLabel = quickFixLabel(issue);
    if (fixLabel) {
      const fixBtn = doc.createElement('button');
      fixBtn.type = 'button';
      fixBtn.className = 'right-rail-fix-btn';
      fixBtn.textContent = fixLabel;
      fixBtn.addEventListener('click', event => {
        event.stopPropagation();
        onQuickFix(issue);
      });
      li.appendChild(fixBtn);
    }
    list.appendChild(li);
  });
  root.appendChild(list);
  if (issues.length > RIGHT_RAIL_ISSUE_LIMIT) {
    const more = doc.createElement('p');
    more.className = 'right-rail-muted';
    more.textContent = remainingIssuesMessage(issues.length);
    root.appendChild(more);
  }
}
