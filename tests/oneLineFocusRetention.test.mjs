// Review 2, A1: every redraw replaced the drawing's elements, and the keyboard
// focus fell back to the top of the page (WCAG 2.4.3, 2.1.1).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { keepFocusThrough } from '../src/one-line/focusRetention.mjs';
import { prepareAtomicRenderLayer } from '../src/one-line/renderPerformance.js';
import { closeCommandMenus, setupCommandMenus } from '../src/one-line/commandMenuBehavior.mjs';
import { renderSheetTabButtons } from '../src/one-line/sheetTabsView.mjs';

const doc = { activeElement: null, listeners: {}, addEventListener(type, handler) { this.listeners[type] = handler; } };
class Node {
  constructor(tag, attrs = {}, children = []) {
    Object.assign(this, { tagName: tag, attrs, children: [], dataset: {}, listeners: {}, ownerDocument: doc, parentNode: null, textContent: attrs.text || '', id: attrs.id || '' });
    Object.entries(attrs).forEach(([key, value]) => { if (key.startsWith('data-')) this.dataset[key.slice(5)] = value; });
    this.append(...children);
    const node = this;
    this.classList = { add: name => { node.attrs.class = [node.attrs.class, name].filter(Boolean).join(' '); } };
  }
  set className(value) { this.attrs.class = value; }
  getAttribute(name) { return this.attrs[name] ?? null; }
  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  append(...nodes) { nodes.forEach(node => { node.parentNode = this; this.children.push(node); }); }
  appendChild(node) { this.append(node); return node; }
  drop() { if (this.contains(doc.activeElement)) doc.activeElement = doc.body; this.parentNode = null; }
  replaceWith(node) { const { children } = this.parentNode; node.parentNode = this.parentNode; children[children.indexOf(this)] = node; this.drop(); }
  set innerHTML(_value) { this.children.forEach(child => child.drop()); this.children = []; }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  all() { return this.children.flatMap(child => [child, ...child.all()]); }
  querySelectorAll(selector) {
    if (selector === '.command-menu' || selector === '.command-menu[open]') return this.all().filter(node => node.attrs.class === 'command-menu' && (selector === '.command-menu' || node.open));
    if (selector === '.command-menu-panel button') return this.all().filter(node => node.tagName === 'BUTTON');
    return this.all().filter(node => node.tagName.toLowerCase() === selector.toLowerCase());
  }
  querySelector(selector) {
    if (selector === ':scope > .oneline-render-layer') return this.children.find(node => /oneline-render-layer/.test(node.attrs.class || '')) || null;
    return this.querySelectorAll(selector)[0] || null;
  }
  closest() { return this.viewport; }
  focus() { doc.activeElement = this; }
}
doc.body = new Node('BODY');
doc.createElement = tag => new Node(tag.toUpperCase());
const make = (...args) => new Node(...args);

describe('Focus on the drawing', () => {
  const block = (id, side = 'right') => make('g', { class: 'component-datablock', 'data-id': id, 'data-side': side, tabindex: '0' });
  const draw = (svg, blocks) => {
    globalThis.document = { createElementNS: (_ns, tag) => make(tag) };
    try {
      const layer = prepareAtomicRenderLayer(svg, 'svg', [], () => ({}));
      layer.surface.append(...blocks);
      layer.commit();
    } finally { delete globalThis.document; }
    return blocks;
  };
  const canvas = () => { const svg = make('svg'); svg.viewport = make('DIV', { class: 'oneline-canvas-scroll' }); return svg; };

  it('stays on the same component when it is moved and drawn again', () => {
    const svg = canvas();
    const [, second] = draw(svg, [block('a'), block('b')]);
    second.focus();
    const [, redrawn] = draw(svg, [block('a'), block('b', 'left')]);
    assert.notEqual(redrawn, second);
    assert.equal(doc.activeElement, redrawn);
  });

  it('goes to the canvas, not to another component, when the component is deleted', () => {
    const svg = canvas();
    const [, second] = draw(svg, [block('a'), block('b')]);
    second.focus();
    draw(svg, [block('a')]);
    assert.equal(doc.activeElement, svg.viewport);
  });

  it('is not taken from an element outside the drawing', () => {
    const svg = canvas();
    draw(svg, [block('a')]);
    const elsewhere = make('BUTTON');
    elsewhere.focus();
    draw(svg, [block('a')]);
    assert.equal(doc.activeElement, elsewhere);
  });
});

