/**
 * One look on every page. Before: the settings button was a check mark, breadcrumbs were empty on some
 * pages, Home ticked steps its own count left out, three Equipment List buttons were blank, and a page
 * drew its charts in the light colors on a dark page.
 */
import fs from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MiniDocument, MiniMutationObserver } from './helpers/miniDom.mjs';
import { NAV_ROUTES } from '../src/components/navRoutes.js';
import { renderPageShell } from '../src/pageShell/pageShellTemplate.mjs';
import { homeDesignRuleState } from '../src/homepageSummary.js';
import { chartColors, onThemeChange } from '../src/components/chartColors.mjs';

globalThis.MutationObserver = MiniMutationObserver;
const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), 'utf8');
const { fillBreadcrumb } = await import('../src/components/navigation.js');
const { renderWorkflowCards } = await import('../src/workflowStatus.js');

describe('the shell', () => {
  it('has a gear for settings and a question mark for help', () => {
    const html = renderPageShell().join('\n');
    assert.match(html, /id="settings-btn"[\s\S]*?icons\/toolbar\/settings\.svg/);
    assert.match(html, /id="help-btn"[\s\S]*?icons\/toolbar\/help\.svg/);
    for (const icon of ['settings', 'help', 'folder']) assert.ok(read(`icons/toolbar/${icon}.svg`).includes('<svg'), icon);
  });

  it('fills the breadcrumb of a page from the menu', () => {
    const document = globalThis.document = new MiniDocument('<html><body><nav aria-label="Breadcrumb"><ol class="breadcrumb-trail"></ol></nav></body></html>');
    fillBreadcrumb(NAV_ROUTES.find(route => route.href === 'battery.html'), document);
    const items = document.querySelectorAll('.breadcrumb-trail li').map(item => item.textContent.trim());
    assert.equal(items[0], 'Home');
    assert.equal(items.at(-1), 'Battery / UPS Sizing');
    assert.ok(items.length >= 3);
  });
});

describe('Home', () => {
  it('ticks the steps that its count counts', () => {
    globalThis.document = new MiniDocument(`<html><body><div class="workflow-grid">
      <a class="workflow-card" data-storage-key="equipment"><span class="status"></span></a>
      <a class="workflow-card" data-storage-key="cableSchedule"><span class="status"></span></a></div></body></html>`);
    const steps = { equipment: { complete: true, label: 'Ready' }, cableSchedule: { complete: false, label: 'Missing inputs', hint: 'Add cables.' } };
    const count = renderWorkflowCards(key => steps[key]);
    const ticked = document.querySelectorAll('.workflow-card.complete');
    assert.equal(count, 1);
    assert.deepEqual(ticked.map(card => card.dataset.storageKey), ['equipment']);
    assert.equal(document.querySelectorAll('.status')[1].textContent, 'Missing inputs');
  });

  it('marks design rules as done only when they were checked and are clean', () => {
    assert.equal(homeDesignRuleState({ status: 'not-checked' }), 'open');
    assert.equal(homeDesignRuleState({ warnings: 2, status: 'complete' }), 'review');
    assert.equal(homeDesignRuleState({ status: 'incomplete' }), 'review');
    assert.equal(homeDesignRuleState({ status: 'complete' }), 'done');
  });
});

describe('buttons', () => {
  it('give a menu that looks like a button a text color of its own', () => {
    // Before: `details > summary` colored the label in the blue that the button is filled with.
    const css = read('src/styles/forms.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /(?:^|[},])\s*details > summary\s*[,{]/);
    assert.match(css, /details > summary:not\(\.btn\)/);
  });

  it('show with more than color that they are off', () => {
    const css = read('src/styles/state.css');
    const rule = css.match(/:disabled, \[aria-disabled="true"\], \.is-disabled\) \{([^}]*)\}/)[1];
    assert.match(rule, /dashed/);
    assert.match(rule, /cursor: not-allowed/);
  });

  it('have one filled button at most in a row of main actions', () => {
    const crowded = [];
    for (const { href } of NAV_ROUTES) {
      const document = new MiniDocument(read(href));
      document.querySelectorAll('.main-actions').forEach(row => {
        const filled = row.querySelectorAll('.primary-btn, .btn-primary, .btn-accent').length;
        if (filled > 1) crowded.push(`${href}: ${filled}`);
      });
    }
    assert.deepEqual(crowded, []);
  });
});

describe('chart colors', () => {
  it('come from the theme of the element', () => {
    globalThis.document = new MiniDocument('<html><body data-theme="dark"></body></html>');
    globalThis.getComputedStyle = () => ({ getPropertyValue: name => ({ '--color-text': ' #f8fafc', '--chart-1': '#5b9ef5', '--chart-fail': '#f87171' })[name] || '' });
    const colors = chartColors(document.body);
    assert.equal(colors.text, '#f8fafc');
    assert.equal(colors.fail, '#f87171');
    assert.equal(colors.series[0], '#5b9ef5');
    assert.equal(colors.series.length, 6);
    assert.match(colors.grid, /^#/);
  });

  it('are asked for again when the theme changes, and only then', () => {
    const body = { dataset: { theme: 'light' } };
    let notice;
    let stopped = false;
    const kept = globalThis.MutationObserver;
    globalThis.MutationObserver = class { constructor(callback) { notice = callback; } observe() {} disconnect() { stopped = true; } };
    let drawn = 0;
    const stop = onThemeChange(() => { drawn += 1; }, { body });
    notice();
    assert.equal(drawn, 0);
    body.dataset.theme = 'dark';
    notice();
    notice();
    assert.equal(drawn, 1);
    stop();
    assert.equal(stopped, true);
    globalThis.MutationObserver = kept;
  });
});
