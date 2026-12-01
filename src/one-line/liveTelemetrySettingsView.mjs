// The One-Line Live Telemetry settings dialog: transport, endpoint, timing,
// tag mappings, alarm limits and operator mode, plus buttons to the trend
// and alarm views. Field values and form reading are in
// liveTelemetrySettingsModel.mjs; oneline.js starts and stops live mode.

import { liveTelemetryFormValues, readLiveTelemetryForm } from './liveTelemetrySettingsModel.mjs';

export const LIVE_TELEMETRY_DIALOG = Object.freeze({
  title: 'Live Telemetry',
  description: 'Read-only HTTP polling or WebSocket streaming. Messages must provide { readings: [{ tag, values: { kw, kvar, kv, amps, status } }] }. Browser CORS and WebSocket origin rules apply; stale values and configured threshold alarms are marked in the one-line, and WebSocket recovery uses bounded backoff when enabled.',
  startText: 'Start live mode',
  stopText: 'Stop live mode',
  secondaryText: 'Cancel',
  trendText: 'View 24-hour trend',
  missingEndpoint: 'Enter a read-only telemetry endpoint before starting live mode.'
});

/**
 * @param {Document} doc
 * @param {string} labelText
 * @param {HTMLElement} control
 */
function textLabel(doc, labelText, control) {
  const label = doc.createElement('label');
  label.append(labelText, control);
  return label;
}

/**
 * @param {Document} doc
 * @param {string} name
 * @param {boolean} checked
 * @param {string} labelText
 */
function checkboxLabel(doc, name, checked, labelText) {
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.name = name;
  input.checked = checked;
  const label = doc.createElement('label');
  label.append(input, ` ${labelText}`);
  return { label, input };
}

/**
 * @param {Document} doc
 * @param {string} name
 * @param {string} type
 * @param {string} value
 * @param {Record<string, string>} [attrs]
 */
function input(doc, name, type, value, attrs = {}) {
  const el = doc.createElement('input');
  el.name = name;
  el.type = type;
  Object.entries(attrs).forEach(([key, attr]) => el.setAttribute(key, attr));
  el.value = value;
  return el;
}

/**
 * @param {Document} doc
 * @param {string} name
 * @param {number} rows
 * @param {string} value
 * @param {string} [placeholder]
 */
function textarea(doc, name, rows, value, placeholder) {
  const el = doc.createElement('textarea');
  el.name = name;
  el.rows = rows;
  if (placeholder) el.placeholder = placeholder;
  el.value = value;
  return el;
}

/**
 * @param {Document} doc
 * @param {string} text
 * @param {() => void} onClick
 */
function actionButton(doc, text, onClick) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'btn';
  button.textContent = text;
  button.addEventListener('click', onClick);
  return button;
}

/**
 * Open the Live Telemetry dialog. While live mode runs, the primary button
 * stops it; otherwise it reads the form and starts live mode with the
 * resulting config (onStart returns false to keep the dialog open).
 *
 * @param {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => unknown,
 *   running: boolean,
 *   config: import('./liveTelemetrySettingsModel.mjs').LiveTelemetryConfig,
 *   formatAlarmRule: (rule: any) => string,
 *   alarmCount: number,
 *   readOnly: boolean,
 *   onOpenTrend: () => void,
 *   onOpenAlarms: () => void,
 *   onStop: () => void,
 *   onStart: (configInput: ReturnType<typeof readLiveTelemetryForm>) => boolean
 * }} deps
 */
export function openLiveTelemetryDialog(deps) {
  const { doc, openModal, running, config } = deps;
  /** @type {Record<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>} */
  const fields = {};
  return openModal({
    title: LIVE_TELEMETRY_DIALOG.title,
    description: LIVE_TELEMETRY_DIALOG.description,
    primaryText: running ? LIVE_TELEMETRY_DIALOG.stopText : LIVE_TELEMETRY_DIALOG.startText,
    secondaryText: LIVE_TELEMETRY_DIALOG.secondaryText,
    /** @param {HTMLElement} body */
    render(body) {
      const initial = liveTelemetryFormValues(config, deps.formatAlarmRule);
      const form = doc.createElement('form');
      form.className = 'modal-form';

      const transport = doc.createElement('select');
      transport.name = 'transport';
      [['http', 'HTTP polling'], ['websocket', 'WebSocket stream']].forEach(([value, text]) => {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = text;
        if (value === initial.transport) option.selected = true;
        transport.appendChild(option);
      });
      fields.transport = transport;
      fields.endpoint = input(doc, 'endpoint', 'url', initial.endpoint, { placeholder: 'https://gateway.example/api/tags or wss://gateway.example/tags' });
      fields.interval = input(doc, 'interval', 'number', initial.interval, { min: '5', max: '3600' });
      fields.staleAfter = input(doc, 'staleAfter', 'number', initial.staleAfter, { min: '5', max: '86400' });
      fields.mappings = textarea(doc, 'mappings', 5, initial.mappings);
      fields.alarms = textarea(doc, 'alarms', 3, initial.alarms, 'BUS-1.kv=12.5..14.5\nMTR-1.amps=..800');
      const reconnect = checkboxLabel(doc, 'reconnect', initial.reconnect, 'Reconnect WebSocket after disconnect (bounded backoff)');
      const operator = checkboxLabel(doc, 'operator', initial.operator, 'Operator mode: lock editing commands while live');
      fields.reconnect = reconnect.input;
      fields.operator = operator.input;

      form.append(
        textLabel(doc, 'Transport', transport),
        textLabel(doc, 'Endpoint URL', fields.endpoint),
        textLabel(doc, 'Poll interval (seconds)', fields.interval),
        textLabel(doc, 'Stale after (seconds)', fields.staleAfter),
        textLabel(doc, 'Mappings (component ID = tag, one per line)', fields.mappings),
        textLabel(doc, 'Alarm limits (component.metric = low..high, one per line)', fields.alarms),
        reconnect.label,
        operator.label,
        actionButton(doc, LIVE_TELEMETRY_DIALOG.trendText, deps.onOpenTrend),
        actionButton(doc, `View active alarms (${deps.alarmCount})`, deps.onOpenAlarms)
      );
      body.appendChild(form);
      return fields.endpoint;
    },
    /** @param {{ close: () => void }} controller */
    onSubmit(controller) {
      if (running) {
        deps.onStop();
        controller.close();
        return false;
      }
      const checked = /** @param {string} name */ name => Boolean(/** @type {HTMLInputElement} */ (fields[name]).checked);
      return deps.onStart(readLiveTelemetryForm({
        transport: fields.transport.value,
        endpoint: fields.endpoint.value,
        interval: fields.interval.value,
        staleAfter: fields.staleAfter.value,
        mappings: fields.mappings.value,
        alarms: fields.alarms.value,
        reconnect: checked('reconnect'),
        operator: checked('operator')
      }, { current: /** @type {Record<string, unknown>} */ (config), readOnly: deps.readOnly }));
    }
  });
}
