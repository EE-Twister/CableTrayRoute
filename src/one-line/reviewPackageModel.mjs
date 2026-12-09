// @ts-check
// A review package: one self-contained HTML file holding the diagram, the study alerts with the
// calculation behind each, a summary of the studies behind them, and a content hash. A reviewer
// opens it offline, sees whether the contents still match the hash, and records a decision that
// downloads as a small JSON record carrying the same hash.
//
// The hash is an integrity check, not authentication. It shows the file is unchanged since it was
// produced, but anyone who edits the file can also recompute the hash, and the reviewer name is
// whatever the reviewer types. Proving who reviewed what needs a signature from an account, which
// this does not do.

/** @typedef {import('./studyAlertsModel.mjs').StudyAlert} StudyAlert */
/**
 * @typedef {{
 *   schema: string, generatedAt: string, projectName: string, sheetName: string,
 *   summary: { critical: number, warning: number, info: number },
 *   studies: { name: string, buses: number }[],
 *   alerts: { tag: string, kind: string, severity: string, message: string, explanation: string[], fix: string }[],
 *   svg: string
 * }} ReviewContent
 * @typedef {ReviewContent & { contentHash: string }} ReviewPackage
 */

export const REVIEW_SCHEMA = 'ctr-review-package/1';

/** @param {unknown} value */
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * How many results a stored study holds, whatever shape it was saved in: the entries of an array,
 * the distinct buses of a load flow ({ buses: [...] }, one row per phase when unbalanced), the rows of
 * a page that saves { results: [...] }, or else the per-component records of a result keyed by
 * component id. Run metadata such as _runMetadata and scalar fields such as runAt are not results.
 *
 * @param {unknown} study
 * @returns {number}
 */
export function countStudyResults(study) {
  if (Array.isArray(study)) return study.length;
  if (!isRecord(study)) return 0;
  const record = /** @type {Record<string, unknown>} */ (study);
  if (Array.isArray(record.buses)) {
    return new Set(record.buses.map((bus, index) => (isRecord(bus) && /** @type {any} */ (bus).id !== undefined ? String(/** @type {any} */ (bus).id) : `#${index}`))).size;
  }
  if (Array.isArray(record.results)) return record.results.length;
  return Object.entries(record).filter(([key, value]) => !key.startsWith('_') && isRecord(value)).length;
}

/** Stable JSON: keys sorted at every level, so the same content always gives the same text. Self-contained so it can be embedded in the page. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** SHA-256 of a string as lower-case hex. Self-contained so it can be embedded in the page. */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The hashing code the page runs, as plain text. It is written out rather than taken from the
 * functions above because a bundler may rewrite those (async helpers), which would break the page.
 * A test runs this text and checks it gives the same hash as the builder.
 */
export const CHECKER_SOURCE = `
function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(function (key) { return JSON.stringify(key) + ':' + canonicalJson(value[key]); }).join(',') + '}';
  }
  var text = JSON.stringify(value);
  return text === undefined ? 'null' : text;
}
function sha256Hex(text) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (digest) {
    return Array.prototype.map.call(new Uint8Array(digest), function (byte) { return byte.toString(16).padStart(2, '0'); }).join('');
  });
}`;

/**
 * @param {{
 *   projectName?: string, sheetName?: string, svg: string, alerts: readonly StudyAlert[],
 *   studies?: Record<string, any> | null, generatedAt?: Date
 * }} input
 * @returns {Promise<ReviewPackage>}
 */
export async function buildReviewPackage({ projectName = '', sheetName = '', svg, alerts, studies = null, generatedAt = new Date() }) {
  /** @type {ReviewContent} */
  const content = {
    schema: REVIEW_SCHEMA,
    generatedAt: generatedAt.toISOString(),
    projectName,
    sheetName,
    summary: {
      critical: alerts.filter(alert => alert.severity === 'critical').length,
      warning: alerts.filter(alert => alert.severity === 'warning').length,
      info: alerts.filter(alert => alert.severity === 'info').length
    },
    studies: Object.entries(studies || {})
      .filter(([, value]) => value && typeof value === 'object')
      .map(([name, value]) => ({ name, buses: countStudyResults(value) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    alerts: alerts.map(alert => ({
      tag: alert.tag,
      kind: alert.kind,
      severity: alert.severity,
      message: alert.message,
      explanation: alert.explanation ? [...alert.explanation] : [],
      fix: alert.fix ? alert.fix.summary : ''
    })),
    svg
  };
  return { ...content, contentHash: await sha256Hex(canonicalJson(content)) };
}

/**
 * Whether a package's contents still match its hash.
 *
 * @param {ReviewPackage} pkg
 */
export async function verifyReviewPackage(pkg) {
  const { contentHash, ...content } = pkg;
  return (await sha256Hex(canonicalJson(content))) === contentHash;
}

/** @param {unknown} value */
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));
}

