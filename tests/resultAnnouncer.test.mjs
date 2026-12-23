/**
 * A result is read out in one line. Before: 62 pages had their whole results box as a live region, so a
 * screen reader read every heading, number and table cell after each run, and on some pages after each key.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MiniDocument, MiniEvent, MiniMutationObserver } from './helpers/miniDom.mjs';

globalThis.MutationObserver = MiniMutationObserver;
const { mountResultAnnouncer, resultLine } = await import('../src/components/resultAnnouncer.js');

const root = new URL('../', import.meta.url);
const ANSWER = `<section class="answer"><div class="answer__verdict"><span class="viz-badge"><span aria-hidden="true">✕</span> Fail</span>
  <h2 class="answer__headline">Feeder 3 drops 5.2%, over the 3% limit</h2></div><ul><li>Feeder 1 2.1%</li></ul></section>
  <table><tr><td>C-1</td><td>480 V</td></tr></table>`;
const open = (inside = '', more = '') => new MiniDocument(`<html><body><main><button id="run">Run</button><input id="length"><div id="results" aria-label="Drop results" data-say-result ${more}>${inside}</div></main></body></html>`);
const settle = (ms = 25) => new Promise(resolve => { setTimeout(resolve, ms); });

describe('the line about a result', () => {
  it('is the verdict and the headline, without the table and the hidden sign', () => {
    assert.equal(resultLine(open(ANSWER).getElementById('results')), 'Fail. Feeder 3 drops 5.2%, over the 3% limit.');
  });

  it('is the first status where there is no answer, or says that the result is new', () => {
    assert.equal(resultLine(open('<h2>Result</h2><p class="result-ok">Within limits</p><p class="result-warn">Check X</p>').getElementById('results')), 'Within limits.');
    assert.equal(resultLine(open('<table><tr><td>1</td></tr></table>').getElementById('results')), 'Drop results: updated.');
  });

  it('is a short note itself, when that is all there is', () => {
    // From intlCableSize.js. Before: "Drop results: updated.", as if there were a size.
    assert.equal(resultLine(open('<p>No size until the marked input is right.</p>').getElementById('results')), 'No size until the marked input is right.');
    assert.equal(resultLine(open('<h3>Spools</h3><p>12 of them</p>').getElementById('results')), 'Drop results: updated.');
  });

  it('is empty before a run, for a hidden or outdated result, and where an alert speaks for itself', () => {
    assert.equal(resultLine(open('<p data-no-result>Not run yet.</p>').getElementById('results')), '');
    assert.equal(resultLine(open(ANSWER, 'hidden').getElementById('results')), '');
    assert.equal(resultLine(open(ANSWER, 'data-result-outdated="true"').getElementById('results')), '');
    assert.equal(resultLine(open('<p role="alert">Enter a length.</p>').getElementById('results')), '');
  });

  it('stops at a sentence when it is long', () => {
    const long = `${'The first sentence is this long. '.repeat(5)}${'word '.repeat(60)}`;
    const line = resultLine(open(`<p class="result-warn">${long}</p>`).getElementById('results'));
    assert.ok(line.length <= 220, String(line.length));
    assert.match(line, /this long\.$/);
  });
});

describe('when it is said', () => {
  let stop = () => {};
  afterEach(() => stop());
  const start = () => {
    const document = open();
    stop = mountResultAnnouncer(document, { wait: 5 });
    const results = document.getElementById('results');
    const act = (id, type) => document.getElementById(id).dispatchEvent(new MiniEvent(type, { bubbles: true }));
    return { act, results, said: () => document.getElementById('result-said').textContent };
  };

  it('after the person did something, and not while the page opens', async () => {
    const page = start();
    page.results.innerHTML = ANSWER;
    await settle();
    assert.equal(page.said(), '');
    page.act('run', 'click');
    page.results.innerHTML = ANSWER.replace('5.2%', '4.8%');
    await settle();
    assert.equal(page.said(), 'Fail. Feeder 3 drops 4.8%, over the 3% limit.');
  });

  it('again for the same outcome after Run, but not after each key', async () => {
    const page = start();
    page.act('run', 'click');
    page.results.innerHTML = ANSWER;
    await settle();
    const first = page.said();
    page.act('length', 'input');
    page.results.innerHTML = ANSWER;
    await settle();
    assert.equal(page.said(), first);
    page.act('run', 'click');
    page.results.innerHTML = ANSWER;
    await settle();
    // A live region speaks only when its text differs, so a space that is not seen or heard is added.
    assert.equal(page.said(), `${first}\u00a0`);
  });
});

describe('the pages', () => {
  const pages = fs.readdirSync(root).filter(file => file.endsWith('.html')).map(file => [file, fs.readFileSync(new URL(file, root), 'utf8').replace(/<!--[\s\S]*?-->/g, '')]);
  const tags = html => [...html.matchAll(/<[a-z]\w*\b[^>]*>/g)].map(([tag]) => tag);

  it('never read a whole results box or a section out', () => {
    // Short parts that say one or two lines about what was just picked.
    const SHORT = ['transformer-tap-review', 'tcc-context-banner', 'tcc-pinned-detail', 'route-plot-selection-card'];
    const long = pages.flatMap(([file, html]) => tags(html).filter(tag => /aria-live="(polite|assertive)"/.test(tag))
      .filter(tag => /^<(section|aside|table|article)/.test(tag) || /id="[\w-]*(results?|output|answer|preview|canvas|panel|table|list)"/.test(tag))
      .filter(tag => !SHORT.some(id => tag.includes(`id="${id}"`)) && !/role="alert"|class="field-hint"|id="(warnings-panel|mcc-validation-list)"/.test(tag))
      .map(tag => `${file} ${tag}`));
    assert.deepEqual(long, []);
  });

  it('that mark a results box load the code that speaks for it', () => {
    const marked = pages.filter(([, html]) => html.includes('data-say-result'));
    assert.ok(marked.length > 50, String(marked.length));
    assert.match(fs.readFileSync(new URL('src/components/navigation.js', root), 'utf8'), /import '\.\/resultAnnouncer\.js';/);
    marked.forEach(([file, html]) => assert.ok(!tags(html).some(tag => tag.includes('data-say-result') && tag.includes('aria-live')), file));
  });
});
