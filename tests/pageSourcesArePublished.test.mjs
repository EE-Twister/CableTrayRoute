// The published sites hold the repository and dist/, and no node_modules folder. A page that loads source files
// unbundled, as Optimal Route does, stops at its first import of a file that is not there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT = /^\s*(?:import|export)\s[^'";]*?from\s*['"]([^'"\n]+)['"]|^\s*import\s*['"]([^'"\n]+)['"]/gm;

/** The first import that the sites cannot answer, as the chain of files that leads to it. */
function missingImport(entry) {
  const from = new Map([[entry, null]]);
  for (const file of from.keys()) {
    const chain = () => { const files = []; for (let at = file; at; at = from.get(at)) files.unshift(path.relative(root, at)); return files.join(' > '); };
    if (path.relative(root, file).split(path.sep).includes('node_modules') || !fs.existsSync(file)) return chain();
    for (const match of fs.readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const target = (match[1] || match[2]).split('?')[0];
      if (/^https?:/.test(target)) continue;
      if (!/^\.{0,2}\//.test(target)) return `${chain()} > ${target}`;
      const next = path.resolve(path.dirname(file), target);
      if (!path.relative(root, next).startsWith(`dist${path.sep}`) && !from.has(next)) from.set(next, file);
    }
  }
  return null;
}

const entries = new Map();
for (const page of fs.readdirSync(root).filter(name => name.endsWith('.html'))) {
  for (const [, src] of fs.readFileSync(path.join(root, page), 'utf8').matchAll(/<script[^>]*type="module"[^>]*\ssrc="([^"]+)"/g)) {
    const file = src.split('?')[0].replace(/^\.\//, '');
    if (/^(dist\/|https?:)/.test(file)) continue;
    entries.set(file, [...(entries.get(file) || []), page]);
  }
}

test('every source file that a page loads is on the published sites', () => {
  assert.ok(entries.has('app.mjs'), 'Optimal Route loads app.mjs unbundled');
  const problems = [...entries].map(([file, pages]) => [pages.join(', '), missingImport(path.join(root, file))]).filter(([, chain]) => chain);
  assert.deepEqual(problems, []);
});
