/**
 * The HTML that a script writes, read from its source: every template literal with a tag in it, with the
 * templates inside its ${...} put in place. A value becomes "x", and a class or a style that is chosen from
 * several words gets all of them or the first. Good enough to see which element stands in which.
 * Used by tests/themeOnPages.test.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';

/** The scripts that a page's own scripts load, with themselves. */
export function scriptsOf(root, entries) {
  const seen = new Set();
  const todo = entries.map(entry => path.join(root, entry));
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file) || !/\.m?js$/.test(file) || !fs.existsSync(file)) continue;
    seen.add(file);
    for (const [, name] of fs.readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"\n]+)['"]/g)) todo.push(path.resolve(path.dirname(file), name.split('?')[0]));
  }
  return [...seen];
}

const inTag = text => text.lastIndexOf('<') > text.lastIndexOf('>');

function valueInPlace(before, parts) {
  const words = parts.map(part => part.text);
  if (!inTag(before)) return parts.filter(part => part.template || part.text.includes('<')).map(part => part.text).join('') || 'x';
  const [, attribute] = before.match(/([\w-]+)=["'][^"']*$/) || [];
  if (attribute === 'class') return words.filter(text => /^[\s\w-]*$/.test(text)).join(' ') || 'x';
  if (attribute === 'style') return parts.find(part => !part.template && part.text)?.text || '';
  return attribute ? 'x' : '';
}

/** Every piece of HTML in a script's source. */
export function markupIn(source) {
  const found = [];
  let at = 0;
  const quoted = quote => {
    let text = '';
    for (at += 1; at < source.length && source[at] !== quote && source[at] !== '\n'; at += 1) {
      if (source[at] === '\\') at += 1;
      text += source[at];
    }
    at += 1;
    return text;
  };
  const template = () => {
    let text = '';
    for (at += 1; at < source.length && source[at] !== '`';) {
      if (source[at] === '\\') { text += source[at + 1]; at += 2; } else if (source[at] === '$' && source[at + 1] === '{') { at += 2; text += expression(text); } else { text += source[at]; at += 1; }
    }
    at += 1;
    return text;
  };
  const expression = before => {
    const parts = [];
    for (let depth = 1; at < source.length;) {
      const mark = source[at];
      if (mark === '`') parts.push({ text: template(), template: true });
      else if (mark === "'" || mark === '"') parts.push({ text: quoted(mark) });
      else {
        depth += (mark === '{') - (mark === '}');
        at += 1;
        if (!depth) break;
      }
    }
    return valueInPlace(before, parts);
  };
  while (at < source.length) {
    if (source.startsWith('//', at)) at = (source.indexOf('\n', at) + 1) || source.length;
    else if (source.startsWith('/*', at)) at = (source.indexOf('*/', at) + 2) || source.length;
    else if (source[at] === '`') { const text = template(); if (/<\w/.test(text)) found.push(text); } else if (source[at] === "'" || source[at] === '"') { const text = quoted(source[at]); if (/<\w[^>]*\bclass=/.test(text)) found.push(text); } else at += 1;
  }
  return found;
}
