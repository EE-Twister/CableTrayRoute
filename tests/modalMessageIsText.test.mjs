/**
 * openModal's `message` and showAlertModal's second argument are shown as text, so markup in them reaches the
 * user as tags. The Voltage Drop Study's "Apply Recommendations" question and every Heat Trace Sizing notice
 * did that. A dialog with paragraphs
 * or lists uses `render: renderModalHtml(...)` or showModal.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../', import.meta.url);
const sources = dir => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap(entry => {
  if (entry.isDirectory()) return dir ? sources(`${dir}${entry.name}/`) : [];
  return /\.m?js$/.test(entry.name) ? [`${dir}${entry.name}`] : [];
});

/** The arguments of the call that opens at `start`, up to its closing bracket. */
function callText(text, start) {
  let depth = 1;
  let end = start;
  for (; depth > 0 && end < text.length; end += 1) depth += { '(': 1, ')': -1 }[text[end]] || 0;
  return text.slice(start, end);
}

describe('dialog messages', () => {
  it('hold no markup, because they are shown as text', () => {
    const faults = ['', 'src/', 'analysis/', 'studies/'].flatMap(sources).flatMap(file => {
      const text = readFileSync(new URL(file, root), 'utf8');
      // A page's own showModal that passes on to showAlertModal shows text as well.
      const alertCall = /\bshowModal\s*=[^;]*showAlertModal/.test(text) ? /\bshow(?:Alert)?Modal\(/g : /\bshowAlertModal\(/g;
      const alerts = [...text.matchAll(alertCall)].map(match => callText(text, match.index + match[0].length));
      const messages = [...text.matchAll(/\bmessage\s*:\s*[`'"][^`'"]*/g)].map(match => match[0]);
      return [...alerts, ...messages].filter(part => /<\/?(?:p|ul|ol|li|br|strong|em|div)\b/.test(part)).map(part => `${file}: ${part.slice(0, 80)}`);
    });
    assert.deepEqual(faults, []);
  });
});
