/**
 * cabletrayroute.com serves battery.html at /battery. Pages compared the address with "battery.html",
 * so the "Inputs changed" notice, the export guard, the breadcrumb and the menu mark did nothing there.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pageFileName } from '../src/utils/pageName.js';
import { getStudyLifecycleRoute } from '../src/components/studyLifecycleRegistry.js';
import { getResultScopes } from '../src/components/resultFreshnessRegistry.js';
import { NAV_ROUTES } from '../src/components/navRoutes.js';

test('a page has one name, with or without .html in its address', () => {
  assert.equal(pageFileName('/battery'), 'battery.html');
  assert.equal(pageFileName('/CableTrayRoute/battery.html'), 'battery.html');
  assert.equal(pageFileName('/loadFlow'), 'loadFlow.html');
  assert.equal(pageFileName('/'), 'index.html');
  assert.equal(pageFileName('/CableTrayRoute/'), 'index.html');
  assert.equal(pageFileName(''), 'index.html');
  assert.ok(getStudyLifecycleRoute(pageFileName('/dcshortcircuit')));
  assert.ok(getResultScopes(pageFileName('/dcshortcircuit')).length);
  for (const { href } of NAV_ROUTES) assert.equal(pageFileName(`/${href.replace(/\.html$/, '')}`), href);
});

test('no page reads its own name from the address itself', () => {
  const files = ['site.js', ...fs.readdirSync(new URL('../src', import.meta.url), { recursive: true })
    .map(file => `src/${String(file).replaceAll('\\', '/')}`).filter(file => /\.m?js$/.test(file) && file !== 'src/utils/pageName.js')];
  const own = files.filter(file => /pathname[^;\n]*\.split\('\/'\)\.pop\(\)/.test(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')));
  assert.deepEqual(own, []);
});
