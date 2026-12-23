/**
 * The sizing pages as a person sees them: with no project, and in a project whose values reach the fields.
 * SIZING_CASE=batteryBlank runs only that case. Each opens in a process of its own, because the app's modules keep
 * the page's state.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const folder = new URL('./helpers/sizingCases/', import.meta.url);
const files = readdirSync(folder).filter(name => name.endsWith('.mjs')).sort();
const cases = Object.assign({}, ...(await Promise.all(files.map(name => import(new URL(name, folder).href)))).map(file => file.default));

if (process.argv[2] in cases) {
  try {
    await cases[process.argv[2]].run();
    process.exit(0);
  } catch (error) {
    process.stderr.write(`${error.stack}\n`, () => process.exit(1));
    await new Promise(() => {});
  }
}

const inOwnProcess = name => new Promise((resolve, reject) => {
  const child = fork(fileURLToPath(import.meta.url), [name], { silent: true });
  let output = '';
  child.stderr.on('data', data => { output += data; });
  child.on('exit', code => (code === 0 ? resolve() : reject(new Error(output || `exit ${code}`))));
});

const only = process.env.SIZING_CASE?.split(',');
for (const [name, { title }] of Object.entries(cases)) {
  if (!only || only.includes(name)) it(title, () => inOwnProcess(name));
}
