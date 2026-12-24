/**
 * The One-Line gives its width to the drawing: a slim palette and a closed inspector once devices are drawn, with every
 * control still on the page and what the inspector holds said over the canvas.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import fs from 'node:fs';
import { MiniDocument, MiniEvent } from './helpers/miniDom.mjs';
import { refineCommandSurface } from '../src/one-line/commandSurfaceView.mjs';
import { arrangeCommandRows, createWorkspacePanels } from '../src/one-line/workspacePanels.mjs';

const html = fs.readFileSync(new URL('../oneline.html', import.meta.url), 'utf8');
let doc;
let saved;
let shown;

const panelsFor = hasDrawing => createWorkspacePanels(doc, {
  read: (key, fallback) => (key in saved ? saved[key] : fallback),
  write: (key, value) => { saved[key] = value; },
  hasDrawing: () => hasDrawing,
  showTab: tab => shown.push(tab)
});
const press = element => element.dispatchEvent(new MiniEvent('click', { bubbles: true }));
const workspace = () => doc.querySelector('.workspace');
const inspector = () => doc.getElementById('history-sidebar');
const ids = () => doc.querySelectorAll('main button, main select, main input').map(element => element.id).filter(Boolean);

beforeEach(() => {
  doc = new MiniDocument(html);
  doc.defaultView = { matchMedia: query => ({ matches: query === '(min-width: 901px)' }) };
  doc.querySelectorAll('.oneline-canvas-scroll').forEach(canvas => { canvas.getBoundingClientRect = () => ({ left: 0 }); canvas.scrollLeft = 0; });
  saved = {};
  shown = [];
});

describe('the panels beside the drawing', () => {
  it('make room once devices are drawn', () => {
    panelsFor(true).bind();
    assert.ok(workspace().classList.contains('palette-slim'));
    assert.ok(inspector().classList.contains('hidden'));
    assert.equal(doc.getElementById('history-sidebar-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(doc.getElementById('palette-size-btn').getAttribute('aria-expanded'), 'false');
  });

  it('stand open on an empty sheet', () => {
    panelsFor(false).bind();
    assert.ok(!workspace().classList.contains('palette-slim'));
    assert.ok(!inspector().classList.contains('hidden'));
  });

  it('stay as a person left them', () => {
    saved = { paletteSlim: false, inspectorOpen: true };
    panelsFor(true).bind();
    assert.ok(!workspace().classList.contains('palette-slim'));
    assert.ok(!inspector().classList.contains('hidden'));
    press(doc.getElementById('history-sidebar-toggle'));
    press(doc.getElementById('palette-size-btn'));
    assert.deepEqual(saved, { paletteSlim: true, inspectorOpen: false });
  });

  it('open the palette at the section that was pressed in the strip', () => {
    panelsFor(true).bind();
    const section = doc.getElementById('protection-section');
    press(section.querySelector('summary'));
    assert.ok(!workspace().classList.contains('palette-slim'));
    assert.equal(section.open, true);
  });

  it('open the inspector for a cable that is pressed, without keeping it open for next time', () => {
    const panels = panelsFor(true);
    panels.bind();
    panels.openInspector('properties');
    assert.ok(!inspector().classList.contains('hidden'));
    assert.deepEqual(shown, ['properties']);
    assert.deepEqual(saved, {});
  });
});

describe('what the closed inspector has to say', () => {
  const checks = [{ ok: true }, { ok: false }, { ok: true }];
  const buttons = () => doc.querySelector('.drawing-state').children;

  it('stands over the drawing, and a press opens it there', () => {
    const panels = panelsFor(true);
    panels.tell({ checks, alerts: 6 });
    panels.bind();
    const [open, alerts] = buttons();
    assert.equal(open.textContent, '2 of 3 checks done');
    assert.equal(open.dataset.status, 'open');
    assert.equal(alerts.textContent, '6 alerts');
    press(alerts);
    assert.deepEqual(shown, ['alerts']);
    assert.ok(!inspector().classList.contains('hidden'));
    assert.equal(doc.querySelector('.drawing-state').hidden, true);
  });

  it('is green only when every check is done', () => {
    const panels = panelsFor(true);
    panels.bind();
    panels.tell({ checks: checks.map(() => ({ ok: true })), alerts: 0 });
    assert.equal(buttons()[0].dataset.status, 'done');
    assert.equal(buttons()[1].hidden, true);
  });
});

describe('the rows of controls', () => {
  it('lose no control', () => {
    const before = ids().sort();
    refineCommandSurface(doc, { autoBuildHasChanges: () => true });
    arrangeCommandRows(doc);
    arrangeCommandRows(doc);
    assert.deepEqual(ids().sort(), before);
    assert.equal(doc.querySelectorAll('.oneline-topline').length, 1);
    assert.ok(doc.querySelector('.oneline-topline #validate-btn'));
    assert.ok(doc.querySelector('.oneline-editor .zoom-bar #zoom-fit-btn'));
  });

  it('stay as they are on a phone', () => {
    doc.defaultView = { matchMedia: query => ({ matches: query === '(max-width: 600px)' }) };
    refineCommandSurface(doc, { autoBuildHasChanges: () => true });
    arrangeCommandRows(doc);
    assert.equal(doc.querySelector('.oneline-topline'), null);
    panelsFor(false).bind();
    assert.ok(inspector().classList.contains('hidden'));
  });
});
