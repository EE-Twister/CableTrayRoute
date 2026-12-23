import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  OPERATING_STATE_OPTIONS,
  componentHandoffLinks,
  componentInspectorTitle,
  componentPropertyRows,
  computeOneLineReadiness,
  connectionFormValues,
  connectionHandoffLinks,
  countConnections,
  inspectedComponent,
  isOperatingOptionActive,
  normalizeRightRailTab,
  operatingStateSummary,
  overviewCopy,
  readConnectionForm,
  readinessCheckText,
  readinessHeadline
} from '../src/one-line/rightRailPropertiesModel.mjs';
import { createRightRailPropertiesView } from '../src/one-line/rightRailPropertiesView.mjs';


function readinessDeps(overrides = {}) {
  return {
    isSourceComponent: comp => comp.type === 'utility',
    scheduleKeyForComponent: comp => comp.scheduleKey || null,
    hasResolvedScheduleLink: comp => Boolean(comp.linked),
    validationIssueCount: 0,
    ...overrides
  };
}

describe('One-Line right rail properties model', () => {
  it('keeps the right-rail tab to the known tabs', () => {
    assert.equal(normalizeRightRailTab('validation'), 'validation');
    assert.equal(normalizeRightRailTab('history'), 'history');
    assert.equal(normalizeRightRailTab('bogus'), 'properties');
    assert.equal(normalizeRightRailTab(undefined), 'properties');
  });

  it('scores a complete diagram as ready', () => {
    const components = [
      { id: 'U1', type: 'utility', connections: [{ target: 'B1', cable: { tag: 'C-1' } }] },
      { id: 'B1', type: 'bus', scheduleKey: 'equipment', linked: true },
      { id: 'N1', type: 'annotation' }
    ];
    const readiness = computeOneLineReadiness(components, readinessDeps());
    assert.equal(readiness.score, 100);
    assert.ok(readiness.checks.every(check => check.ok));
    assert.equal(countConnections(components), 1);
  });

  it('counts unconnected devices, missing links, provisional cables and issues', () => {
    const components = [
      { id: 'U1', type: 'utility', connections: [{ target: 'B1', cable: { tag: 'C-1', provisional: true } }, { target: 'B1' }] },
      { id: 'B1', type: 'bus', scheduleKey: 'equipment', linked: false },
      { id: 'M1', type: 'motor' },
      { id: 'L1', type: 'sheet_link' },
      { id: 'D1', type: 'dimension' }
    ];
    const readiness = computeOneLineReadiness(components, readinessDeps({ validationIssueCount: 2 }));
    const byLabel = Object.fromEntries(readiness.checks.map(check => [check.label, check]));
    assert.deepEqual(readiness.unconnected.map(comp => comp.id), ['M1']);
    assert.deepEqual(readiness.missingLinks.map(comp => comp.id), ['B1']);
    assert.equal(readiness.provisionalConnections.length, 2);
    assert.equal(byLabel['All devices connected'].count, 1);
    assert.equal(byLabel['Schedule links complete'].count, 1);
    assert.equal(byLabel['Cable details reviewed'].count, 2);
    assert.equal(byLabel['Diagram validation clear'].count, 2);
    assert.equal(readiness.score, 43);
    assert.equal(readinessCheckText(byLabel['Cable details reviewed']), 'Cable details reviewed (2)');
    assert.equal(readinessCheckText(byLabel['Source present']), 'Source present');
  });

  it('scores an empty diagram and picks the headline copy', () => {
    assert.equal(computeOneLineReadiness([], readinessDeps()).score, 57);
    const done = { label: 'Source present', ok: true };
    assert.deepEqual(readinessHeadline([done], null), { title: 'Ready', summary: 'Ready: one-line handoff is complete.' });
    // "Missing inputs 57%" read as 57% missing, and the text below it said the drawn diagram was empty.
    assert.deepEqual(readinessHeadline([done, { label: 'Schedule links complete', ok: false, count: 7 }], { messages: { ready: 'Ready: contract copy' } }), {
      title: '1 of 2 checks done',
      summary: 'Still open: schedule links complete.'
    });
    assert.equal(readinessHeadline([done], { messages: { ready: 'Ready: contract copy' } }).summary, 'Ready: contract copy');
  });

  it('builds handoff links with encoded tags', () => {
    const links = componentHandoffLinks({ id: 'cb 1' }, 'MCC #1', true);
    assert.deepEqual(links.map(link => link.label), ['Equipment', 'Loads', 'Cables', 'Raceways', 'Routing', 'TCC Curve']);
    assert.equal(links[0].href, 'equipmentlist.html?tag=MCC%20%231');
    assert.equal(links[5].href, 'tcc.html?component=cb%201');
    assert.equal(componentHandoffLinks({ id: 'B1' }, 'B1', false).length, 5);
    assert.deepEqual(connectionHandoffLinks('C-1/A').map(link => link.href), [
      'cableschedule.html?tag=C-1%2FA',
      'racewayschedule.html?tag=C-1%2FA',
      'optimalRoute.html?tag=C-1%2FA'
    ]);
  });

  it('fills and reads the connection form', () => {
    assert.deepEqual(connectionFormValues({ tag: 'C-1', phases: 'ABC', conn: { cable: { cable_type: 'MC', conductors: 3 } } }), {
      tag: 'C-1', cable_type: 'MC', phases: 'ABC', conductors: 3
    });
    assert.equal(connectionFormValues({ tag: '', phases: '', conn: { conductors: 4, cable: { conductors: 3 } } }).conductors, 4);
    assert.deepEqual(readConnectionForm(name => ({ tag: 'C-2', phases: 'AB' })[name] ?? null), {
      tag: 'C-2', cable_type: '', phases: 'AB', conductors: ''
    });
  });

  it('chooses the inspected component and its summary rows', () => {
    const a = { id: 'A', label: 'Main', type: 'bus', props: { volts: 480 }, connections: [{ target: 'B' }] };
    const b = { id: 'B', subtype: 'MCC', type: 'panel', rating: 600 };
    const components = [a, b];
    assert.equal(inspectedComponent(a, [], components), a);
    assert.equal(inspectedComponent({ id: 'gone' }, [b], components), b);
    assert.equal(inspectedComponent(null, [a, b], components), null);
    assert.equal(inspectedComponent(null, [{ id: 'gone' }], components), null);
    assert.equal(componentInspectorTitle(a), 'Main');
    assert.equal(componentInspectorTitle(b), 'MCC');
    assert.deepEqual(componentPropertyRows(a, components), [
      ['Type', 'bus'], ['Subtype', 'Not set'], ['Voltage', '480'], ['Rating', 'Not set'], ['Connections', '1 out / 0 in']
    ]);
    assert.deepEqual(componentPropertyRows(b, components).at(-1), ['Connections', '0 out / 1 in']);
  });

  it('describes the empty diagram and the operating state', () => {
    assert.equal(overviewCopy(0, 0).heading, 'Start Drawing');
    assert.equal(overviewCopy(3, 2).copy.startsWith('3 component(s) and 2 connection(s) are shown.'), true);
    assert.deepEqual(OPERATING_STATE_OPTIONS.map(option => option.value), ['closed', 'open', 'normal']);
    assert.equal(operatingStateSummary('Normal', 'open', { state: 'open' }), 'Normal: Open override');
    assert.equal(operatingStateSummary('Emergency', 'closed', null), 'Emergency: Closed from base state');
    assert.equal(isOperatingOptionActive('normal', null), true);
    assert.equal(isOperatingOptionActive('open', { state: 'open' }), true);
    assert.equal(isOperatingOptionActive('closed', { state: 'open' }), false);
    assert.equal(isOperatingOptionActive('normal', { state: 'open' }), false);
  });
});

