/** What the pulls of a project come to: the answer, a bar for each pull, the table, and the tension along the chosen pull. */
import { describePulls, pullBarRows, pullStatus } from '../../analysis/answers/pullAnswers.mjs';
import { pullEnds, pullShare } from '../../analysis/pullProfile.mjs';
import { cableUnitWeight } from '../../analysis/supportSpan.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { barChartHtml, statusBadgeHtml } from '../components/resultViz.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { onUnitsChange } from '../units/unitLayer.mjs';
import { tensionChart } from './tensionChart.mjs';

const round = value => (Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : '–');

/** @param {any} pull @returns {string} the verdict of one pull, with how much of its limit it uses */
export function pullVerdictHtml(pull) {
  const { status, share } = pullShare(pull);
  const part = share === null ? '' : `, ${Math.round(share)}% of limit`;
  if (status === 'fail') return statusBadgeHtml('fail', `Over${part}`);
  if (pullStatus({ status, share }) === 'warn') return statusBadgeHtml('warn', `Near the limit${part}`);
  if (status === 'pass') return statusBadgeHtml('pass', `Pass${part}`);
  return statusBadgeHtml('na', pull.max_tension_lbs === null ? 'No cable weight' : pull.allowable_tension_lbs || pull.allowable_sidewall_pressure ? 'One limit missing' : 'Limits missing');
}

/** The equipment at each end, with the coordinates under it. @param {any} pull @returns {{ from: string, to: string }} */
export function pullEndsHtml(pull) {
  const ends = pullEnds(pull);
  const one = (tag, point) => (tag ? `${escapeHtml(tag)}${point && point !== '—' ? `<span class="pull-point" data-base-unit="ft">${escapeHtml(point)}</span>` : ''}` : `<span data-base-unit="ft">${escapeHtml(point || '–')}</span>`);
  return { from: one(ends.from, pull.from), to: one(ends.to, pull.to) };
}

/** @param {any[]} pulls @param {number | null} selected */
export function pullRowsHtml(pulls, selected) {
  return pulls.map(pull => {
    const tags = pull.cable_tags.length <= 3 ? pull.cable_tags.join(', ') : `${pull.cable_tags.slice(0, 3).join(', ')} and ${pull.cable_tags.length - 3} more`;
    const chosen = pull.pull_number === selected;
    const ends = pullEndsHtml(pull);
    return `<tr class="${pull.cable_count > 1 ? 'multi-cable-pull' : ''}${chosen ? ' pull-table-selected' : ''}" data-pull="${pull.pull_number}" tabindex="0" aria-selected="${chosen}">
      <td data-label="Pull">${pull.pull_number}</td>
      <td data-label="Status">${pullVerdictHtml(pull)}</td>
      <td data-label="Cables">${escapeHtml(tags)}<span class="pull-point">${escapeHtml(pull.cable_type)}, ${pull.cable_count} ${pull.cable_count === 1 ? 'cable' : 'cables'}</span></td>
      <td data-label="From (reel)">${ends.from}</td>
      <td data-label="To (puller)">${ends.to}</td>
      <td data-label="Length" class="num">${pull.total_length_ft}</td>
      <td data-label="Weight" class="num">${pull.total_weight_lb_ft === null ? '–' : Math.round(pull.total_weight_lb_ft * 100) / 100}</td>
      <td data-label="Highest tension" class="num">${round(pull.max_tension_lbs)}</td>
      <td data-label="Highest sidewall pressure" class="num">${round(pull.max_sidewall_pressure)}</td>
      <td><button type="button" class="btn view-pull-btn" data-pull="${pull.pull_number}" aria-label="Open pull card ${pull.pull_number}">Open card</button></td>
    </tr>`;
  }).join('');
}

/** @param {{ answerHost: any, barsHost: any, pulls: any[], leftOut: string[], onAction: (action: string) => void }} options */
export function renderPullAnswer({ answerHost, barsHost, pulls, leftOut, onAction }) {
  renderAnswer(answerHost, describePulls(pulls, { leftOut }), { onAction });
  barsHost.innerHTML = pulls.length ? `<h3 class="study-chart__title">How much of its limit each pull uses, worst first</h3>${barChartHtml(pullBarRows(pulls), { unit: '%', ariaLabel: 'Share of the limit for each pull' })}` : '';
}

/** The pull nearest its limit, else the one with the highest tension. @param {any[]} pulls @returns {number | null} */
export const pullToShowFirst = pulls => [...pulls].sort((a, b) => (pullShare(b).share ?? -1) - (pullShare(a).share ?? -1) || (b.max_tension_lbs ?? -1) - (a.max_tension_lbs ?? -1))[0]?.pull_number ?? null;

/** Draws the tension along one pull. @param {any} host @param {any} pull @returns {{ destroy: () => void }} */
export function showTension(host, pull) {
  const model = tensionChart(pull);
  host.replaceChildren();
  if (!model) { host.innerHTML = '<p class="field-hint">There is no tension to draw, because a cable of this pull has no weight.</p>'; return { destroy() {} }; }
  const chart = mountChart(host, model, { heading: 'h3' });
  const stop = onUnitsChange(() => chart.update(tensionChart(pull)));
  return { destroy() { stop(); chart.destroy(); } };
}

/** Cables without a weight get one from the published table, marked as an estimate. @param {any[]} cables */
export const withEstimatedWeights = cables => cables.map(cable => {
  const { weightLbFt, basis } = cableUnitWeight(cable);
  return weightLbFt && ['published', 'estimate'].includes(basis) ? { ...cable, weight_lb_ft: weightLbFt, weight_basis: 'estimate' } : cable;
});

/** The limits Optimal Route checked with, for the pulls that have none of their own. @param {any[]} pulls */
export const assumptionsWithRoutingLimits = pulls => Object.fromEntries(pulls.map(pull => [pull.pull_plan_id, {
  ...pull.assumptions,
  allowableTensionLbf: pull.allowable_tension_lbs ?? pull.routing_limits?.tensionLbf ?? null,
  allowableSidewallPressureLbfFt: pull.allowable_sidewall_pressure ?? pull.routing_limits?.sidewallLbfFt ?? null,
}]));