describe('Focus in the panels', () => {
  const redraw = (root, next) => () => { root.innerHTML = ''; root.append(...next); };

  it('finds the same control by its name, and keeps the text cursor', () => {
    const voltage = Object.assign(make('INPUT', { name: 'voltage' }), { selectionStart: 2, selectionEnd: 3 });
    const root = make('ASIDE', {}, [make('INPUT', { name: 'tag' }), voltage]);
    voltage.focus();
    const again = Object.assign(make('INPUT', { name: 'voltage' }), { value: '480', setSelectionRange(...range) { this.range = range; } });
    keepFocusThrough(root, redraw(root, [make('INPUT', { name: 'note' }), make('INPUT', { name: 'tag' }), again]));
    assert.equal(doc.activeElement, again);
    assert.deepEqual(again.range, [2, 3]);
  });

  it('falls back to the control in the same place, and leaves a focus the redraw set', () => {
    const hide = make('BUTTON', { text: 'Hide' });
    const root = make('UL', {}, [make('LI', {}, [hide])]);
    hide.focus();
    const show = make('BUTTON', { text: 'Show' });
    keepFocusThrough(root, redraw(root, [make('LI', {}, [show])]));
    assert.equal(doc.activeElement, show);
    const rename = make('INPUT', { name: 'rename' });
    keepFocusThrough(root, () => { redraw(root, [make('LI', {}, [make('BUTTON', { text: 'Show' }), rename])])(); rename.focus(); });
    assert.equal(doc.activeElement, rename);
  });

  it('stays on the sheet tabs, which the arrow keys go through', () => {
    const tabs = make('DIV');
    const tabDoc = Object.create(doc, { getElementById: { value: () => tabs } });
    let open = 0;
    const show = () => renderSheetTabButtons({ doc: tabDoc, sheets: [{ name: 'A' }, { name: 'B' }, {}], activeSheet: open, onOpen: index => { open = index; show(); } });
    show();
    tabs.children[0].focus();
    const press = key => { let stopped = 0; doc.activeElement.listeners.keydown({ key, preventDefault() { stopped += 1; }, stopPropagation() { stopped += 1; } }); return stopped; };
    assert.equal(press('ArrowRight'), 2);
    assert.deepEqual([open, doc.activeElement.textContent], [1, 'B']);
    press('End');
    assert.equal(doc.activeElement.textContent, 'Sheet 3');
    press('ArrowRight');
    assert.deepEqual([open, tabs.children.map(tab => tab.tabIndex)], [0, [0, -1, -1]]);
    assert.equal(press('x'), 0);
  });

  it('goes to the menu button when a menu closes around it', () => {
    const summary = make('summary');
    const item = make('BUTTON', { text: 'Validate' });
    const menu = make('DETAILS', { class: 'command-menu' }, [summary, item]);
    const page = make('MAIN', {}, [menu]);
    const menuDoc = { querySelectorAll: selector => page.querySelectorAll(selector), listeners: {}, addEventListener(type, handler) { this.listeners[type] = handler; } };
    setupCommandMenus(menuDoc);
    menu.open = true;
    item.focus();
    item.listeners.click();
    assert.deepEqual([menu.open, doc.activeElement], [false, summary]);
    menu.open = true;
    item.focus();
    menuDoc.listeners.keydown({ key: 'Escape' });
    assert.deepEqual([menu.open, doc.activeElement], [false, summary]);
    const elsewhere = make('BUTTON');
    menu.open = true;
    elsewhere.focus();
    closeCommandMenus(menuDoc);
    assert.equal(doc.activeElement, elsewhere);
  });
});
