import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, '.github', 'workflows');
const read = file => fs.readFileSync(path.join(directory, file), 'utf8');
// Without comments, so that a sentence about a trigger is not taken for one.
const code = file => read(file).replace(/^\s*#.*$/gm, '');

describe('GitHub Pages deployment', () => {
  const deploy = code('deploy-pages.yml');
  const triggers = deploy.slice(0, deploy.indexOf('\npermissions:'));

  it('waits for CI and does not start on a push', () => {
    assert.match(triggers, /workflow_run:\s+workflows: \[CI\]\s+types: \[completed\]\s+branches: \[main\]/);
    assert.match(triggers, /workflow_dispatch:/);
    assert.doesNotMatch(triggers, /^\s+push:/m);
    assert.match(read('ci.yml'), /^name: CI$/m, 'the name that workflow_run listens for');
  });

  it('takes only a successful push run of this repository', () => {
    const condition = deploy.slice(deploy.indexOf('    if: >-'), deploy.indexOf('    runs-on:'));
    for (const part of [
      "workflow_run.conclusion == 'success'",
      "workflow_run.event == 'push'",
      "workflow_run.head_branch == 'main'",
      'workflow_run.head_repository.full_name == github.repository'
    ]) assert.ok(condition.includes(part), part);
  });

  it('builds the tested commit, with rights to write only in the job that deploys', () => {
    assert.match(deploy, /TESTED_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \|\| github\.sha \}\}/);
    assert.match(deploy, /ref: \$\{\{ env\.TESTED_SHA \}\}/);
    const build = deploy.slice(0, deploy.indexOf('\n  deploy:'));
    assert.doesNotMatch(build, /: write/);
  });
});

describe('workflow path filters', () => {
  it('name files that exist', () => {
    for (const file of fs.readdirSync(directory).filter(name => name.endsWith('.yml'))) {
      for (const [, block] of code(file).matchAll(/^ +paths:\n((?: +- .*\n)+)/gm)) {
        for (const [, watched] of block.matchAll(/- '?([^'\n]+)'?/g)) {
          if (watched.includes('*')) continue;
          assert.ok(fs.existsSync(path.join(root, watched)), `${file} watches ${watched}, which does not exist`);
        }
      }
    }
  });
});
