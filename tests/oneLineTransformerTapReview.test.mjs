import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  tapReviewCaseRow,
  tapReviewDetails,
  tapReviewIneligibleText,
  tapReviewRecommendation,
  tapReviewSummary
} from '../src/one-line/transformerTapReviewModel.mjs';
import { TAP_REVIEW_PANEL, renderTransformerTapReviewPanel } from '../src/one-line/transformerTapReviewView.mjs';

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    const el = this;
    this.classList = {
      add: (...names) => { el.className = [...new Set([...el.className.split(' ').filter(Boolean), ...names])].join(' '); },
      remove: (...names) => { el.className = el.className.split(' ').filter(n => n && !names.includes(n)).join(' '); },
      contains: name => el.className.split(' ').includes(name)
    };
  }
  set innerHTML(_) { this.children = []; }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); return node; }
  findAll(match) {
    return this.children.flatMap(child => [...(match(child) ? [child] : []), ...child.findAll(match)]);
  }
}

const doc = { createElement: tag => new FakeElement(tag) };

const feasibleCases = [
  { isCurrent: true, tapRatio: 1, tapPercent: 0, targetVoltagePu: 0.96, deltaVoltagePct: -4, deltaVoltagePu: 0, systemMinPu: 0.95, systemMaxPu: 1.01, feasible: true, converged: true, violations: 0 },
  { tapRatio: 1.025, tapPercent: 2.5, targetVoltagePu: 0.985, deltaVoltagePct: -1.5, deltaVoltagePu: 0.025, systemMinPu: 0.97, systemMaxPu: 1.03, feasible: true, converged: true, violations: 0 },
  { tapRatio: 1.05, tapPercent: 5, targetVoltagePu: null, deltaVoltagePct: null, deltaVoltagePu: 0.05, systemMinPu: 0.99, systemMaxPu: 1.07, feasible: false, converged: true, violations: 2 },
  { tapRatio: 0.95, tapPercent: -5, targetVoltagePu: null, deltaVoltagePct: null, deltaVoltagePu: -0.05, systemMinPu: NaN, systemMaxPu: NaN, feasible: false, converged: false, violations: 0 }
];

const eligible = {
  transformerId: 'T1', label: 'T-1', eligible: true, minTapVolts: 460.5, maxTapVolts: 500, stepPercent: 2.5,
  setpointPu: 1, minVoltagePu: 0.95, maxVoltagePu: 1.05, controlledBusId: 'B2',
  currentTapRatio: 1, recommendedTapRatio: 1.025, recommendationReason: 'Raises the low bus.', cases: feasibleCases
};

describe('Transformer Tap Review model', () => {
  it('summarises the evaluated transformers and limits', () => {
    assert.equal(
      tapReviewSummary({ transformers: [{}], balanced: true, voltageLimits: { source: 'workflow_override', minPu: 0.95, maxPu: 1.05 } }),
      'Evaluated 1 transformer · balanced load flow · workflow voltage limits 0.95 pu to 1.05 pu'
    );
    assert.match(tapReviewSummary({ transformers: [{}, {}], balanced: false, voltageLimits: {} }), /^Evaluated 2 transformers · A\/B\/C load flow · default limits when transformer limits are unset — to —$/);
  });

  it('describes the permitted range in volts or as a ratio', () => {
    assert.match(tapReviewDetails(eligible), /^Permitted range 460\.5–500 V · step 2\.5% · setpoint 1 pu · voltage limits 0\.95 pu to 1\.05 pu · controlled bus B2$/);
    const ratio = tapReviewDetails({ minRatio: 0.95, maxRatio: 1.05, stepPercent: 2.5 });
    assert.match(ratio, /^Permitted range -5% to 5% · step 2\.5%/);
    assert.match(ratio, /controlled bus secondary bus$/);
  });

  it('words the ineligible, keep, change and no-solution recommendations', () => {
    assert.match(tapReviewIneligibleText({}), /^Tap constraints are incomplete\. Add or verify LTC/);
    assert.match(tapReviewIneligibleText({ reasonText: 'LTC disabled.' }), /^LTC disabled\. Add or verify/);
    assert.deepEqual(tapReviewRecommendation(eligible), { text: 'Recommendation: 2.5% tap (1.025 pu ratio). Raises the low bus.', warning: false });
    assert.equal(tapReviewRecommendation({ ...eligible, recommendedTapRatio: 1 }).text, 'Recommendation: keep the current 0% tap. Raises the low bus.');
    assert.deepEqual(tapReviewRecommendation({ recommendedTapRatio: null }), { text: 'No feasible permitted tap step was found.', warning: true });
  });

  it('names the winding and the volts to set where the range is in volts of one', () => {
    // 480 V / 0.96875 = 495.5 V: a primary ratio below one is a higher secondary tap.
    const secondary = { ...eligible, tapWinding: 'secondary', nominalTapVolts: 480, recommendedTapRatio: 0.96875 };
    assert.match(tapReviewDetails(secondary), /^Permitted range 460\.5–500 V on the secondary winding · /);
    assert.match(tapReviewRecommendation(secondary).text, /ratio on the primary, which is a 495\.5 V secondary tap\)\. Raises the low bus\.$/);
    assert.match(tapReviewCaseRow(secondary, { ...feasibleCases[1], tapRatio: 0.96875, tapPercent: -3.125 }).tap, / · 495\.5 V secondary$/);
    assert.match(tapReviewRecommendation({ ...secondary, tapWinding: 'primary', nominalTapVolts: 13800, recommendedTapRatio: 1.025 }).text, /which is a 14145 V primary tap/);
  });

  it('builds a row for each kind of case', () => {
    const [current, recommended, violated, diverged] = feasibleCases.map(c => tapReviewCaseRow(eligible, c));
    assert.deepEqual([current.result, current.action, current.delta, current.resultClass], ['Current case', 'No change', 'Current', 'tap-review-pass']);
    assert.deepEqual([recommended.result, recommended.action, recommended.recommended, recommended.applied], ['Permitted · feasible', 'apply', true, false]);
    assert.equal(recommended.controlledBus, '0.985 pu · -1.5%');
    assert.deepEqual([violated.result, violated.action, violated.resultClass, violated.controlledBus], ['Rejected · 2 limit violations', 'Review only', 'tap-review-fail', '0 pu']);
    assert.deepEqual([diverged.result, diverged.systemRange], ['Rejected · no convergence', '—–—']);
    assert.equal(tapReviewCaseRow({ ...eligible, appliedTapRatio: 1.025 }, feasibleCases[1]).applied, true);
    assert.equal(tapReviewCaseRow(eligible, { ...feasibleCases[2], violations: 1 }).result, 'Rejected · 1 limit violation');
  });
});

