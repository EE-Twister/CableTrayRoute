import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { compareTextBase } from '../utils/textCompare.mjs';
import { ROUTE_STARTUP_CONTRACTS } from '../src/performance/routeStartupContracts.js';
import { BUNDLE_BUDGETS } from '../scripts/checkBundleBudgets.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

describe('compareTextBase', () => {
  it('orders exactly like localeCompare with base sensitivity', () => {
    const names = [
      'Breaker – 400A', 'breaker – 100A', 'Éclair relay', 'eclair relay', 'Fuse 30A', 'fuse 3A',
      'GE Multilin 750', 'ge multilin 350', 'Zeta', 'alpha', 'Alpha', 'Ålpha', '', '10A', '9A', 'undefined'
    ];
    const expected = names.slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    const actual = names.slice().sort(compareTextBase);
    assert.deepEqual(actual, expected);
    names.forEach(a => names.forEach(b => {
      assert.equal(Math.sign(compareTextBase(a, b)), Math.sign(a.localeCompare(b, undefined, { sensitivity: 'base' })), `${a} vs ${b}`);
    }));
  });

  it('coerces missing values the way localeCompare does', () => {
    assert.equal(Math.sign(compareTextBase('a', undefined)), Math.sign('a'.localeCompare(undefined, undefined, { sensitivity: 'base' })));
  });
});

describe('One-Line page bundle', () => {
  const html = fs.readFileSync(path.join(root, 'oneline.html'), 'utf8');
  const moduleScripts = [...html.matchAll(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/g)].map(match => match[1]);

  it('loads one bundle instead of the unbundled module graph', () => {
    assert.equal(moduleScripts.length, 1, `module scripts: ${moduleScripts.join(', ')}`);
    assert.match(moduleScripts[0], /^dist\/oneline(\.[0-9a-f]{12})?\.js$/);
  });

  it('bundles dataStore, the editor, scenarios, and the project manager in the order the page ran them', () => {
    const entry = fs.readFileSync(path.join(root, 'src', 'onelinePage.js'), 'utf8');
    const imports = [...entry.matchAll(/^import '([^']+)';/gm)].map(match => match[1]);
    assert.deepEqual(imports, ['../dataStore.mjs', '../oneline.js', './scenarios.js', './projectManagerEntry.js', './sharedProjectLink.js']);
  });

  it('is a Rollup entry with a bundle budget and a startup contract', () => {
    const configs = require(path.join(root, 'rollup.config.cjs'));
    const entry = configs.find(config => config.output.file.replace(/\\/g, '/') === 'dist/oneline.js');
    assert.ok(entry, 'dist/oneline.js is built');
    assert.equal(entry.input, 'src/onelinePage.js');
    assert.ok(BUNDLE_BUDGETS['oneline.js'] > 0);
    // The bundle, Handlebars, the undo library and, once the page is idle, the project steps of the left rail. Design Synthesis has the steps too.
    assert.equal(ROUTE_STARTUP_CONTRACTS['oneline.html'].maxScriptRequests, 4);
    assert.equal(ROUTE_STARTUP_CONTRACTS['designsynthesis.html'].maxScriptRequests, 4);
  });
});
