// Pages must not carry inline script or inline event handlers, so the Content
// Security Policy can drop 'unsafe-inline' from script-src (plan item H1).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Inline module blocks still to be moved into their page bundles.
const PENDING_INLINE_MODULES = new Set(['harmonics.html', 'library.html']);

const SOURCE_DIRS = ['.', 'src', 'analysis', 'reports', 'utils', 'exporters', 'studies', 'validation', 'components'];
// A tag (possibly spanning lines) with an on*= attribute.
const HANDLER_ATTR = /<[a-z][^<>]*\son[a-z]+\s*=\s*["']/gi;

function handlerLines(text) {
  return [...text.matchAll(HANDLER_ATTR)].map(match => text.slice(0, match.index + match[0].length).split(/\r?\n/).length);
}

function htmlPages() {
  return fs.readdirSync(root).filter(name => name.endsWith('.html')).sort();
}

function sourceFiles() {
  const files = [];
  for (const dir of SOURCE_DIRS) {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) continue;
    const walk = current => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (dir !== '.') walk(full);
        } else if (/\.(?:m?js|cjs)$/.test(entry.name)) {
          files.push(full);
        }
      }
    };
    walk(abs);
  }
  return files;
}

describe('no inline script', () => {
  it('pages load script only from files (JSON-LD data blocks excepted)', () => {
    const offenders = [];
    for (const page of htmlPages()) {
      const html = fs.readFileSync(path.join(root, page), 'utf8');
      for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
        const attrs = match[1];
        if (/\ssrc\s*=/.test(attrs)) continue;
        if (/type\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
        if (PENDING_INLINE_MODULES.has(page) && /type\s*=\s*["']module["']/.test(attrs)) continue;
        offenders.push(`${page}: <script${attrs}>`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  it('pages have no inline event handler attributes', () => {
    const offenders = [];
    for (const page of htmlPages()) {
      handlerLines(fs.readFileSync(path.join(root, page), 'utf8')).forEach(line => offenders.push(`${page}:${line}`));
    }
    assert.deepEqual(offenders, []);
  });

  it('generated markup has no inline event handler attributes', () => {
    const offenders = [];
    for (const file of sourceFiles()) {
      handlerLines(fs.readFileSync(file, 'utf8')).forEach(line => offenders.push(`${path.relative(root, file)}:${line}`));
    }
    assert.deepEqual(offenders, []);
  });
});