describe('Transformer Tap Review panel', () => {
  function draw(review, reviewCurrent = true) {
    const container = new FakeElement('section');
    renderTransformerTapReviewPanel({ doc, container, review, reviewCurrent });
    return container;
  }
  const review = { transformers: [eligible, { transformerId: 'T2', label: '', eligible: false, reasonText: 'No LTC.' }], balanced: true, voltageLimits: { minPu: 0.95, maxPu: 1.05 } };

  it('hides itself without a review', () => {
    const container = draw(null);
    assert.equal(container.classList.contains('hidden'), true);
    assert.equal(container.children.length, 0);
  });

  it('shows the heading, summary and an empty message', () => {
    const container = draw({ transformers: [], voltageLimits: {} });
    assert.equal(container.classList.contains('hidden'), false);
    assert.equal(container.findAll(el => el.tagName === 'H3')[0].textContent, TAP_REVIEW_PANEL.title);
    assert.equal(container.findAll(el => el.className === 'tap-review-empty')[0].textContent, TAP_REVIEW_PANEL.empty);
  });

  it('draws a card per transformer with a case table and one approve button', () => {
    const container = draw(review);
    const cards = container.findAll(el => el.tagName === 'ARTICLE');
    assert.deepEqual(cards.map(c => c.dataset.transformerId), ['T1', 'T2']);
    assert.equal(cards[1].className, 'tap-review-card tap-review-card-warning');
    assert.equal(cards[1].findAll(el => el.tagName === 'H4')[0].textContent, 'T2', 'falls back to the id');
    assert.equal(cards[0].findAll(el => el.tagName === 'TR').length, 1 + feasibleCases.length);
    const buttons = container.findAll(el => el.tagName === 'BUTTON');
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].textContent, 'Approve & Apply');
    assert.equal(buttons[0].disabled, false);
    assert.deepEqual({ ...buttons[0].dataset }, { testid: 'tap-approve-apply', tapApply: '1', transformerId: 'T1', tapRatio: '1.025' });
    const rows = container.findAll(el => el.tagName === 'TR');
    assert.equal(rows[1].classList.contains('is-current'), true);
    assert.equal(rows[2].classList.contains('is-recommended'), true);
  });

  it('warns and disables approval when the review is stale, and marks an applied tap', () => {
    const stale = draw(review, false);
    assert.equal(stale.findAll(el => el.tagName === 'BUTTON')[0].disabled, true);
    assert.ok(stale.findAll(el => el.className === 'tap-review-warning' && /Rerun Transformer Tap Review/.test(el.textContent)).length);
    const applied = draw({ ...review, transformers: [{ ...eligible, appliedTapRatio: 1.025 }] });
    const button = applied.findAll(el => el.tagName === 'BUTTON')[0];
    assert.equal(button.textContent, 'Applied');
    assert.equal(button.disabled, true);
  });
});
