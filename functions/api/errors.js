// Cloudflare Pages Function for POST /api/errors.
//
// On static hosting there is no Express server, so browser error reports
// from src/utils/errorTracking.js used to be answered with 405 and lost.
// This function accepts the same payload as the Express route in server.mjs,
// applies the same sanitizing, and writes the same `[client-error]` line to
// the Functions log. Only /api/errors runs this code; every other path is
// still served as a static asset.

import {
  MAX_CLIENT_ERROR_BODY_BYTES,
  createClientErrorRateLimiter,
  formatClientErrorLog,
  sanitizeClientErrorReport
} from '../../utils/clientErrorReport.mjs';

const isRateLimited = createClientErrorRateLimiter();

/**
 * @param {{ request: Request }} context
 * @returns {Promise<Response>}
 */
export async function onRequestPost({ request }) {
  const client = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (isRateLimited(client)) {
    return new Response(null, { status: 429 });
  }
  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_CLIENT_ERROR_BODY_BYTES) {
    return new Response(null, { status: 413 });
  }
  const text = await request.text();
  if (text.length > MAX_CLIENT_ERROR_BODY_BYTES) {
    return new Response(null, { status: 413 });
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: 'Invalid payload' }, { status: 400 });
  }
  const result = sanitizeClientErrorReport(body);
  if (!result.ok) {
    return Response.json({ error: 'Invalid payload' }, { status: 400 });
  }
  console.error(...formatClientErrorLog(result.record));
  return new Response(null, { status: 204 });
}
