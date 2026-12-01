// @ts-check
// The One-Line Live Telemetry settings dialog's rules: the field values it
// opens with, how the submitted form becomes a live-tag config, and when the
// diagram next needs a redraw because a reading turns stale.
// liveTelemetrySettingsView.mjs renders the dialog; oneline.js owns the
// polling controller, storage and redraw.

/**
 * @typedef {{ componentId: string, tag: string }} LiveTagMapping
 * @typedef {{
 *   endpoint: string,
 *   transport: string,
 *   intervalSeconds: number,
 *   staleAfterSeconds: number,
 *   reconnect: boolean,
 *   operatorMode: boolean,
 *   mappings: readonly LiveTagMapping[],
 *   alarms: readonly unknown[]
 * }} LiveTelemetryConfig
 * @typedef {{
 *   transport: string,
 *   endpoint: string,
 *   interval: string,
 *   staleAfter: string,
 *   mappings: string,
 *   alarms: string,
 *   reconnect: boolean,
 *   operator: boolean
 * }} LiveTelemetryFormValues
 */

/** Smallest and largest wait before a freshness redraw, in milliseconds. */
export const FRESHNESS_REDRAW_MIN_MS = 250;
export const FRESHNESS_REDRAW_MAX_MS = 60000;
const FRESHNESS_REDRAW_MARGIN_MS = 25;

/**
 * Field values the dialog opens with.
 *
 * @param {LiveTelemetryConfig} config
 * @param {(rule: any) => string} formatAlarmRule
 * @returns {LiveTelemetryFormValues}
 */
export function liveTelemetryFormValues(config, formatAlarmRule) {
  return {
    transport: config.transport === 'websocket' ? 'websocket' : 'http',
    endpoint: config.endpoint || '',
    interval: String(config.intervalSeconds),
    staleAfter: String(config.staleAfterSeconds),
    mappings: config.mappings.map(item => `${item.componentId}=${item.tag}`).join('\n'),
    alarms: config.alarms.map(formatAlarmRule).join('\n'),
    reconnect: Boolean(config.reconnect),
    operator: Boolean(config.operatorMode)
  };
}

/**
 * Non-empty trimmed lines of a textarea value.
 *
 * @param {string} value
 */
export function nonEmptyLines(value) {
  return String(value ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

/**
 * Parse "component ID = tag" lines; a line without "=" maps the ID to itself.
 *
 * @param {string} value
 * @returns {LiveTagMapping[]}
 */
export function parseLiveTagMappings(value) {
  return nonEmptyLines(value).map(line => {
    const [componentId, ...tag] = line.split('=');
    return { componentId, tag: tag.join('=') || componentId };
  });
}

/**
 * Turn the submitted form into config input for normalizeLiveTagConfig.
 * Settings the dialog does not show (the WebSocket reconnect timing) carry
 * over from the current config. Read-only users always get operator mode.
 *
 * @param {LiveTelemetryFormValues} form
 * @param {{ current?: Record<string, unknown>, readOnly?: boolean }} [options]
 */
export function readLiveTelemetryForm(form, { current = {}, readOnly = false } = {}) {
  return {
    ...current,
    endpoint: form.endpoint,
    transport: form.transport,
    intervalSeconds: form.interval,
    staleAfterSeconds: form.staleAfter,
    alarms: nonEmptyLines(form.alarms),
    reconnect: form.reconnect,
    operatorMode: form.operator || readOnly,
    mappings: parseLiveTagMappings(form.mappings)
  };
}

/**
 * Milliseconds until the next reading turns stale, so the diagram can redraw
 * its stale markers then; null when no reading will turn stale.
 *
 * @param {Record<string, { timestamp?: string } | null | undefined>} values
 * @param {number} staleAfterSeconds
 * @param {number} now
 * @returns {number | null}
 */
export function nextFreshnessRedrawDelay(values, staleAfterSeconds, now) {
  const thresholdMs = staleAfterSeconds * 1000;
  const upcoming = Object.values(values || {})
    .map(reading => Date.parse(reading?.timestamp ?? ''))
    .filter(Number.isFinite)
    .map(timestamp => timestamp + thresholdMs)
    .filter(staleAt => staleAt > now);
  if (!upcoming.length) return null;
  const nextStaleAt = Math.min(...upcoming);
  return Math.max(FRESHNESS_REDRAW_MIN_MS, Math.min(FRESHNESS_REDRAW_MAX_MS, nextStaleAt - now + FRESHNESS_REDRAW_MARGIN_MS));
}
