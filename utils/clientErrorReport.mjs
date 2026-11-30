// @ts-check
// Validation and sanitizing for browser error reports (src/utils/errorTracking.js).
// Shared by the Express route in server.mjs and the Cloudflare Pages Function
// in functions/api/errors.js, so both hosts log the same record.

/** Largest request body either host accepts for one report, in bytes. */
export const MAX_CLIENT_ERROR_BODY_BYTES = 16 * 1024;

const MAX_MESSAGE_LENGTH = 2000;

/**
 * @param {unknown} value
 * @param {number} max
 * @returns {string}
 */
function clip(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/**
 * Turn a reported payload into the record that is logged, or reject it.
 * Strings are truncated, unknown fields are dropped, and non-numeric line
 * and column numbers are left out.
 *
 * @param {any} body parsed JSON body
 * @param {{ now?: () => Date }} [options]
 * @returns {{ ok: true, record: Record<string, string|number|undefined> } | { ok: false }}
 */
export function sanitizeClientErrorReport(body, { now = () => new Date() } = {}) {
  const { type, error, source, lineno, colno, page, userAgent, timestamp } = body && typeof body === 'object' ? body : {};
  const message = error?.message ?? error?.name ?? '(no message)';
  if (typeof message !== 'string' || message.length > MAX_MESSAGE_LENGTH) return { ok: false };
  const stack = clip(error?.stack, 3000);
  const safeSource = clip(source, 300);
  const safePage = clip(page, 200);
  const safeUserAgent = clip(userAgent, 300);
  return {
    ok: true,
    record: {
      type: typeof type === 'string' ? type.slice(0, 50) : 'unknown',
      message,
      stack: stack || undefined,
      source: safeSource || undefined,
      lineno: typeof lineno === 'number' ? lineno : undefined,
      colno: typeof colno === 'number' ? colno : undefined,
      page: safePage || undefined,
      userAgent: safeUserAgent || undefined,
      timestamp: clip(timestamp, 30) || now().toISOString()
    }
  };
}

/**
 * A fixed-window limiter for hosts without the Express rate limiter. It keeps
 * its counts in memory, so on Cloudflare it is per instance and best-effort;
 * the browser also caps itself at 20 reports per page.
 * @param {{ windowMs?: number, max?: number, maxClients?: number }} [options]
 * @returns {(key: string, now?: number) => boolean} returns true when the key is over the limit
 */
export function createClientErrorRateLimiter({ windowMs = 15 * 60 * 1000, max = 50, maxClients = 5000 } = {}) {
  /** @type {Map<string, { start: number, count: number }>} */
  const recent = new Map();
  return function isRateLimited(key, now = Date.now()) {
    const entry = recent.get(key);
    if (!entry || now - entry.start >= windowMs) {
      recent.set(key, { start: now, count: 1 });
      if (recent.size > maxClients) {
        for (const [client, value] of recent) {
          if (now - value.start >= windowMs) recent.delete(client);
        }
      }
      return false;
    }
    entry.count += 1;
    return entry.count > max;
  };
}

/**
 * The log line for an accepted report. Both hosts write it to the console,
 * where the server log (Express) or the Functions log (Cloudflare) keeps it.
 * @param {Record<string, unknown>} record
 */
export function formatClientErrorLog(record) {
  return ['[client-error]', JSON.stringify(record)];
}
