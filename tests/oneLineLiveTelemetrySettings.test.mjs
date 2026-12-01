import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatLiveAlarmRule, normalizeLiveTagConfig } from '../analysis/liveTagAdapter.mjs';
import {
  FRESHNESS_REDRAW_MAX_MS,
  FRESHNESS_REDRAW_MIN_MS,
  liveTelemetryFormValues,
  nextFreshnessRedrawDelay,
  parseLiveTagMappings,
  readLiveTelemetryForm
} from '../src/one-line/liveTelemetrySettingsModel.mjs';
import { LIVE_TELEMETRY_DIALOG, openLiveTelemetryDialog } from '../src/one-line/liveTelemetrySettingsView.mjs';
import { CAPACITOR_BANK_PROPERTY_FIELDS, coerceTuningValue, createTuningField } from '../src/one-line/capacitorBankFields.mjs';

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.checked = false;
  }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); return node; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  click() { (this.listeners.click || []).forEach(fn => fn()); }
  findAll(match) {
    return this.children.filter(child => typeof child === 'object')
      .flatMap(child => [...(match(child) ? [child] : []), ...child.findAll(match)]);
  }
}

function openDialog(overrides = {}) {
  const calls = { stop: 0, start: [], trend: 0, alarms: 0, closed: 0 };
  let options = null;
  const body = new FakeElement('div');
  const modal = openLiveTelemetryDialog({
    doc: { createElement: tag => new FakeElement(tag) },
    openModal: opts => { options = opts; opts.initialFocus = opts.render(body); return opts; },
    running: false,
    config: normalizeLiveTagConfig({ endpoint: 'https://gw.test/tags', mappings: [{ componentId: 'BUS-1', tag: 'a=b' }], alarms: ['BUS-1.kv=12.5..14.5'], reconnectMaxSeconds: 120 }),
    formatAlarmRule: formatLiveAlarmRule,
    alarmCount: 2,
    readOnly: false,
    onOpenTrend: () => { calls.trend += 1; },
    onOpenAlarms: () => { calls.alarms += 1; },
    onStop: () => { calls.stop += 1; },
    onStart: input => { calls.start.push(input); return true; },
    ...overrides
  });
  const field = name => body.findAll(el => el.name === name)[0];
  const controller = { close: () => { calls.closed += 1; } };
  return { modal, options, body, field, calls, controller };
}

describe('Live Telemetry settings model', () => {
  it('fills the form from the config', () => {
    const config = normalizeLiveTagConfig({ transport: 'WebSocket', endpoint: 'wss://x', intervalSeconds: 10, mappings: [{ componentId: 'M1', tag: 'm.1' }], alarms: ['M1.amps=..800'], operatorMode: true, reconnect: false });
    assert.deepEqual(liveTelemetryFormValues(config, formatLiveAlarmRule), {
      transport: 'websocket',
      endpoint: 'wss://x',
      interval: '10',
      staleAfter: '30',
      mappings: 'M1=m.1',
      alarms: 'M1.amps=..800',
      reconnect: false,
      operator: true
    });
  });

  it('parses mappings, keeping "=" in tags and mapping a bare ID to itself', () => {
    assert.deepEqual(parseLiveTagMappings(' BUS-1=a=b \r\n\nMTR-2\n'), [
      { componentId: 'BUS-1', tag: 'a=b' },
      { componentId: 'MTR-2', tag: 'MTR-2' }
    ]);
  });

  it('reads the form, keeps hidden reconnect timing and forces operator mode for read-only users', () => {
    const form = { transport: 'http', endpoint: 'https://gw', interval: '15', staleAfter: '60', mappings: 'B=t', alarms: 'B.kw=..5\n', reconnect: true, operator: false };
    const input = readLiveTelemetryForm(form, { current: { reconnectMaxSeconds: 120, endpoint: 'old' }, readOnly: true });
    assert.equal(input.operatorMode, true);
    assert.equal(input.endpoint, 'https://gw');
    const config = normalizeLiveTagConfig(input);
    assert.equal(config.reconnectMaxSeconds, 120);
    assert.equal(config.intervalSeconds, 15);
    assert.deepEqual(config.mappings, [{ componentId: 'B', tag: 't' }]);
    assert.equal(config.alarms.length, 1);
    assert.equal(readLiveTelemetryForm(form).operatorMode, false);
  });

  it('schedules the next redraw when a reading turns stale', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const values = {
      a: { timestamp: '2026-12-01T00:00:00Z' },
      b: { timestamp: '2026-11-30T23:59:50Z' },
      c: { timestamp: 'not a date' },
      d: null
    };
    assert.equal(nextFreshnessRedrawDelay(values, 30, now), 20025, 'b turns stale first');
    assert.equal(nextFreshnessRedrawDelay(values, 5, now), 5025);
    assert.equal(nextFreshnessRedrawDelay({ a: { timestamp: '2026-12-01T00:00:00Z' } }, 0.1, now), FRESHNESS_REDRAW_MIN_MS);
    assert.equal(nextFreshnessRedrawDelay({ a: { timestamp: '2026-12-01T00:00:00Z' } }, 3600, now), FRESHNESS_REDRAW_MAX_MS);
    assert.equal(nextFreshnessRedrawDelay({ b: values.b }, 5, now), null, 'already stale');
    assert.equal(nextFreshnessRedrawDelay({}, 30, now), null);
  });
});

