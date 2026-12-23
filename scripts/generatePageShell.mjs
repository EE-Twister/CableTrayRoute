// Write the shared page shell (top navigation + settings menu) into every page
// from src/pageShell/pageShellTemplate.mjs. A page opts in with
//
//   <!-- page-shell -->                    default shell
//   <!-- page-shell {"units": false} -->   shell options as JSON
//   ...generated markup...
//   <!-- /page-shell -->
//
// Page-specific markup inside the region is kept verbatim when wrapped in
// <!-- page-shell:nav-extra --> ... <!-- /page-shell:nav-extra --> (start of the
// nav bar) or <!-- page-shell:settings-extra --> ... <!-- /page-shell:settings-extra -->
// (end of the settings menu).
//
// Two more regions come from src/components/pageHelpContent.mjs:
//
//   <!-- page-help --> ... <!-- /page-help -->            three lines of help for this page
//   <!-- page-help {"hidden": true} --> ...               the same, for Site Help only
//   <!-- page-help-index --> ... <!-- /page-help-index -->  the lines of every page (help.html)
//
// Usage: node scripts/generatePageShell.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NAV_ROUTES } from '../src/components/navRoutes.js';
import {
  PAGE_SHELL_OPTION_TYPES, renderHelpIndex, renderPageHelp, renderPageShell
} from '../src/pageShell/pageShellTemplate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const START = /^([ \t]*)<!-- page-shell(?:\s+(\{.*\}))?\s*-->\s*$/;
const END = /^[ \t]*<!-- \/page-shell -->\s*$/;
const HELP_START = /^([ \t]*)<!-- (page-help(?:-index)?)(?:\s+(\{.*\}))?\s*-->\s*$/;

function validateOptions(options, page) {
  for (const [key, value] of Object.entries(options)) {
    const type = PAGE_SHELL_OPTION_TYPES[key];
    if (!type) throw new Error(`${page}: unknown page-shell option "${key}"`);
    const ok = Array.isArray(type) ? type.includes(value) : typeof value === type;
    if (!ok) throw new Error(`${page}: page-shell option "${key}" has an invalid value ${JSON.stringify(value)}`);
  }
}

function extractSlot(lines, name) {
  const open = lines.findIndex(line => line.trim() === `<!-- page-shell:${name} -->`);
  if (open < 0) return '';
  const close = lines.findIndex((line, index) => index > open && line.trim() === `<!-- /page-shell:${name} -->`);
  if (close < 0) throw new Error(`unterminated page-shell:${name} slot`);
  return lines.slice(open, close + 1).join('\n');
}

/** Rewrite the help regions of one document. */
function renderHelpRegions(lines, page) {
  const out = [];
  for (let index = 0; index < lines.length; index += 1) {
    out.push(lines[index]);
    const start = lines[index].match(HELP_START);
    if (!start) continue;
    const [, indent, name, options] = start;
    const end = lines.findIndex((line, at) => at > index && line.trim() === `<!-- /${name} -->`);
    if (end < 0) throw new Error(`${page}: <!-- ${name} --> without <!-- /${name} -->`);
    out.push(...(name === 'page-help'
      ? renderPageHelp(page, options ? JSON.parse(options) : {}, indent)
      : renderHelpIndex(NAV_ROUTES, indent)));
    index = end - 1;
  }
  return out;
}

/**
 * Rewrite every page-shell and page-help region in one HTML document.
 * @param {string} html
 * @param {string} [page] for error messages
 * @returns {{ html: string, regions: number }}
 */
export function renderPageFile(html, page = 'page') {
  const nl = html.includes('\r\n') ? '\r\n' : '\n';
  const lines = html.split(/\r?\n/);
  const out = [];
  let regions = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const start = lines[index].match(START);
    if (!start) {
      out.push(lines[index]);
      continue;
    }
    const end = lines.findIndex((line, at) => at > index && END.test(line));
    if (end < 0) throw new Error(`${page}: <!-- page-shell --> without <!-- /page-shell -->`);
    const options = start[2] ? JSON.parse(start[2]) : {};
    validateOptions(options, page);
    const body = lines.slice(index + 1, end);
    const extras = { nav: extractSlot(body, 'nav-extra'), settings: extractSlot(body, 'settings-extra') };
    out.push(lines[index], ...renderPageShell(options, extras, start[1]).flatMap(line => line.split('\n')), lines[end]);
    regions += 1;
    index = end;
  }
  return { html: renderHelpRegions(out, page).join(nl), regions };
}

/** Pages (root *.html) and whether each one's shell is current. */
export function checkPages() {
  const results = [];
  for (const page of fs.readdirSync(root).filter(name => name.endsWith('.html')).sort()) {
    const html = fs.readFileSync(path.join(root, page), 'utf8');
    const rendered = renderPageFile(html, page);
    results.push({ page, regions: rendered.regions, current: rendered.html === html, html: rendered.html });
  }
  return results;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check');
  const results = checkPages();
  const stale = results.filter(result => !result.current);
  if (check) {
    if (stale.length) {
      console.error(`[page-shell] ${stale.length} page(s) differ from src/pageShell/pageShellTemplate.mjs: ${stale.map(result => result.page).join(', ')}`);
      console.error('[page-shell] Run node scripts/generatePageShell.mjs to rewrite them.');
      process.exit(1);
    }
    console.log(`[page-shell] ${results.filter(result => result.regions).length} pages match the shared shell.`);
  } else {
    stale.forEach(result => fs.writeFileSync(path.join(root, result.page), result.html));
    console.log(`[page-shell] Rewrote ${stale.length} page(s); ${results.filter(result => result.regions).length} pages use the shared shell.`);
  }
}
