import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  RECONCILE_CONFLICT_LIMIT,
  collectionLabel,
  reconcileAffectedRows,
  reconcileAppliedMessage,
  reconcileConflictSummary,
  reconcileCountRows,
  reconcileHasChanges,
  reconcileIntro,
  reconcileSummaryCards
} from '../src/one-line/scheduleReconcileModel.mjs';
import { RECONCILE_DIALOG, openScheduleReconcileDialog } from '../src/one-line/scheduleReconcileView.mjs';

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.className = '';
    this.textContent = '';
  }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); return node; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  findAll(match) { return this.children.flatMap(c => [...(match(c) ? [c] : []), ...c.findAll(match)]); }
}
const doc = { createElement: tag => new FakeElement(tag) };

const preview = {
  totals: { creates: 1, updates: 2, conflictRecords: 1, conflicts: 2, unchanged: 5 },
  equipment: {
    counts: { creates: 1, updates: 0, conflicts: 0, unchanged: 3 },
    creates: [{ identity: 'T-1', record: { tag: 'T-1', kva: 500, blank: '  ', none: null, missing: undefined } }]
  },
  panels: { counts: { updates: 2, unchanged: 2 }, updates: [{ identity: 'P-1', fields: ['voltage', 'phases'] }, { identity: 'P-2' }] },
  loads: {
    counts: { conflicts: 1 },
    conflicts: [{ identity: 'L-1', fields: [{ field: 'kw', currentValue: 5, incomingValue: 7 }, { field: 'pf', currentValue: 0.8, incomingValue: 0.9 }] }]
  }
};

describe('Schedule reconcile model', () => {
  it('labels schedules and detects changes', () => {
    assert.deepEqual(['equipment', 'panels', 'loads', 'cables', 'other'].map(collectionLabel), ['Equipment', 'Panels', 'Loads', 'Cables', 'other']);
    assert.equal(reconcileHasChanges(preview), true);
    assert.equal(reconcileHasChanges({ totals: { creates: 0, updates: 0 } }), false);
  });

  it('words the intro and the applied message', () => {
    assert.match(reconcileIntro(preview), /^Legacy or unlinked records/);
    assert.equal(reconcileIntro({ totals: { creates: 0, updates: 0, conflictRecords: 3 } }), 'Shared project data is current. 3 identity or legacy-data difference(s) still need review.');
    assert.equal(reconcileAppliedMessage(preview), 'Schedules updated: 1 new record(s), 2 safe update(s), 1 record(s) still need a decision');
  });

  it('builds the summary cards and count rows, defaulting missing counts to zero', () => {
    assert.deepEqual(reconcileSummaryCards(preview), [['Safe updates', 2], ['New records', 1], ['Needs decision', 1], ['Unchanged', 5]]);
    assert.deepEqual(reconcileSummaryCards({ totals: {} }).map(card => card[1]), [0, 0, 0, 0]);
    assert.deepEqual(reconcileCountRows(preview), [
      ['Equipment', '1', '0', '0', '3'],
      ['Panels', '0', '2', '0', '2'],
      ['Loads', '0', '0', '1', '0'],
      ['Cables', '0', '0', '0', '0']
    ]);
  });

  it('lists created, updated and conflicting records with their fields', () => {
    assert.deepEqual(reconcileAffectedRows(preview), [
      ['Equipment', 'Create', 'T-1', 'tag, kva'],
      ['Panels', 'Update', 'P-1', 'voltage, phases'],
      ['Panels', 'Update', 'P-2', 'No field changes'],
      ['Loads', 'Conflict', 'L-1', 'kw: schedule "5" preserved over one-line "7", pf: schedule "0.8" preserved over one-line "0.9"']
    ]);
    assert.equal(reconcileAffectedRows({ totals: {}, cables: { creates: [{}] } })[0][2], '(new record)');
    assert.deepEqual(reconcileAffectedRows({ totals: {} }), []);
  });

  it('summarises conflicts and caps the list', () => {
    const summary = reconcileConflictSummary(preview);
    assert.equal(summary.heading, '1 record(s) need a decision (2 field(s))');
    assert.equal(summary.lines[0], 'Loads L-1: kw is "5" in the schedule and "7" in the one-line.');
    assert.equal(reconcileConflictSummary({ totals: {} }), null);
    const many = { totals: { conflictRecords: 1, conflicts: 10 }, cables: { conflicts: [{ fields: Array.from({ length: 10 }, (_, i) => ({ field: `f${i}`, currentValue: 1, incomingValue: 2 })) }] } };
    const capped = reconcileConflictSummary(many);
    assert.equal(capped.lines.length, RECONCILE_CONFLICT_LIMIT + 1);
    assert.equal(capped.lines.at(-1), '2 additional conflict(s) are hidden from this preview.');
    assert.match(capped.lines[0], /^Cables \(new record\): f0 is/);
  });
});

describe('Schedule reconcile dialog', () => {
  function open(p) {
    const state = { applied: null, toasts: [] };
    let options = null;
    openScheduleReconcileDialog({
      doc,
      openModal: opts => { options = opts; return Promise.resolve(); },
      preview: p,
      applyPreview: pending => { state.applied = pending; },
      showToast: message => state.toasts.push(message)
    });
    const body = new FakeElement('div');
    options.render(body);
    return { state, options, body };
  }

  it('offers to apply safe changes, and applies and reports them on confirm', () => {
    const { state, options } = open(preview);
    assert.equal(options.title, RECONCILE_DIALOG.title);
    assert.equal(options.primaryText, RECONCILE_DIALOG.applyText);
    assert.equal(options.secondaryText, RECONCILE_DIALOG.cancelText);
    assert.equal(options.onSubmit(), true);
    assert.equal(state.applied, preview);
    assert.deepEqual(state.toasts, [reconcileAppliedMessage(preview)]);
  });

  it('only closes when there is nothing to apply', () => {
    const quiet = { totals: { creates: 0, updates: 0, conflictRecords: 0, conflicts: 0, unchanged: 1 } };
    const { state, options } = open(quiet);
    assert.equal(options.primaryText, RECONCILE_DIALOG.closeText);
    assert.equal(options.secondaryText, null);
    assert.equal(options.onSubmit(), true);
    assert.equal(state.applied, null);
    assert.deepEqual(state.toasts, []);
  });

  it('renders the intro, cards, count table, affected records and conflicts as text', () => {
    const { body } = open(preview);
    assert.equal(body.children[0].tagName, 'P');
    assert.equal(body.findAll(el => el.className === 'reconcile-summary-grid')[0].children.length, 4);
    const tables = body.findAll(el => el.tagName === 'TABLE');
    assert.deepEqual(tables.map(t => t.attributes['aria-label']), ['Schedule reconcile preview', 'Affected schedule records']);
    assert.equal(tables[0].findAll(el => el.tagName === 'TR').length, 1 + 4);
    assert.equal(tables[1].findAll(el => el.tagName === 'TR').length, 1 + 4);
    const summaries = body.findAll(el => el.tagName === 'SUMMARY').map(s => s.textContent);
    assert.deepEqual(summaries, ['4 affected record(s)', '1 record(s) need a decision (2 field(s))']);
  });

  it('omits the affected and conflict sections when there are none', () => {
    const { body } = open({ totals: { creates: 0, updates: 0 } });
    assert.equal(body.findAll(el => el.tagName === 'DETAILS').length, 0);
    assert.equal(body.findAll(el => el.tagName === 'TABLE').length, 1);
  });
});
