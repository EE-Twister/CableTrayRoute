// The shared page shell (plan item C2): one template, written into every page
// by scripts/generatePageShell.mjs, with no page drifting from it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkPages, renderPageFile } from '../scripts/generatePageShell.mjs';
import { renderPageShell } from '../src/pageShell/pageShellTemplate.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Sign-in and offline pages have their own minimal layout without the app shell.
const PAGES_WITHOUT_SHELL = ['forgot-password.html', 'loadcombinations.html', 'login.html', 'offline.html', 'oidc-relay.html', 'reset-password.html', 'seismicwindcombined.html'];

const ids = html => [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);

describe('shared page shell', () => {
  it('every page matches the template', () => {
    const stale = checkPages().filter(result => !result.current).map(result => result.page);
    assert.deepEqual(stale, [], 'run node scripts/generatePageShell.mjs');
  });

  it('every app page uses the shared shell, and only one copy of it', () => {
    const results = checkPages();
    const without = results.filter(result => result.regions === 0).map(result => result.page);
    assert.deepEqual(without, PAGES_WITHOUT_SHELL);
    assert.deepEqual(results.filter(result => result.regions > 1).map(result => result.page), []);
    for (const page of without) {
      const html = fs.readFileSync(path.join(root, page), 'utf8');
      assert.ok(!html.includes('class="top-nav"'), `${page} has a hand-written top nav`);
    }
  });

  it('renders the full shell by default', () => {
    const html = renderPageShell().join('\n');
    assert.deepEqual(ids(html), [
      'nav-toggle', 'nav-links', 'settings-btn', 'settings-menu', 'theme-select', 'compact-toggle', 'unit-select',
      'help-btn', 'new-project-btn', 'save-project-btn', 'load-project-btn', 'export-project-btn', 'import-project-btn', 'import-project-input'
    ]);
  });

  it('options remove controls a page does not offer', () => {
    assert.deepEqual(ids(renderPageShell({ settings: false, navToggle: false }).join('\n')), ['nav-links']);
    const html = renderPageShell({ units: false, help: false, project: 'save-load' }).join('\n');
    assert.deepEqual(ids(html).slice(4), ['theme-select', 'compact-toggle', 'save-project-btn', 'load-project-btn']);
  });

  it('keeps page-specific extras and rejects unknown options', () => {
    const page = [
      '<body>',
      '  <!-- page-shell {"units":false} -->',
      '  <!-- page-shell:settings-extra -->',
      '  <button id="page-only-btn">Page action</button>',
      '  <!-- /page-shell:settings-extra -->',
      '  <!-- /page-shell -->',
      '</body>'
    ].join('\n');
    const { html, regions } = renderPageFile(page);
    assert.equal(regions, 1);
    assert.ok(ids(html).includes('page-only-btn'));
    assert.ok(!ids(html).includes('unit-select'));
    assert.ok(html.indexOf('page-only-btn') > html.indexOf('import-project-input'), 'extras follow the shared controls');
    assert.equal(renderPageFile(html).html, html, 'rendering is idempotent');
    assert.throws(() => renderPageFile('<!-- page-shell {"colour":"red"} -->\n<!-- /page-shell -->'), /unknown page-shell option/);
  });
});
