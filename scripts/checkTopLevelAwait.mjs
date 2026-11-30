// Fail the build when a page bundle in dist/ awaits at module top level.
//
// A bundle is one ES module. If any code in it awaits at top level, every
// statement after that point runs only after the awaited work settles, which
// can be after DOMContentLoaded has fired. The shared shell in site.js
// registers its navigation, sample guide and project links on
// DOMContentLoaded, so those listeners then never run. Unbundled modules hid
// this because sibling modules kept evaluating; bundling One-Line exposed it.
//
// Usage: node scripts/checkTopLevelAwait.mjs [distDirectory]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAst } from 'rollup/parseAst';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

/**
 * Character offsets of `await` expressions and `for await` loops that are not
 * inside any function, i.e. that run while the module itself evaluates.
 * Awaits in the body of an `if` whose condition tests `process` are skipped:
 * those are Node-only branches (reading data files in tests) that a browser
 * never enters, so they never delay a page.
 * @param {string} code
 * @returns {number[]}
 */
export function findTopLevelAwaits(code) {
  const ast = parseAst(code);
  const found = [];
  const visit = node => {
    if (!node || typeof node.type !== 'string') return;
    if (FUNCTION_TYPES.has(node.type)) return;
    if (node.type === 'IfStatement' && code.slice(node.test.start, node.test.end).includes('process')) {
      visit(node.test);
      visit(node.alternate);
      return;
    }
    if (node.type === 'AwaitExpression' || (node.type === 'ForOfStatement' && node.await)) found.push(node.start);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object' && typeof value.type === 'string') visit(value);
    }
  };
  ast.body.forEach(visit);
  return found;
}

/**
 * @param {string} [distDirectory]
 * @returns {{ file: string, offsets: number[] }[]}
 */
export function inspectTopLevelAwaits(distDirectory = path.join(root, 'dist')) {
  // Only unfingerprinted page bundles; fingerprinted copies are byte-identical.
  const files = fs.readdirSync(distDirectory)
    .filter(file => file.endsWith('.js') && !/\.[0-9a-f]{12}\.js$/.test(file));
  return files
    .map(file => ({ file, offsets: findTopLevelAwaits(fs.readFileSync(path.join(distDirectory, file), 'utf8')) }))
    .filter(result => result.offsets.length);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const failures = inspectTopLevelAwaits(process.argv[2] ? path.resolve(process.argv[2]) : undefined);
  if (failures.length) {
    failures.forEach(({ file, offsets }) => {
      console.error(`[top-level-await] dist/${file}: top-level await at offset ${offsets.join(', ')}`);
    });
    console.error('[top-level-await] Page bundles must not await at module top level; load the data lazily or import it statically.');
    process.exit(1);
  }
  console.log('[top-level-await] No page bundle awaits at module top level.');
}
