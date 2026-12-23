/**
 * Tray Fill's Expand view put cable tags into the page as HTML, so a tag in an
 * imported file could run script in the browser of whoever expanded the tray.
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expandedCableLabel } from '../src/tray-fill/expandedCableLabel.mjs';
import { buildPrintMarkup } from '../analysis/tcc/reportMarkupModel.mjs';
import { buildLabelSheetHtml } from '../reports/arcFlashReport.mjs';

const EVIL = '<img src=x onerror=alert(1)>';
const SAFE = '&lt;img src=x onerror=alert(1)&gt;';

it('shows a cable tag, type and size as text in the Expand view', () => {
  const cable = { tag: EVIL, cableType: EVIL, count: 3, size: EVIL, OD: 1.25, weight: 2 };
  const markup = expandedCableLabel(cable, { x: 100, y: 50, r: 100 });
  assert.ok(!markup.includes('<img'));
  assert.equal(markup.split(SAFE).length - 1, 3);
  // Radius 100 px gives 15 px text in lines 16.5 px apart; the third of the five lines is at the center.
  assert.match(markup, /y="17.00" font-size="15px"/);
  assert.match(markup, /y="50.00"[^>]*>3C &lt;img/);
  assert.match(markup, /OD:1.25″/);
});

it('writes nothing in the place of a count or a size that nobody entered', () => {
  const markup = expandedCableLabel({ tag: 'C-1', cableType: 'Power', count: undefined, size: '', OD: 1 }, { x: 100, y: 50, r: 100 });
  assert.doesNotMatch(markup, /undefined/);
  assert.match(markup, />No size</);
});

it('keeps names out of the markup of the print windows', () => {
  assert.ok(!buildPrintMarkup('<svg></svg>', EVIL, EVIL).includes('<img'));
  assert.ok(!buildLabelSheetHtml({ [EVIL]: { equipmentTag: EVIL } }, EVIL).includes('<img'));
});

it('writes no schedule text into Tray Fill or Conduit Fill drawings without escaping it', () => {
  for (const file of ['tray-fill/largePicture.mjs', 'conduit-fill/largePicture.mjs']) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    const raw = [...source.matchAll(/<(?:text|title)\b[^<\n]*?>[^<\n]*\$\{(?!escapeHtml)([^}]*)\}/g)].map(match => match[1]);
    // Numbers, the cable marker (an index) and `label`, escaped where it is made.
    assert.deepEqual(raw.filter(value => !/toFixed|^marker$|^label$/.test(value)), []);
  }
});
