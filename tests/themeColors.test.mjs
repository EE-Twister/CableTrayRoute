import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  countCssColors, countHtmlColors, countScriptColors, findNewColors, measure, readAllowances
} from '../scripts/checkThemeColors.mjs';

test('no page gains a fixed text or background color', () => {
  assert.deepEqual(findNewColors(measure(), readAllowances()), []);
});

test('every file that may hold fixed colors says why', () => {
  for (const [file, { count, reason }] of Object.entries(readAllowances())) {
    assert.ok(count > 0, file);
    assert.match(reason, /^[A-Z].{20,}\.$/, file);
  }
});

test('a new page may hold none', () => {
  const [problem] = findNewColors({ 'newpage.html': 1 }, {});
  assert.match(problem, /^newpage\.html has 1 fixed colors and may have 0\. Use a token/);
});

test('counts fixed colors in stylesheets, and leaves tokens, fallbacks, borders and print alone', () => {
  assert.equal(countCssColors('.a { color: #333; background: white; border: 1px solid #ccc; }'), 2);
  assert.equal(countCssColors('.a { color: var(--color-text, #333); background: color-mix(in srgb, var(--a, #fff) 8%, var(--b)); }'), 0);
  assert.equal(countCssColors('@media print { .a { color: #000; } } .b { fill: rgb(0 0 0); }'), 1);
  assert.equal(countCssColors('.white-box { background-color: transparent; }'), 0);
});

test('counts fixed colors in pages and in scripts', () => {
  assert.equal(countHtmlColors('<style>.a{color:#111}</style><p style="background:#fff3cd">x</p><text fill="#000">1</text>'), 3);
  assert.equal(countHtmlColors('<p style="color:var(--color-text)">x</p>'), 0);
  assert.equal(countScriptColors("// was '#444'\nline.setAttribute('fill', '#333');"), 1);
  assert.equal(countScriptColors("location.hash = '#results'; el.style.color = 'var(--color-text, #333)';"), 0);
});
