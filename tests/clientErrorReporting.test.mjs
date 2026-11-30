import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_CLIENT_ERROR_BODY_BYTES,
  createClientErrorRateLimiter,
  formatClientErrorLog,
  sanitizeClientErrorReport
} from '../utils/clientErrorReport.mjs';
import { onRequestPost } from '../functions/api/errors.js';
import { createApp } from '../server.mjs';

const report = {
  type: 'uncaught',
  error: { name: 'TypeError', message: 'x is undefined', stack: 'TypeError: x is undefined\n    at run (/dist/oneline.js:1:2)' },
  source: '/dist/oneline.js',
  lineno: 1,
  colno: 2,
  page: '/oneline.html',
  userAgent: 'Test Browser',
  timestamp: '2026-11-30T12:00:00.000Z'
};

async function captureConsoleError(run) {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args);
  try {
    const value = await run();
    return { value, lines };
  } finally {
    console.error = original;
  }
}

describe('client error report sanitizing', () => {
  it('keeps the known fields and drops everything else', () => {
    const result = sanitizeClientErrorReport({ ...report, cookie: 'secret', extra: { a: 1 } });
    assert.equal(result.ok, true);
    assert.deepEqual(Object.keys(result.record).sort(), ['colno', 'lineno', 'message', 'page', 'source', 'stack', 'timestamp', 'type', 'userAgent']);
    assert.equal(result.record.message, 'x is undefined');
    assert.equal(result.record.page, '/oneline.html');
  });

  it('truncates long strings and ignores non-numeric positions', () => {
    const result = sanitizeClientErrorReport({
      type: 't'.repeat(80),
      error: { message: 'm', stack: 's'.repeat(5000) },
      page: 'p'.repeat(500),
      lineno: '12',
      colno: null
    }, { now: () => new Date('2026-01-01T00:00:00.000Z') });
    assert.equal(result.ok, true);
    assert.equal(result.record.type.length, 50);
    assert.equal(result.record.stack.length, 3000);
    assert.equal(result.record.page.length, 200);
    assert.equal(result.record.lineno, undefined);
    assert.equal(result.record.colno, undefined);
    assert.equal(result.record.timestamp, '2026-01-01T00:00:00.000Z');
  });

  it('rejects an oversized or non-string message, and tolerates an empty body', () => {
    assert.equal(sanitizeClientErrorReport({ error: { message: 'x'.repeat(2001) } }).ok, false);
    assert.equal(sanitizeClientErrorReport({ error: { message: 42 } }).ok, false);
    const empty = sanitizeClientErrorReport(null);
    assert.equal(empty.ok, true);
    assert.equal(empty.record.message, '(no message)');
    assert.equal(empty.record.type, 'unknown');
  });

  it('formats one tagged JSON log line', () => {
    const [tag, json] = formatClientErrorLog({ type: 'uncaught', message: 'm' });
    assert.equal(tag, '[client-error]');
    assert.deepEqual(JSON.parse(json), { type: 'uncaught', message: 'm' });
  });

  it('limits each client within a window and resets after it', () => {
    const limited = createClientErrorRateLimiter({ windowMs: 1000, max: 2 });
    assert.equal(limited('a', 0), false);
    assert.equal(limited('a', 10), false);
    assert.equal(limited('a', 20), true);
    assert.equal(limited('b', 20), false, 'clients are counted separately');
    assert.equal(limited('a', 1000), false, 'a new window starts fresh');
  });
});

describe('Cloudflare Pages Function for /api/errors', () => {
  const post = (body, headers = {}) => new Request('https://example.test/api/errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body
  });

  it('logs a valid report and answers 204', async () => {
    const { value: response, lines } = await captureConsoleError(() =>
      onRequestPost({ request: post(JSON.stringify(report), { 'CF-Connecting-IP': '198.51.100.1' }) }));
    assert.equal(response.status, 204);
    assert.equal(lines.length, 1);
    assert.equal(lines[0][0], '[client-error]');
    assert.equal(JSON.parse(lines[0][1]).message, 'x is undefined');
  });

  it('rejects malformed, invalid, and oversized bodies without logging', async () => {
    const { value, lines } = await captureConsoleError(async () => [
      await onRequestPost({ request: post('{not json', { 'CF-Connecting-IP': '198.51.100.2' }) }),
      await onRequestPost({ request: post(JSON.stringify({ error: { message: 7 } }), { 'CF-Connecting-IP': '198.51.100.2' }) }),
      await onRequestPost({ request: post('x'.repeat(MAX_CLIENT_ERROR_BODY_BYTES + 1), { 'CF-Connecting-IP': '198.51.100.2' }) })
    ]);
    assert.deepEqual(value.map(r => r.status), [400, 400, 413]);
    assert.equal(lines.length, 0);
  });

  it('answers 429 once a client passes the limit', async () => {
    const { value } = await captureConsoleError(async () => {
      const statuses = [];
      for (let i = 0; i < 51; i += 1) {
        const response = await onRequestPost({ request: post(JSON.stringify(report), { 'CF-Connecting-IP': '198.51.100.3' }) });
        statuses.push(response.status);
      }
      return statuses;
    });
    assert.equal(value.filter(status => status === 204).length, 50);
    assert.equal(value.at(-1), 429);
  });
});

describe('Express /api/errors route', () => {
  it('logs the same sanitized record as the Pages Function', async () => {
    const app = await createApp({});
    const server = await new Promise(resolve => {
      const listening = app.listen(0, () => resolve(listening));
    });
    try {
      const url = `http://127.0.0.1:${server.address().port}/api/errors`;
      const { value: statuses, lines } = await captureConsoleError(async () => [
        (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) })).status,
        (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: { message: 7 } }) })).status
      ]);
      assert.deepEqual(statuses, [204, 400]);
      const logged = lines.filter(args => args[0] === '[client-error]');
      assert.equal(logged.length, 1);
      assert.deepEqual(JSON.parse(logged[0][1]), sanitizeClientErrorReport(report).record);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
});
