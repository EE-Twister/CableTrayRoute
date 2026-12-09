import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHECKER_SOURCE, buildReviewPackage, canonicalJson, countStudyResults, renderReviewHtml, verifyReviewPackage } from '../src/one-line/reviewPackageModel.mjs';

const alert = (extra = {}) => ({ id: 'a:faultDuty', componentId: 'a', tag: 'BUS-A', kind: 'faultDuty', severity: 'critical', message: '31 kA exceeds 25 kA', ...extra });
const when = new Date('2026-12-04T10:00:00Z');
const make = (over = {}) => buildReviewPackage({ projectName: 'Plant', sheetName: 'Main', svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', alerts: [alert({ explanation: ['Total: 15 mohm'], fix: { summary: 'Set BUS-A to 35 kA' } })], studies: { shortCircuit: { a: {}, b: {} } }, generatedAt: when, ...over });

describe('Review package', () => {
  it('gives the same hash for the same content and a different one when anything changes', async () => {
    const one = await make();
    const two = await make();
    assert.equal(one.contentHash, two.contentHash);
    assert.match(one.contentHash, /^[0-9a-f]{64}$/);
    assert.notEqual((await make({ projectName: 'Other' })).contentHash, one.contentHash);
    assert.notEqual((await make({ alerts: [] })).contentHash, one.contentHash);
  });

  it('summarises the alerts and the studies behind them', async () => {
    const pkg = await make();
    assert.deepEqual(pkg.summary, { critical: 1, warning: 0, info: 0 });
    assert.deepEqual(pkg.studies, [{ name: 'shortCircuit', buses: 2 }]);
    assert.equal(pkg.alerts[0].fix, 'Set BUS-A to 35 kA');
  });

  it('verifies an intact package and catches an edit', async () => {
    const pkg = await make();
    assert.equal(await verifyReviewPackage(pkg), true);
    assert.equal(await verifyReviewPackage({ ...pkg, summary: { ...pkg.summary, critical: 0 } }), false);
    assert.equal(await verifyReviewPackage({ ...pkg, svg: pkg.svg + ' ' }), false);
  });

  it('writes the same canonical JSON whatever the key order', () => {
    assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), canonicalJson({ a: [2, { c: 2, d: 1 }], b: 1 }));
  });

  it('renders a standalone page with the alerts, calculation and a review form', async () => {
    const html = renderReviewHtml(await make());
    assert.match(html, /<title>Review package - Plant<\/title>/);
    assert.match(html, /31 kA exceeds 25 kA/);
    assert.match(html, /Total: 15 mohm/);
    assert.match(html, /id="reviewer"/);
    assert.match(html, /not a signature/);
    assert.ok(!/<script[^>]+src=/.test(html), 'no outside scripts');
  });

  it('escapes alert text so a tag cannot inject markup', async () => {
    const html = renderReviewHtml(await make({ alerts: [alert({ tag: '<img src=x onerror=alert(1)>', message: '</script><script>alert(1)</script>' })] }));
    assert.ok(!html.includes('<img src=x'));
    assert.ok(!/<\/script><script>alert/.test(html));
  });

  it('embeds a checker that agrees with the builder', async () => {
    const pkg = await make();
    const html = renderReviewHtml(pkg);
    const data = html.match(/<script type="application\/json" id="package-data">([\s\S]*?)<\/script>/)[1];
    const embedded = JSON.parse(data);
    assert.equal(embedded.contentHash, pkg.contentHash);
    assert.equal(await verifyReviewPackage(embedded), true);
  });

  it('the checker text the page runs hashes exactly like the builder', async () => {
    const run = new Function('crypto', `${CHECKER_SOURCE}; return { canonicalJson, sha256Hex };`)(globalThis.crypto);
    const pkg = await make();
    const { contentHash, ...content } = pkg;
    assert.equal(run.canonicalJson(content), canonicalJson(content));
    assert.equal(await run.sha256Hex(run.canonicalJson(content)), contentHash);
    assert.equal(run.canonicalJson({ b: undefined, a: [null, 1] }), canonicalJson({ b: undefined, a: [null, 1] }));
  });

  it('counts the results each stored study holds, not its top-level fields', async () => {
    // A load-flow result: summary fields plus one bus row per phase when unbalanced.
    const loadFlow = { converged: true, iterations: 4, warnings: [], lines: [{}, {}], summary: {}, buses: [{ id: 'B1', phase: 'A' }, { id: 'B1', phase: 'B' }, { id: 'B1', phase: 'C' }, { id: 'B2', phase: 'A' }, { id: 'B2', phase: 'B' }, { id: 'B2', phase: 'C' }] };
    const arcFlash = { B1: { incidentEnergy: 5 }, _runMetadata: { studyKey: 'arcFlash', resultCount: 1 } };
    const motorStart = { runAt: '2026-12-04', method: 'x', criteria: {}, cases: [], results: [{ id: 'M1' }] };
    assert.equal(countStudyResults(loadFlow), 2);
    assert.equal(countStudyResults(arcFlash), 1);
    assert.equal(countStudyResults(motorStart), 1);
    assert.equal(countStudyResults([{}, {}, {}]), 3);
    assert.equal(countStudyResults(null), 0);
    const pkg = await make({ studies: { loadFlow, arcFlash, motorStart } });
    assert.deepEqual(pkg.studies, [{ name: 'arcFlash', buses: 1 }, { name: 'loadFlow', buses: 2 }, { name: 'motorStart', buses: 1 }]);
    const html = renderReviewHtml(pkg);
    assert.match(html, /arcFlash: 1 component result</);
    assert.match(html, /loadFlow: 2 component results</);
  });
});