/** JSON that is safe inside a script element: `<` and the two line-separator characters are written as escapes. */
function scriptJson(value) {
  const unsafe = new RegExp('[<' + String.fromCharCode(0x2028) + String.fromCharCode(0x2029) + ']', 'g');
  const backslash = String.fromCharCode(92);
  return JSON.stringify(value).replace(unsafe, ch => backslash + 'u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}

/**
 * The package as a standalone HTML page. The embedded script recomputes the hash and lets the
 * reviewer download a decision record; it uses no network and no outside code.
 *
 * @param {ReviewPackage} pkg
 */
export function renderReviewHtml(pkg) {
  const alertItems = pkg.alerts.length
    ? pkg.alerts.map(alert => `<li class="alert ${escapeHtml(alert.severity)}"><strong>${escapeHtml(alert.tag)}</strong> - ${escapeHtml(alert.kind)}: ${escapeHtml(alert.message)}${alert.fix ? `<div class="fix">Proposed: ${escapeHtml(alert.fix)}</div>` : ''}${alert.explanation.length ? `<details><summary>Calculation</summary><ol>${alert.explanation.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ol></details>` : ''}</li>`).join('')
    : '<li>No study alerts.</li>';
  const studyItems = pkg.studies.length ? pkg.studies.map(study => `<li>${escapeHtml(study.name)}: ${study.buses} component result${study.buses === 1 ? '' : 's'}</li>`).join('') : '<li>No study results were stored with this diagram.</li>';
  const summary = `${pkg.summary.critical} critical, ${pkg.summary.warning} warning${pkg.summary.warning === 1 ? '' : 's'}, ${pkg.summary.info} for review`;
  const script = `
${CHECKER_SOURCE}
const pkg = JSON.parse(document.getElementById('package-data').textContent);
async function check() {
  const { contentHash, ...content } = pkg;
  const ok = (await sha256Hex(canonicalJson(content))) === contentHash;
  const badge = document.getElementById('integrity');
  badge.textContent = ok ? 'Package intact: the contents match the recorded hash.' : 'Package has been modified: the contents do not match the recorded hash.';
  badge.className = ok ? 'intact' : 'modified';
}
check().catch(() => { document.getElementById('integrity').textContent = 'Integrity could not be checked in this browser.'; });
document.querySelector('form').addEventListener('submit', event => event.preventDefault());
document.getElementById('record').addEventListener('click', () => {
  const record = {
    schema: 'ctr-review-record/1',
    packageHash: pkg.contentHash,
    project: pkg.projectName,
    sheet: pkg.sheetName,
    reviewer: document.getElementById('reviewer').value.trim(),
    decision: document.getElementById('decision').value,
    comments: document.getElementById('comments').value,
    reviewedAt: new Date().toISOString()
  };
  const blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'review-record.json';
  link.click();
});`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review package - ${escapeHtml(pkg.projectName || pkg.sheetName || 'One-Line')}</title>
<style>
body{font-family:Arial,sans-serif;margin:0;padding:16px;color:#1a1a1a;background:#fff;max-width:1100px;margin-inline:auto}
h1{font-size:1.3rem}h2{font-size:1.05rem;margin-top:1.6rem}
.meta{color:#555;font-size:.9rem}
#integrity{padding:8px 12px;border-radius:4px;font-weight:bold;margin:12px 0}
#integrity.intact{background:#e6f4ea;color:#14532d}#integrity.modified{background:#fde8e8;color:#8a1111}
.diagram{overflow:auto;border:1px solid #ccc}
ul.alerts{padding-left:1.1rem}li.alert{margin:.5rem 0}li.critical{color:#8a1111}.fix{color:#1a1a1a;margin-top:.2rem}
form label{display:block;margin:.6rem 0 .2rem;font-weight:bold}input,select,textarea{font:inherit;width:100%;max-width:520px;box-sizing:border-box}
button{font:inherit;padding:.4rem .9rem;margin-top:.8rem}
.note{font-size:.85rem;color:#555}
</style></head><body>
<h1>Review package: ${escapeHtml(pkg.projectName || 'One-Line')} - ${escapeHtml(pkg.sheetName || 'Sheet')}</h1>
<p class="meta">Generated ${escapeHtml(pkg.generatedAt)}. ${escapeHtml(summary)}.</p>
<p id="integrity" role="status">Checking the package...</p>
<p class="note">The hash is an integrity check: it shows the file is unchanged since it was produced. It is not a signature, and anyone who edits the file can also recompute the hash.</p>
<h2>Diagram</h2>
<div class="diagram">${pkg.svg}</div>
<h2>Study alerts</h2>
<ul class="alerts">${alertItems}</ul>
<h2>Studies behind these alerts</h2>
<ul>${studyItems}</ul>
<h2>Your review</h2>
<form>
<label for="reviewer">Reviewer name</label><input id="reviewer" autocomplete="name">
<label for="decision">Decision</label><select id="decision"><option value="approved">Approved</option><option value="approved-with-comments">Approved with comments</option><option value="changes-requested">Changes requested</option></select>
<label for="comments">Comments</label><textarea id="comments" rows="5"></textarea>
<button id="record" type="button">Download review record</button>
</form>
<p class="note">The record is a small JSON file with your name, decision, comments and the package hash. Send it back with, or instead of, this file.</p>
<script type="application/json" id="package-data">${scriptJson(pkg)}</script>
<script>${script}</script>
</body></html>`;
}
