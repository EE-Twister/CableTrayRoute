/**
 * One name per page (UI/UX review, "Names"): 57 of 91 menu names differed from the title on
 * the page. The names live in src/components/navRoutes.js. This fails when a page's menu name,
 * <h1> or browser tab differ, or when a list of pages still shows an old name.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { NAV_ROUTES, SITE_NAME, groupRoutes, pageName, routePlace } from '../src/components/navRoutes.js';
import { SAMPLE_PAGE_LABELS } from '../analysis/sampleGallery.mjs';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&#\d+;|&[lr]arr;|[←→]/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const htmlPages = readdirSync(root).filter(file => file.endsWith('.html')).sort();
const byHref = new Map(NAV_ROUTES.map(route => [route.href, route]));

/** Pages a user reaches only through sign-in, an error, no connection or the old address of a page that moved. */
const NOT_IN_MENU = ['404.html', '500.html', 'forgot-password.html', 'loadcombinations.html', 'login.html', 'offline.html', 'oidc-relay.html', 'reset-password.html', 'seismicwindcombined.html'];

describe('page names', () => {
  it('has every page in the menu', () => {
    assert.deepEqual(htmlPages.filter(page => !byHref.has(page)), NOT_IN_MENU);
    assert.deepEqual(NAV_ROUTES.filter(route => !htmlPages.includes(route.href)).map(route => route.href), []);
    assert.equal(new Set(NAV_ROUTES.map(route => route.label)).size, NAV_ROUTES.length, 'two pages share a name');
  });

  for (const route of NAV_ROUTES) {
    it(`${route.href} is called "${pageName(route)}" in its heading and its tab`, () => {
      const html = read(route.href);
      const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map(match => text(match[1]));
      assert.deepEqual(headings, [pageName(route)]);
      const tab = text(html.match(/<title>([^<]*)<\/title>/)[1]);
      assert.equal(tab, route.href === 'index.html' ? SITE_NAME : `${route.label} — ${SITE_NAME}`);
      const printed = html.match(/<body[^>]*\sdata-report-title="([^"]*)"/)?.[1];
      if (printed) assert.equal(text(printed), route.label);
    });
  }

  it('uses no old name in a link to the page', () => {
    const stale = [...htmlPages, 'docs/index.html', 'docs/quickstart.html', 'docs/tutorial.html'].flatMap(page =>
      [...read(page).matchAll(/<a\b[^>]*href="(?:\.\.\/)?([\w-]+\.html)[^"]*"[^>]*>([\s\S]*?)<\/a>/g)]
        .filter(([, href, label]) => byHref.get(href)?.formerly?.includes(text(label).replace(/^[^\w]+/, '')))
        .map(([, href, label]) => `${page}: "${text(label)}" for ${href}`));
    assert.deepEqual(stale, []);
  });

  it('names the pages the same in the sample gallery, app shortcuts and sitemap', () => {
    for (const [href, label] of Object.entries(SAMPLE_PAGE_LABELS)) assert.equal(label, byHref.get(href).label, href);
    for (const shortcut of JSON.parse(read('manifest.json')).shortcuts) {
      assert.equal(shortcut.name, byHref.get(shortcut.url.replace('./', '')).label);
    }
    const sitemap = read('sitemap.xml');
    const missing = NAV_ROUTES.filter(route => route.href !== 'index.html' && !route.adminOnly && !sitemap.includes(`/${route.href}<`));
    assert.deepEqual(missing.map(route => route.href), []);
  });
});

describe('menu groups', () => {
  it('puts every page of a section in exactly one group', () => {
    for (const section of ['Workflow', 'Studies', 'Library', 'Support']) {
      const grouped = groupRoutes(section, NAV_ROUTES).flatMap(group => group.routes);
      assert.equal(grouped.length, NAV_ROUTES.filter(route => route.section === section).length, section);
    }
    assert.deepEqual(groupRoutes('Library', NAV_ROUTES).length, 1);
    assert.equal(routePlace(byHref.get('designsynthesis.html')), 'Workflow › Planning');
  });
});
