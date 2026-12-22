/**
 * Every page with the shared header must load the script that runs it
 * (site.js): the menus, the project name and its save badge, Settings, theme
 * and units. A few study pages left it out, so their header had no menus and
 * the Settings button did nothing.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const rollupConfig = read('rollup.config.cjs');
const entries = new Map([...rollupConfig.matchAll(/^\s*['"]?([\w./-]+)['"]?\s*:\s*'((?:src\/)?[\w./-]+\.m?js)'/gm)]
  .map(([, name, source]) => [name, source]));

const sourceOf = (page, src) => {
  const file = path.posix.normalize(src.split('?')[0]);
  if (file.startsWith('dist/vendor/')) return null;
  if (file.startsWith('dist/')) {
    const name = file.slice('dist/'.length).replace(/\.js$/, '');
    assert.ok(entries.has(name), `${page}: no build entry for ${file}`);
    return entries.get(name);
  }
  return file;
};

const importsOf = new Map();
function importsIn(file) {
  if (!importsOf.has(file)) {
    const code = fs.existsSync(path.join(root, file)) ? read(file) : '';
    const found = [...code.matchAll(/^\s*(?:import|export)\s+(?:[^'"()]*?\sfrom\s*)?['"](\.[^'"]+)['"]/gm)]
      .map(([, target]) => path.posix.normalize(path.posix.join(path.posix.dirname(file), target.split('?')[0])));
    importsOf.set(file, found);
  }
  return importsOf.get(file);
}

function reaches(start, target) {
  const seen = new Set();
  const queue = [...start];
  while (queue.length) {
    const file = queue.pop();
    if (file === target) return true;
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...importsIn(file));
  }
  return false;
}

const shellPages = fs.readdirSync(root).filter(file => file.endsWith('.html') && read(file).includes('id="settings-btn"'));
assert.ok(shellPages.length > 60, `found the pages with the shared header (${shellPages.length})`);

const missing = shellPages.filter(page => {
  const scripts = [...read(page).matchAll(/<script[^>]*\ssrc="([^"]+)"/g)]
    .map(([, src]) => src)
    .filter(src => !/^https?:/.test(src))
    .map(src => sourceOf(page, src))
    .filter(Boolean);
  return !reaches(scripts, 'site.js');
});
assert.deepEqual(missing, [], 'pages whose header has no script to run it');
console.log(`  ✓ all ${shellPages.length} pages with the shared header load its script`);
