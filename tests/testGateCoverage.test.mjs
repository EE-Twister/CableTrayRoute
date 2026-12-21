import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { discoverNodeTestFiles, runNodeTests } from '../scripts/runNodeTests.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function describe(name, fn) {
  console.log(name);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log('  ✓', name);
  } catch (err) {
    console.error('  ✗', name, err.message || err);
    process.exitCode = 1;
  }
}

describe('Node test gate coverage', () => {
  const files = discoverNodeTestFiles({ cwd: ROOT });

  it('discovers all active Node test files under tests/ and analysis/', () => {
    for (const file of [
      'tests/costEstimate.test.mjs',
      'tests/equipmentArrangementsPage.test.cjs',
      'tests/reportPackage.test.mjs',
      'tests/loadflow/deepNestedLoadSafety.test.mjs',
      'tests/shortcircuit/cablePerKmImpedance.test.mjs',
      'analysis/loadFlowModel.test.mjs',
    ]) {
      assert.ok(files.includes(file), `missing ${file}`);
    }
  });

  it('does not pull Playwright browser specs into the Node lane', () => {
    assert.ok(!files.some(file => file.startsWith('playwright-tests/')));
  });

  it('returns a stable sorted list without duplicates', () => {
    assert.deepStrictEqual(files, [...files].sort());
    assert.strictEqual(new Set(files).size, files.length);
  });

  it('wires npm test:full to the discovery runner', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.strictEqual(pkg.scripts.test, 'npm run test:full');
    assert.strictEqual(pkg.scripts['test:full'], 'node scripts/runNodeTests.mjs');
  });
});

describe('Node test runner', () => {
  const fakeSpawn = outcomes => {
    const ran = [];
    const spawn = (_node, [file]) => {
      ran.push(file);
      return outcomes[file] ?? { status: 0 };
    };
    return { ran, spawn };
  };
  const quiet = () => {
    const out = [];
    const err = [];
    return { out, err, log: line => out.push(line), logError: line => err.push(line) };
  };

  it('keeps running after a failing file and reports every failure', () => {
    const { ran, spawn } = fakeSpawn({
      'tests/b.test.mjs': { status: 3 },
      'tests/d.test.mjs': { status: null, signal: 'SIGKILL' },
    });
    const logs = quiet();
    const code = runNodeTests(['tests/a.test.mjs', 'tests/b.test.mjs', 'tests/c.test.mjs', 'tests/d.test.mjs'], { spawn, ...logs });
    assert.deepStrictEqual(ran, ['tests/a.test.mjs', 'tests/b.test.mjs', 'tests/c.test.mjs', 'tests/d.test.mjs']);
    assert.strictEqual(code, 1);
    const summary = logs.err.join('\n');
    assert.match(summary, /2 of 4 Node test files failed/);
    assert.match(summary, /tests\/b\.test\.mjs \(exit code 3\)/);
    assert.match(summary, /tests\/d\.test\.mjs \(signal SIGKILL\)/);
    assert.ok(!summary.includes('tests/a.test.mjs'));
  });

  it('reports a file that could not be started as failed', () => {
    const { spawn } = fakeSpawn({ 'tests/a.test.mjs': { status: null, error: new Error('spawn ENOENT') } });
    const logs = quiet();
    assert.strictEqual(runNodeTests(['tests/a.test.mjs'], { spawn, ...logs }), 1);
    assert.match(logs.err.join('\n'), /tests\/a\.test\.mjs \(spawn ENOENT\)/);
  });

  it('exits zero when every file passes', () => {
    const { ran, spawn } = fakeSpawn({});
    const logs = quiet();
    assert.strictEqual(runNodeTests(['tests/a.test.mjs', 'tests/b.test.mjs'], { spawn, ...logs }), 0);
    assert.strictEqual(ran.length, 2);
    assert.deepStrictEqual(logs.err, []);
  });
});
