import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  RIGHT_RAIL_ISSUE_LIMIT,
  componentTooltip,
  groupIssueMessagesByComponent,
  issueBadge,
  issueCountLabel,
  issuesForComponent,
  quickFixLabel,
  remainingIssuesMessage,
  tooltipWithIssues,
  validationToastMessage
} from '../src/one-line/validationIssueModel.mjs';
import {
  applyValidationIssueMarkers,
  renderRightRailValidation,
  renderValidationFixList,
  resetValidationIssueMarkers
} from '../src/one-line/validationIssueView.mjs';

// A minimal element tree: enough DOM for the view's createElement,
// attributes, classes, listeners and `g.component[data-id="…"]` lookups.
class FakeElement {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.tagName = tag;
    this.children = [];
    this.parent = null;
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.textContent = '';
    this.type = '';
    this.className = '';
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name)
    };
  }

  setAttribute(name, value) {
    if (name === 'class') this.className = String(value);
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }

  appendChild(child) {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  append(...children) {
    children.forEach(child => this.appendChild(child));
  }

  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = null;
  }

  set innerHTML(value) {
    assert.equal(value, '');
    this.children = [];
  }

  addEventListener(type, handler) {
    this.listeners[type] = handler;
  }

  click() {
    this.listeners.click?.({ stopPropagation: () => {} });
  }

  descendants() {
    return this.children.flatMap(child => [child, ...child.descendants()]);
  }

  matches(selector) {
    if (selector === 'g.component') return this.tagName === 'g' && this.className.split(' ').includes('component');
    if (selector === '.issue-badge') return this.className === 'issue-badge';
    const byId = /^g\.component\[data-id="(.*)"\]$/.exec(selector);
    if (byId) return this.matches('g.component') && this.dataset.id === byId[1];
    throw new Error(`unsupported selector ${selector}`);
  }

  querySelectorAll(selector) {
    return this.descendants().filter(el => el.matches(selector));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createFakeDocument() {
  const doc = {
    createElement: tag => new FakeElement(doc, tag),
    createElementNS: (_ns, tag) => new FakeElement(doc, tag)
  };
  return doc;
}

function createDiagram(ids) {
  const doc = createFakeDocument();
  const svg = doc.createElement('svg');
  ids.forEach(id => {
    const g = doc.createElement('g');
    g.setAttribute('class', 'component');
    g.dataset.id = id;
    svg.appendChild(g);
  });
  return svg;
}

const markerDeps = {
  resolveComponentVoltageVolts: comp => comp.volts ?? null,
  formatVoltage: volts => `${volts} V`,
  componentBounds: comp => ({ top: comp.y ?? 0, right: (comp.x ?? 0) + 80 })
};

describe('One-Line validation issue model', () => {
  it('finds a component\'s issues by id string, object, { id } and *Id fields', () => {
    const bus = { id: 'B1' };
    const issues = [
      { component: 'B1', message: 'by id string' },
      { component: bus, message: 'by object' },
      { target: { id: 'B1' }, message: 'by target id' },
      { sourceId: 'B1', message: 'by sourceId' },
      { component: 'B2', message: 'other' },
      { component: null, message: 'diagram-wide' },
      null
    ];
    assert.deepEqual(issuesForComponent(issues, bus).map(issue => issue.message), [
      'by id string', 'by object', 'by target id', 'by sourceId'
    ]);
    assert.deepEqual(issuesForComponent(issues, null), []);
  });

  it('does not match issues to a component that has no id', () => {
    const issues = [{ component: 'B1', message: 'a' }, { componentId: undefined, message: 'b' }, { component: {}, message: 'c' }];
    assert.deepEqual(issuesForComponent(issues, {}), []);
  });

  it('groups messages by component in first-seen order', () => {
    const grouped = groupIssueMessagesByComponent([
      { component: 'T1', message: 'Overloaded' },
      { component: 'B1', message: 'Unconnected bus' },
      { component: 'T1', message: 'Voltage mismatch' }
    ]);
    assert.deepEqual([...grouped.entries()], [
      ['T1', ['Overloaded', 'Voltage mismatch']],
      ['B1', ['Unconnected bus']]
    ]);
  });

  it('builds the plain tooltip from label, resolved voltage and rating', () => {
    assert.equal(componentTooltip({ label: 'MCC-1', volts: 480, rating: '600A' }, markerDeps), 'Label: MCC-1\nVoltage: 480 V\nRating: 600A');
    assert.equal(componentTooltip({ voltage: '13.8kV' }, markerDeps), 'Voltage: 13.8kV');
    assert.equal(componentTooltip({}, markerDeps), '');
    assert.equal(tooltipWithIssues('Label: A', ['x', 'y']), 'Label: A\nx\ny');
    assert.equal(tooltipWithIssues('', ['x']), 'x');
  });

  it('places the badge in the top-right corner and caps the count at 9', () => {
    assert.deepEqual(issueBadge(['one'], { top: 10, right: 100 }), {
      x: 93, y: 17, radius: 6, textY: 19.5, text: '!', title: 'one', count: 1
    });
    assert.equal(issueBadge(['a', 'b'], { top: 0, right: 0 }).text, '2');
    assert.equal(issueBadge(Array.from({ length: 12 }, (_, i) => `m${i}`), { top: 0, right: 0 }).text, '9');
  });

  it('labels quick fixes, counts and toasts', () => {
    assert.equal(quickFixLabel({ code: 'voltage-mismatch' }), 'Assign upstream voltage');
    assert.equal(quickFixLabel({ code: 'provisional-cable' }), 'Create cable row');
    assert.equal(quickFixLabel({ code: 'missing-schedule-link' }), 'Link schedule row');
    assert.equal(quickFixLabel({ code: 'unconnected' }), 'Mark assumption');
    assert.equal(quickFixLabel({ code: 'duplicate-id' }), '');
    assert.equal(quickFixLabel({ code: 'toString' }), '');
    assert.equal(quickFixLabel(null), '');
    assert.equal(issueCountLabel(0), 'No validation issues');
    assert.equal(issueCountLabel(1), '1 issue');
    assert.equal(issueCountLabel(3), '3 issues');
    assert.equal(validationToastMessage(0), 'Diagram valid');
    assert.equal(validationToastMessage(1), 'Validation found 1 issue');
    assert.equal(validationToastMessage(2), 'Validation found 2 issues');
    assert.equal(remainingIssuesMessage(15), '3 more issue(s). Use Validate for the full Fix-it list.');
  });
});

describe('One-Line validation issue view', () => {
  const components = [
    { id: 'B1', label: 'Bus 1', volts: 480, x: 100, y: 20 },
    { id: 'T1', label: 'XFMR', x: 0, y: 0 }
  ];

  it('flags components with badges and tooltips, and clears them on reset', () => {
    const svg = createDiagram(['B1', 'T1']);
    applyValidationIssueMarkers(svg, components, [
      { component: 'B1', message: 'Unconnected bus' },
      { component: 'B1', message: 'Missing schedule link' },
      { component: 'GONE', message: 'not drawn' }
    ], markerDeps);

    const bus = svg.querySelector('g.component[data-id="B1"]');
    const xfmr = svg.querySelector('g.component[data-id="T1"]');
    assert.ok(bus.classList.contains('invalid'));
    assert.ok(!xfmr.classList.contains('invalid'));
    assert.equal(bus.getAttribute('data-tooltip'), 'Label: Bus 1\nVoltage: 480 V\nUnconnected bus\nMissing schedule link');
    assert.equal(xfmr.getAttribute('data-tooltip'), 'Label: XFMR');
    const badge = bus.querySelector('.issue-badge');
    assert.equal(badge.dataset.issueCount, '2');
    const [title, circle, text] = badge.children;
    assert.equal(title.textContent, 'Unconnected bus\nMissing schedule link');
    assert.equal(circle.getAttribute('cx'), '173');
    assert.equal(circle.getAttribute('cy'), '27');
    assert.equal(text.textContent, '2');

    resetValidationIssueMarkers(svg, components, markerDeps);
    assert.ok(!bus.classList.contains('invalid'));
    assert.equal(bus.querySelectorAll('.issue-badge').length, 0);
    assert.equal(bus.getAttribute('data-tooltip'), 'Label: Bus 1\nVoltage: 480 V');
  });

  it('re-applying markers does not stack badges', () => {
    const svg = createDiagram(['B1']);
    const issues = [{ component: 'B1', message: 'Unconnected bus' }];
    applyValidationIssueMarkers(svg, components, issues, markerDeps);
    applyValidationIssueMarkers(svg, components, issues, markerDeps);
    const bus = svg.querySelector('g.component[data-id="B1"]');
    assert.equal(bus.querySelectorAll('.issue-badge').length, 1);
    assert.equal(bus.getAttribute('data-tooltip'), 'Label: Bus 1\nVoltage: 480 V\nUnconnected bus');
  });

  it('fills the Fix-it list with Show buttons', () => {
    const list = createFakeDocument().createElement('ul');
    const shown = [];
    renderValidationFixList(list, [{ component: 'B1', message: 'Unconnected bus' }], { onShow: id => shown.push(id) });
    assert.equal(list.children.length, 1);
    const [message, show] = list.children[0].children;
    assert.equal(message.textContent, 'Unconnected bus');
    assert.equal(show.getAttribute('aria-label'), 'Show B1 on the one-line');
    show.click();
    assert.deepEqual(shown, ['B1']);
    renderValidationFixList(list, [], { onShow: () => {} });
    assert.equal(list.children.length, 0);
  });

  it('renders the right rail with quick fixes and a limit', () => {
    const root = createFakeDocument().createElement('div');
    const calls = [];
    const handlers = {
      onValidate: () => calls.push('validate'),
      onShow: id => calls.push(`show:${id}`),
      onQuickFix: issue => calls.push(`fix:${issue.code}`)
    };
    const issues = Array.from({ length: RIGHT_RAIL_ISSUE_LIMIT + 2 }, (_, i) => ({
      component: `C${i}`,
      code: i === 0 ? 'unconnected' : 'duplicate-id',
      message: `Issue ${i}`
    }));
    renderRightRailValidation(root, issues, handlers);
    const [header, list, more] = root.children;
    assert.equal(header.children[0].textContent, `${issues.length} issues`);
    assert.equal(list.children.length, RIGHT_RAIL_ISSUE_LIMIT);
    assert.equal(more.textContent, '2 more issue(s). Use Validate for the full Fix-it list.');
    const [first] = list.children;
    assert.equal(first.children.length, 2);
    assert.equal(first.children[1].textContent, 'Mark assumption');
    assert.equal(list.children[1].children.length, 1);
    header.children[1].click();
    first.children[0].click();
    first.children[1].click();
    assert.deepEqual(calls, ['validate', 'show:C0', 'fix:unconnected']);

    renderRightRailValidation(root, [], handlers);
    assert.equal(root.children.length, 2);
    assert.equal(root.children[0].children[0].textContent, 'No validation issues');
    assert.equal(root.children[1].className, 'right-rail-empty');
    renderRightRailValidation(null, issues, handlers);
  });
});
