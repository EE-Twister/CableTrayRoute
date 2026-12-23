/** Guides written in Markdown open as a page. Before: 15 pages linked to them as raw text. */
import fs from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MiniDocument } from './helpers/miniDom.mjs';
import { headingId, renderMarkdown } from '../docs/markdown.mjs';
import { guideFile } from '../docs/guide.mjs';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), 'utf8');
const pages = [...fs.readdirSync(root).filter(name => name.endsWith('.html')),
  ...fs.readdirSync(new URL('docs/', root)).filter(name => name.endsWith('.html')).map(name => `docs/${name}`)];

describe('links to guides', () => {
  it('never open a Markdown file as raw text', () => {
    const raw = pages.concat('docs/docs.js').filter(page => /href(?:=|: )"(?!https?:)[^"]*\.md\b/.test(read(page)));
    assert.deepEqual(raw, []);
  });

  it('name a guide that exists, and a heading in it', () => {
    let links = 0;
    for (const page of pages.concat('docs/docs.js')) {
      for (const [, name, anchor] of read(page).matchAll(/guide\.html\?doc=([\w.-]+)(?:#([\w-]+))?/g)) {
        links += 1;
        const file = new URL(guideFile(`?doc=${name}`), new URL('docs/', root));
        assert.ok(fs.existsSync(file), `${page}: ${name}`);
        if (anchor) assert.match(renderMarkdown(fs.readFileSync(file, 'utf8')), new RegExp(`id="${anchor}"`), `${page}: ${name}#${anchor}`);
      }
    }
    assert.ok(links > 20);
  });

  it('refuse a file outside the folder', () => {
    assert.equal(guideFile('?doc=battery-sizing'), 'battery-sizing.md');
    assert.equal(guideFile('?doc=README'), '../README.md');
    for (const name of ['', '../server', '%2e%2e/x', '//evil.test/x', 'a..b', 'https://evil.test/x']) assert.equal(guideFile(`?doc=${name}`), '', name);
  });
});

describe('Markdown reader', () => {
  it('shows headings, lists, tables, code and links', () => {
    const html = renderMarkdown([
      '# Battery `kWh` sizing', '', 'Use **IEEE 485** and *IEEE 1115*,', 'see [the page](battery-sizing.md#steps).', '',
      '- one', '  more of one', '  1. inner', '- two', '', '| Load | kW |', '|---|---:|', '| A \\| B | 5 |', '', '```js', 'if (a < b) {}', '```', '', '> note', '', '---'
    ].join('\n'));
    assert.equal(html, [
      '<h1 id="battery-kwh-sizing">Battery <code>kWh</code> sizing</h1>',
      '<p>Use <strong>IEEE 485</strong> and <em>IEEE 1115</em>, see <a href="guide.html?doc=battery-sizing#steps">the page</a>.</p>',
      '<ul><li>one more of one<ol><li>inner</li></ol></li><li>two</li></ul>',
      '<table><thead><tr><th scope="col">Load</th><th scope="col">kW</th></tr></thead><tbody><tr><td>A | B</td><td>5</td></tr></tbody></table>',
      '<pre><code>if (a &lt; b) {}</code></pre>',
      '<blockquote><p>note</p></blockquote>',
      '<hr>'
    ].join('\n'));
    assert.equal(headingId('2. How it works: P & Q'), '2-how-it-works-p-q');
  });

  it('never lets a guide add markup or script', () => {
    const html = renderMarkdown('<script>x()</script> <img src=x onerror=y> [a](javascript:alert(1)) ![b"onload="z](p.png) `<b>`');
    assert.doesNotMatch(html, /<script|<img src=x|href="javascript|"onload/);
    assert.match(html, /&lt;script&gt;/);
  });

  it('reads every guide in the folder to its end', () => {
    for (const name of fs.readdirSync(new URL('docs/', root)).filter(file => file.endsWith('.md'))) {
      const markdown = read(`docs/${name}`);
      const document = new MiniDocument(`<main>${renderMarkdown(markdown)}</main>`);
      const headings = markdown.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').split('\n').filter(line => /^#{1,6}\s/.test(line)).length;
      assert.equal(document.querySelectorAll('h1, h2, h3, h4, h5, h6').length, headings, name);
    }
  });
});