describe('Live Telemetry settings dialog', () => {
  it('renders the saved settings and opens the trend and alarm views', () => {
    const { options, field, body, calls } = openDialog();
    assert.equal(options.title, LIVE_TELEMETRY_DIALOG.title);
    assert.equal(options.primaryText, LIVE_TELEMETRY_DIALOG.startText);
    assert.equal(options.initialFocus, field('endpoint'));
    assert.equal(field('endpoint').value, 'https://gw.test/tags');
    assert.equal(field('mappings').value, 'BUS-1=a=b');
    assert.equal(field('alarms').value, 'BUS-1.kv=12.5..14.5');
    assert.equal(field('reconnect').checked, true);
    const selected = field('transport').children.find(option => option.selected);
    assert.equal(selected.value, 'http');
    const buttons = body.findAll(el => el.tagName === 'BUTTON');
    assert.deepEqual(buttons.map(b => b.textContent), [LIVE_TELEMETRY_DIALOG.trendText, 'View active alarms (2)']);
    buttons[0].click();
    buttons[1].click();
    assert.deepEqual([calls.trend, calls.alarms], [1, 1]);
  });

  it('starts live mode with the edited form', () => {
    const { options, field, calls, controller } = openDialog();
    field('transport').value = 'websocket';
    field('interval').value = '20';
    field('operator').checked = true;
    assert.equal(options.onSubmit(controller), true);
    const config = normalizeLiveTagConfig(calls.start[0]);
    assert.equal(config.transport, 'websocket');
    assert.equal(config.intervalSeconds, 20);
    assert.equal(config.operatorMode, true);
    assert.equal(config.reconnectMaxSeconds, 120, 'reconnect timing survives a save');
  });

  it('stops live mode when running', () => {
    const { options, calls, controller } = openDialog({ running: true });
    assert.equal(options.primaryText, LIVE_TELEMETRY_DIALOG.stopText);
    assert.equal(options.onSubmit(controller), false);
    assert.deepEqual([calls.stop, calls.closed, calls.start.length], [1, 1, 0]);
  });
});

describe('Capacitor bank tuning fields', () => {
  it('coerces values by field type', () => {
    assert.equal(coerceTuningValue('number', '12.5kV'), 12.5);
    assert.equal(coerceTuningValue('number', 'x'), '');
    assert.equal(coerceTuningValue('number', null), '');
    assert.equal(coerceTuningValue('checkbox', 'on'), true);
    assert.equal(coerceTuningValue('checkbox', 'false'), false);
    assert.equal(coerceTuningValue('text', undefined), '');
  });

  it('reads props first and writes both props and the component', () => {
    const field = createTuningField('steps', 'Steps', 'number', '');
    assert.equal(field.getValue(null), '');
    assert.equal(field.getValue({ steps: 3 }), 3);
    assert.equal(field.getValue({ steps: 3, props: { steps: 4 } }), 4);
    const comp = {};
    field.setValue(comp, '6');
    assert.deepEqual(comp, { props: { steps: 6 }, steps: 6 });
  });

  it('lists the capacitor and reactor fields', () => {
    const names = CAPACITOR_BANK_PROPERTY_FIELDS.map(f => f.name);
    assert.equal(names.length, 14);
    assert.ok(names.includes('tuning_hz'));
    assert.equal(CAPACITOR_BANK_PROPERTY_FIELDS.find(f => f.name === 'detuned').type, 'checkbox');
  });
});
