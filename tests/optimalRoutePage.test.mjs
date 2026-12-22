import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildCableTableMarkup, buildManualTrayTableMarkup } from '../src/routing/manualEntryView.mjs';
import { escapeAttr } from '../src/htmlSafety.mjs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const html = read('optimalRoute.html');
const page = read('app.mjs');

/** Inputs with no aria-label, no label for them and no label around them. */
function unlabelled(markup) {
  return [...markup.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)].filter(match => {
    const id = match[0].match(/\bid="([^"]+)"/)?.[1];
    const before = markup.slice(0, match.index);
    return !/aria-label="[^"]+"/.test(match[0])
      && !(id && markup.includes(`for="${id}"`))
      && before.lastIndexOf('<label') <= before.lastIndexOf('</label>');
  }).map(match => match[0]);
}

test('every control on Optimal Route has a name (A3)', () => {
  // The project import input is hidden page chrome opened by a named button.
  assert.deepEqual(unlabelled(html).filter(tag => !tag.includes('import-project-input')), []);
});

test('every control in the tray and cable tables says which row and column it is (A3)', () => {
  const trays = buildManualTrayTableMarkup([{ tray_id: 'T"1', start_x: 0 }], { shapeCodes: ['STR'], escapeAttr });
  const cables = buildCableTableMarkup([{ name: 'C1', start: [0, 0, 0], end: [1, 1, 1] }], { escapeAttr });
  assert.deepEqual(unlabelled(trays), []);
  assert.deepEqual(unlabelled(cables), []);
  assert.match(trays, /aria-label="T&quot;1 start X \(ft\)"/);
  assert.match(cables, /aria-label="C1 end Z \(ft\)"/);
});

test('progress is named and the outcome is announced (A3)', () => {
  assert.match(html, /<div id="progress-bar" role="progressbar" aria-label="Routing progress"/);
  assert.match(html, /<div id="routing-announcement"[^>]*aria-live="polite"/);
  assert.match(page, /announceRouting\(routingOutcomeText\(/);
});

test('the page has the notice it shows when inputs change after a run (121)', () => {
  assert.match(html, /<div id="route-results-stale"[^>]*role="status" hidden>/);
  assert.match(page, /getElementById\('route-results-stale'\)/);
});

test('inputs name their unit, because the unit setting only changes results (LR-ROUTE-METRIC)', () => {
  const trays = buildManualTrayTableMarkup([], { escapeAttr });
  ['Start (X,Y,Z) (ft)', 'End (X,Y,Z) (ft)', 'Width (in)', 'Height (in)', 'Current Fill (in²)'].forEach(header => assert.ok(trays.includes(`>${header}<`), header));
  const cables = buildCableTableMarkup([], { escapeAttr });
  ['Start (X,Y,Z) (ft)', 'End (X,Y,Z) (ft)'].forEach(header => assert.ok(cables.includes(`>${header}<`), header));
  assert.match(html, /id="route-units-note"[^>]*hidden/);
});

test('header buttons keep their size on narrow screens, so none covers another (LAYOUT-ROUTE-500)', () => {
  const css = read('src/styles/navigation.css');
  const narrow = css.slice(css.indexOf('.top-nav > .nav-toggle,'));
  const rule = selector => narrow.slice(narrow.indexOf(`${selector} {`)).split('}')[0];
  assert.match(rule('.top-nav .nav-actions'), /flex-shrink: 0/);
  assert.match(rule('.project-actions-control'), /flex-shrink: 0/);
  assert.match(rule('.top-nav .nav-brand'), /flex-shrink: 1/);
});
