#!/usr/bin/env node
/**
 * Page code takes its colors from the tokens in src/styles/tokens.css, so that text can be read in the
 * light, dark and high contrast themes. This check fails when a file gains a hard-coded color:
 *
 *   CSS and <style> blocks   color, background, background-color and fill
 *   style="..." and SVG      the same properties and attributes in pages
 *   JavaScript               any color written as a hex value or as rgb()
 *
 * A fallback, as in var(--color-text, #0f172a), is not a hard-coded color. Print rules are not checked:
 * paper is white in every theme.
 *
 * Files that need fixed colors are in themeColorAllowances.json, each with a reason and the number it may
 * hold. Run with --update after a change that lowers a number; raise one only for a drawing that carries
 * its own background, an export or a print.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWANCES = path.join(ROOT, 'scripts', 'themeColorAllowances.json');
const SKIP_DIRECTORIES = new Set([
  'dist', 'node_modules', 'tests', 'playwright-tests', 'scripts', 'server', 'data', 'examples', 'reviews',
  'coverage', 'vendor', 'bin', 'benchmarks', 'icons', 'test-results', 'playwright-report'
]);
const SKIP_FILES = new Set(['src/styles/tokens.css', 'src/styles/print.css']);

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/;
const LITERAL = new RegExp(`${HEX.source}|\\brgba?\\(|\\bhsla?\\(`, 'g');
const NAMED = /(?<![\w-])(?:white|black|red|green|yellow|orange|gr[ae]y|crimson)(?![\w-])/;

const withoutComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');

/** Remove var(--name, fallback), innermost first. */
export function withoutFallbacks(text) {
  let previous;
  let next = text;
  do {
    previous = next;
    next = previous.replace(/var\(\s*--[\w-]+\s*(?:,[^()]*(?:\([^()]*\)[^()]*)*)?\)/g, 'token');
  } while (next !== previous);
  return next;
}

/** Remove whole @media print blocks. */
function withoutPrint(css) {
  let out = css;
  for (;;) {
    const start = out.search(/@media[^{]*\bprint\b[^{]*\{/);
    if (start < 0) return out;
    let depth = 0;
    let end = out.indexOf('{', start);
    do {
      if (out[end] === '{') depth += 1;
      if (out[end] === '}') depth -= 1;
      end += 1;
    } while (depth > 0 && end < out.length);
    out = out.slice(0, start) + out.slice(end);
  }
}

export function countCssColors(css) {
  const text = withoutFallbacks(withoutPrint(withoutComments(css)));
  return [...text.matchAll(/(?<![\w-])(?:color|background|background-color|fill)\s*:\s*([^;}]+)/g)]
    .filter(([, value]) => new RegExp(LITERAL.source).test(value) || NAMED.test(value)).length;
}

export function countHtmlColors(html) {
  const text = withoutComments(html).replace(/<script[\s\S]*?<\/script>/g, '');
  const blocks = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(match => match[1]);
  const inline = [...text.matchAll(/\sstyle="([^"]*)"/g)].map(match => match[1]);
  const fills = [...text.matchAll(/\sfill="([^"]*)"/g)]
    .filter(([, value]) => HEX.test(value) || NAMED.test(value)).length;
  return blocks.concat(inline).reduce((sum, css) => sum + countCssColors(css), fills);
}

export function countScriptColors(source) {
  const text = withoutFallbacks(source)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*(?:\/\/|\*).*$/gm, '');
  const literals = [...text.matchAll(/(?<=['"`:, (])#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?=['"`;, )}])|\brgba?\(\s*\d/g)].length;
  return literals;
}

export function countColors(file, source) {
  if (file.endsWith('.css')) return countCssColors(source);
  if (file.endsWith('.html')) return countHtmlColors(source);
  return countScriptColors(source);
}

function* files(directory = ROOT) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) yield* files(full);
    } else if (/\.(?:css|html|js|mjs)$/.test(entry.name) && !/\.(?:config|test|min)\.m?js$/.test(entry.name)) {
      yield path.relative(ROOT, full).split(path.sep).join('/');
    }
  }
}

export function measure() {
  const counts = {};
  for (const file of files()) {
    if (SKIP_FILES.has(file)) continue;
    const count = countColors(file, fs.readFileSync(path.join(ROOT, file), 'utf8'));
    if (count) counts[file] = count;
  }
  return counts;
}

/** One sentence for each file that holds more fixed colors than it may. */
export function findNewColors(counts, allowances) {
  return Object.entries(counts)
    .filter(([file, count]) => count > (allowances[file]?.count ?? 0))
    .map(([file, count]) => `${file} has ${count} fixed colors and may have ${allowances[file]?.count ?? 0}. `
      + 'Use a token from src/styles/tokens.css, such as var(--color-text), var(--color-surface-strong) or var(--chart-1).');
}

export const readAllowances = () => JSON.parse(fs.readFileSync(ALLOWANCES, 'utf8'));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const counts = measure();
  const allowances = fs.existsSync(ALLOWANCES) ? readAllowances() : {};
  if (process.argv.includes('--list')) {
    Object.entries(counts).sort((a, b) => b[1] - a[1]).forEach(([file, count]) => console.log(count, file));
  } else if (process.argv.includes('--update')) {
    const next = {};
    Object.keys(allowances).sort().forEach(file => {
      if (counts[file]) next[file] = { ...allowances[file], count: Math.min(allowances[file].count, counts[file]) };
    });
    fs.writeFileSync(ALLOWANCES, `${JSON.stringify(next, null, 2)}\n`);
  }
  const problems = findNewColors(counts, readAllowances());
  problems.forEach(problem => console.error(problem));
  if (problems.length) process.exitCode = 1;
  else console.log('Page colors come from the theme.');
}
