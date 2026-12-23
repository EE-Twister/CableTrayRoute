/** Substation Layout hands its grid outline to Ground Grid, so that nobody types the two sizes again. */
import assert from 'node:assert/strict';
import { gridLink, outlineFromLink, takeOutlineFromLink } from '../src/gridFromLink.mjs';
import { openPage } from './helpers/calculatorPage.mjs';

const link = gridLink({ lengthFt: 175.04, widthFt: 158 });
assert.equal(link, 'groundgrid.html?gridLengthFt=175&gridWidthFt=158');
assert.deepEqual(outlineFromLink(link.split('.html')[1]), { lengthFt: 175, widthFt: 158 });
for (const search of ['', '?gridLengthFt=175', '?gridLengthFt=abc&gridWidthFt=5', '?gridLengthFt=-5&gridWidthFt=5', '?gridLengthFt=1e9&gridWidthFt=5']) assert.equal(outlineFromLink(search), null, search);

const page = await openPage('groundgrid.html', 'src/gridFromLinkBoot.js', { registry: false });
takeOutlineFromLink(page.document, '?gridLengthFt=175&gridWidthFt=158');
assert.deepEqual(['grid-lx', 'grid-ly'].map(id => page.document.getElementById(id).value), ['175', '158']);
assert.match(page.document.querySelector('main').textContent, /outline from Substation Layout/);
console.log('✓ the outline of the yard reaches Ground Grid');
