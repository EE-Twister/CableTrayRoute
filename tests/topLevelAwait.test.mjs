import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { findTopLevelAwaits } from '../scripts/checkTopLevelAwait.mjs';
import { generateArcFlashLabel } from '../reports/labels.mjs';
import { sizeConductor } from '../sizing.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('top-level await detector', () => {
  it('flags awaits that run while the module evaluates', () => {
    assert.equal(findTopLevelAwaits('const a = await fetch("x");').length, 1);
    assert.equal(findTopLevelAwaits('try { const r = await fetch("x"); } catch {}').length, 1);
    assert.equal(findTopLevelAwaits('for await (const x of y) {}').length, 1);
  });

  it('ignores awaits inside functions and in Node-only branches', () => {
    assert.deepEqual(findTopLevelAwaits('async function f() { await g(); } const h = async () => await g();'), []);
    assert.deepEqual(findTopLevelAwaits('if (typeof process !== "undefined" && process.versions?.node) { const fs = await import("fs"); }'), []);
    assert.equal(findTopLevelAwaits('if (typeof window !== "undefined") { await fetch("x"); }').length, 1);
  });

  it('allows only the IndexedDB read-back of a project too large for localStorage', () => {
    assert.deepEqual(findTopLevelAwaits('if (s && s.needsHydration()) { ready(document, window); await s.hydrateOverflow(); }'), []);
    // The same statement after minification.
    assert.deepEqual(findTopLevelAwaits('s&&s.needsHydration()&&(r(document,window),await s.hydrateOverflow())'), []);
    assert.equal(findTopLevelAwaits('await s.hydrateOverflow(other);').length, 1);
    assert.equal(findTopLevelAwaits('await s.hydrate();').length, 1);
    assert.equal(findTopLevelAwaits('await s["hydrateOverflow"]();').length, 1);
    assert.equal(findTopLevelAwaits('await hydrateOverflow();').length, 1);
  });

  it('finds the read-back in the storage module, and nothing else there', () => {
    const source = fs.readFileSync(path.join(root, 'src', 'storage', 'browserStorage.mjs'), 'utf8');
    assert.match(source, /await browserStorage\.hydrateOverflow\(\);/);
    assert.deepEqual(findTopLevelAwaits(source), []);
  });

  it('finds none in the modules that used to await at top level', () => {
    for (const file of ['reports/labels.mjs', 'sizing.js', 'ampacity.mjs']) {
      assert.deepEqual(findTopLevelAwaits(fs.readFileSync(path.join(root, file), 'utf8')), [], file);
    }
  });
});

describe('modules that no longer fetch at load', () => {
  it('keeps the inline arc flash label template identical to the template file', () => {
    const fileTemplate = fs.readFileSync(path.join(root, 'reports', 'templates', 'arcflashLabel.svg'), 'utf8').replace(/\r\n/g, '\n').trim();
    const placeholders = [...fileTemplate.matchAll(/{{(\w+)}}/g)].map(match => match[1]);
    const data = Object.fromEntries(placeholders.map(key => [key, `{{${key}}}`]));
    assert.equal(generateArcFlashLabel(data).replace(/\r\n/g, '\n').trim(), fileTemplate);
  });

  it('sizes conductors under Node now that the table is imported, not fetched', () => {
    const result = sizeConductor({ current: 100, voltage: 480, phases: 3 }, { length: 100, material: 'cu', conductors: 1, code: 'NEC' });
    assert.ok(result.size, `expected a size, got violation: ${result.violation}`);
  });
});