// A minimal element tree with enough DOM for the view.
class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.listeners = {};
    this.attributes = {};
    this.textContent = '';
    this.className = '';
    const classes = new Set();
    this.classList = { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: name => classes.has(name) };
  }

  set innerHTML(value) { assert.equal(value, ''); this.children = []; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  appendChild(child) { this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  descendants() { return this.children.flatMap(child => [child, ...(child.descendants ? child.descendants() : [])]); }
  text() { return this.descendants().map(el => el.textContent).filter(Boolean).join('|'); }
  button(label) { return this.descendants().find(el => el.tagName === 'button' && el.textContent === label); }
}

const documentRef = { createElement: tag => new FakeElement(tag) };

function createView({ state, connectionContext = null, readiness = { score: 100, checks: [{ label: 'Source present', ok: true }] }, calls = [] } = {}) {
  const record = name => (...args) => calls.push([name, ...args]);
  return createRightRailPropertiesView({
    documentRef,
    getState: () => state,
    getReadiness: () => readiness,
    readinessCopy: null,
    getConnectionContext: () => connectionContext,
    buildConnectionProtection: () => null,
    describeConnection: ({ conn }) => ({ tag: conn.cable?.tag || '', phases: 'ABC' }),
    componentTag: comp => comp?.tag || '',
    isProtectionComponent: comp => comp.type === 'breaker',
    getOperatingState: () => ({ status: 'closed', override: null, stateLabel: 'Normal' }),
    isPropertiesLocked: comp => Boolean(comp.locked),
    actions: {
      validateFromReadiness: record('validateFromReadiness'),
      validate: record('validate'),
      openAutoBuild: record('openAutoBuild'),
      loadSample: record('loadSample'),
      startConnect: record('startConnect'),
      fitDiagram: record('fitDiagram'),
      chooseConnectionCable: record('chooseConnectionCable'),
      saveConnectionCable: record('saveConnectionCable'),
      editProperties: record('editProperties'),
      selectConnected: record('selectConnected'),
      approveAssumption: record('approveAssumption'),
      setOperatingState: record('setOperatingState')
    }
  });
}

describe('One-Line right rail properties view', () => {
  it('shows the readiness card and the start-drawing actions on an empty diagram', () => {
    const calls = [];
    const root = new FakeElement('div');
    createView({ state: { components: [], selected: null, selection: [], connectionCount: 0 }, calls })(root);
    assert.equal(root.children.length, 2);
    assert.match(root.children[0].text(), /Ready\|100%\|Ready: one-line handoff is complete\.\|Source present/);
    assert.match(root.children[1].text(), /Start Drawing/);
    root.button('Load Sample').listeners.click();
    root.button('Connect').listeners.click();
    root.children[0].button('Validate').listeners.click();
    assert.deepEqual(calls.map(call => call[0]), ['loadSample', 'startConnect', 'validateFromReadiness']);
  });

  it('shows the selected component with operating state and handoff links', () => {
    const calls = [];
    const breaker = { id: 'CB1', tag: 'CB-1', type: 'breaker', locked: true, connections: [] };
    const root = new FakeElement('div');
    createView({ state: { components: [breaker], selected: breaker, selection: [], connectionCount: 0 }, calls })(root);
    const text = root.text();
    assert.match(text, /CB1\|.*Type\|breaker/);
    assert.match(text, /Operating State\|Normal: Closed from base state/);
    assert.match(text, /TCC Curve/);
    const approve = root.button('Approve Assumption');
    assert.equal(approve.disabled, true);
    assert.equal(approve.title, 'Unlock component properties to approve assumptions');
    const useBase = root.button('Use Base');
    assert.equal(useBase.getAttribute('aria-pressed'), 'true');
    useBase.listeners.click();
    root.button('Edit Properties').listeners.click();
    assert.deepEqual(calls, [['setOperatingState', breaker, 'normal'], ['editProperties', breaker]]);
  });

  it('shows the connection inspector and saves the submitted cable fields', () => {
    const calls = [];
    const source = { id: 'U1', tag: 'UTIL' };
    const target = { id: 'B1', tag: 'BUS-1' };
    const conn = { target: 'B1', cable: { tag: 'C-1', cable_type: 'MC' } };
    const context = { source, target, conn };
    const root = new FakeElement('div');
    createView({ state: { components: [source, target], selected: null, selection: [], connectionCount: 1 }, connectionContext: context, calls })(root);
    const inspector = root.children[1];
    assert.match(inspector.text(), /Connection\|UTIL -> BUS-1/);
    const form = inspector.descendants().find(el => el.tagName === 'form');
    const inputs = form.descendants().filter(el => el.tagName === 'input');
    assert.deepEqual(inputs.map(input => [input.name, input.value]), [['tag', 'C-1'], ['cable_type', 'MC'], ['phases', 'ABC'], ['conductors', '']]);

    const RealFormData = globalThis.FormData;
    globalThis.FormData = class {
      constructor(el) { this.el = el; }
      get(name) { return this.el.descendants().find(input => input.name === name)?.value ?? null; }
    };
    try {
      inputs[0].value = 'C-9';
      let prevented = false;
      form.listeners.submit({ preventDefault: () => { prevented = true; } });
      assert.equal(prevented, true);
    } finally {
      globalThis.FormData = RealFormData;
    }
    inspector.button('Open Cable Modal').listeners.click();
    assert.deepEqual(calls, [
      ['saveConnectionCable', context, { tag: 'C-9', cable_type: 'MC', phases: 'ABC', conductors: '' }],
      ['chooseConnectionCable', context]
    ]);
  });

  it('ignores a missing root', () => {
    createView({ state: { components: [], selected: null, selection: [], connectionCount: 0 } })(null);
  });
});
