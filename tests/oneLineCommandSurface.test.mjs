import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  REVIEW_MENU,
  SHEET_MENU,
  TOOLBAR_MENUS,
  autoBuildHasChanges,
  commandMenuClasses,
  fallbackCommandLabel,
  primaryActionEntries
} from '../src/one-line/commandSurfaceModel.mjs';
import {
  closeCommandMenus,
  normalizeCommandButton,
  refineCommandSurface,
  setupCommandMenus
} from '../src/one-line/commandSurfaceView.mjs';

describe('One-Line command surface model', () => {
  it('lists the toolbar menus in order with unique controls', () => {
    assert.deepEqual(TOOLBAR_MENUS.map(menu => menu.label), ['Build', 'Insert', 'Arrange', 'View', 'Grid', 'Zoom', 'File']);
    const targets = [SHEET_MENU, REVIEW_MENU, ...TOOLBAR_MENUS]
      .flatMap(menu => menu.entries)
      .concat(primaryActionEntries(true))
      .map(entry => entry.id || entry.selector);
    assert.equal(new Set(targets).size, targets.length, 'each control is placed once');
    TOOLBAR_MENUS.flatMap(menu => menu.entries)
      .filter(entry => entry.kind === 'command')
      .forEach(entry => assert.ok(entry.label, `${entry.id} has a label`));
  });

  it('shows Auto-Build only when it would change the diagram', () => {
    assert.equal(autoBuildHasChanges({ createsSource: true }), true);
    assert.equal(autoBuildHasChanges({ missingEquipment: [{}] }), true);
    assert.equal(autoBuildHasChanges({ missingLoads: [{}] }), true);
    assert.equal(autoBuildHasChanges({ createsSource: false, missingEquipment: [], missingLoads: [] }), false);
    assert.equal(autoBuildHasChanges({}), false);
    assert.deepEqual(primaryActionEntries(true).map(entry => entry.label), ['Auto-Build', 'Validate', 'Review Schedule Changes', 'Live', 'Inspector']);
    assert.deepEqual(primaryActionEntries(false).map(entry => entry.label), ['Validate', 'Review Schedule Changes', 'Live', 'Inspector']);
  });

  it('builds menu classes and fallback labels', () => {
    assert.deepEqual(commandMenuClasses(), { details: 'command-menu', panel: 'command-menu-panel' });
    assert.deepEqual(commandMenuClasses({ align: 'right', wide: true, icons: true }), {
      details: 'command-menu command-menu-right',
      panel: 'command-menu-panel command-menu-panel-wide command-menu-panel-icons'
    });
    assert.equal(fallbackCommandLabel({ text: 'Keep', ariaLabel: 'A', title: 'T' }), 'Keep');
    assert.equal(fallbackCommandLabel({ text: '  ', ariaLabel: 'Aria', title: 'T' }), 'Aria');
    assert.equal(fallbackCommandLabel({ text: '', ariaLabel: null, title: 'Title' }), 'Title');
    assert.equal(fallbackCommandLabel({ text: '', ariaLabel: null, title: null }), 'Command');
  });
});

// A small DOM: elements with ids, classes, attributes and children, and a
// selector matcher for the simple selectors the view uses.
class FakeElement {
  constructor(doc, tag, { id = '', className = '', attrs = {}, text = '' } = {}) {
    this.ownerDocument = doc;
    this.nodeType = 1;
    this.tagName = tag;
    this.id = id;
    this.attrs = { ...attrs };
    this.children = [];
    this.parent = null;
    this.dataset = {};
    this.listeners = {};
    this.hidden = false;
    this.open = true;
    this.type = '';
    this.ownText = text;
    this.classSet = new Set(className.split(' ').filter(Boolean));
    const el = this;
    this.classList = {
      add: (...names) => names.forEach(name => el.classSet.add(name)),
      remove: name => el.classSet.delete(name),
      contains: name => el.classSet.has(name)
    };
  }

  get className() { return [...this.classSet].join(' '); }
  set className(value) { this.classSet = new Set(String(value).split(' ').filter(Boolean)); }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  getAttribute(name) { return this.attrs[name] ?? null; }

  detach() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = null;
  }

  insertAt(index, nodes) {
    nodes.forEach(node => node.detach());
    nodes.forEach(node => { node.parent = this; });
    this.children.splice(index, 0, ...nodes);
  }

  appendChild(node) { this.insertAt(this.children.length, [node]); return node; }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  prepend(...nodes) { this.insertAt(0, nodes); }
  insertBefore(node, ref) {
    node.detach();
    const index = ref ? this.children.indexOf(ref) : -1;
    this.insertAt(index < 0 ? this.children.length : index, [node]);
  }

  after(...nodes) {
    const parent = this.parent;
    nodes.forEach(node => node.detach());
    parent.insertAt(parent.children.indexOf(this) + 1, nodes);
  }

  remove() { this.detach(); }
  get nextSibling() {
    if (!this.parent) return null;
    return this.parent.children[this.parent.children.indexOf(this) + 1] || null;
  }

  addEventListener(type, handler) { this.listeners[type] = handler; }
  descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }

  matchesSimple(selector) {
    const match = /^([a-z]*)((?:\.[\w-]+)*)(?:\[([\w-]+)(?:="([^"]*)")?\])?(?:#([\w-]+))?$/.exec(selector.trim());
    if (!match) throw new Error(`unsupported selector ${selector}`);
    const [, tag, classes, attr, value, id] = match;
    if (tag && this.tagName !== tag) return false;
    if (classes && !classes.split('.').filter(Boolean).every(name => this.classSet.has(name))) return false;
    if (attr === 'open') return this.open;
    if (attr && this.attrs[attr] !== value) return false;
    if (id && this.id !== id) return false;
    return true;
  }

  matches(selector) {
    if (/^[^[\s,]+ [^[\s,]+$/.test(selector)) {
      const [ancestor, own] = selector.split(' ');
      return this.matchesSimple(own) && Boolean(this.parent?.closest(ancestor));
    }
    return selector.split(',').some(part => this.matchesSimple(part));
  }

  closest(selector) {
    let el = this;
    while (el && el.nodeType === 1) {
      if (el.matches(selector)) return el;
      el = el.parent;
    }
    return null;
  }

  querySelectorAll(selector) { return this.descendants().filter(el => el.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function createDocument() {
  const doc = {
    listeners: {},
    createElement: tag => new FakeElement(doc, tag),
    addEventListener: (type, handler) => { doc.listeners[type] = handler; }
  };
  doc.body = new FakeElement(doc, 'body');
  doc.getElementById = id => doc.body.descendants().find(el => el.id === id) || null;
  doc.querySelector = selector => doc.body.querySelector(selector);
  doc.querySelectorAll = selector => doc.body.querySelectorAll(selector);
  return doc;
}

function el(doc, tag, options = {}, children = []) {
  const node = new FakeElement(doc, tag, options);
  node.append(...children);
  return node;
}

function buildPage() {
  const doc = createDocument();
  const button = (id, text = '') => el(doc, 'button', { id, className: 'btn', text });
  const checkbox = id => el(doc, 'label', { className: 'icon-button' }, [el(doc, 'img'), el(doc, 'input', { id, className: 'hidden-input' })]);
  const sheetControls = el(doc, 'div', { className: 'sheet-controls' }, [
    el(doc, 'div', { className: 'scenario-controls' }),
    el(doc, 'div', { id: 'sheet-tabs' }),
    el(doc, 'div', { className: 'sheet-action-group' }, [button('add-sheet-btn', '+'), button('rename-sheet-btn'), button('delete-sheet-btn'), button('auto-build-oneline-btn', 'Build it'), button('live-telemetry-btn', 'Live')]),
    el(doc, 'div', { className: 'scenario-action-group' }, [button('scenario-diff-btn', 'Diff')])
  ]);
  const toolbar = el(doc, 'div', { className: 'toolbar' }, [
    el(doc, 'div', { className: 'toolbar-group', attrs: { 'aria-label': 'Edit' } }, [
      el(doc, 'span', { className: 'toolbar-group-label', text: 'Edit' }),
      button('undo-btn', 'Undo')
    ]),
    el(doc, 'div', { className: 'toolbar-group', attrs: { 'aria-label': 'Build' } }, [button('sample-diagram-btn', 'Sample'), button('validate-btn', 'Check')]),
    el(doc, 'div', { className: 'toolbar-group', attrs: { 'aria-label': 'View' } }, [
      checkbox('grid-toggle'),
      el(doc, 'label', { className: 'icon-button' }, [el(doc, 'img'), el(doc, 'input', { id: 'grid-size' })]),
      el(doc, 'label', {}, [el(doc, 'select', { id: 'drawing-mode-select' })]),
      el(doc, 'span', { id: 'zoom-display', text: '100%' }),
      el(doc, 'div', { className: 'zoom-controls' }, [button('zoom-in-btn', '+')])
    ]),
    el(doc, 'div', { className: 'toolbar-group', attrs: { 'aria-label': 'Find devices' } }, [
      el(doc, 'span', { className: 'toolbar-group-label', text: 'Find' }),
      el(doc, 'input', { id: 'find-input' })
    ]),
    el(doc, 'div', { className: 'toolbar-group', attrs: { 'aria-label': 'Empty' } }, [el(doc, 'span', { text: 'label only' })])
  ]);
  doc.body.append(sheetControls, toolbar);
  return { doc, sheetControls, toolbar };
}

const menuLabel = details => details.children[0].textContent;

describe('One-Line command surface view', () => {
  it('moves controls into the header and toolbar menus', () => {
    const { doc, sheetControls, toolbar } = buildPage();
    refineCommandSurface(doc, { autoBuildHasChanges: () => false });

    assert.equal(sheetControls.dataset.commandUi, 'refined');
    assert.ok(sheetControls.classList.contains('oneline-command-header'));
    assert.ok(toolbar.classList.contains('refined-toolbar'));

    const switcher = sheetControls.querySelector('.sheet-switcher');
    assert.equal(switcher.children[1].id, 'sheet-tabs');
    const sheetMenu = switcher.children[2];
    assert.deepEqual(sheetMenu.children[1].children.map(item => [item.id, item.className, item.textContent]), [
      ['add-sheet-btn', 'command-menu-item', 'Add Sheet'],
      ['rename-sheet-btn', 'command-menu-item', 'Rename Sheet'],
      ['delete-sheet-btn', 'command-menu-item', 'Delete Sheet']
    ]);
    assert.equal(sheetControls.querySelector('.sheet-action-group'), null, 'emptied sheet actions are removed');
    assert.equal(sheetControls.querySelector('.scenario-action-group'), null, 'emptied scenario actions are removed');

    const primary = sheetControls.querySelector('.primary-action-group');
    assert.deepEqual(primary.children.map(child => child.id || menuLabel(child)), ['auto-build-oneline-btn', 'validate-btn', 'live-telemetry-btn', 'Review']);
    assert.equal(sheetControls.children.length, 3, 'one grid cell each for the context, the sheets and the actions');
    assert.equal(doc.getElementById('validate-btn').className, 'btn primary-command-btn');
    assert.equal(doc.getElementById('auto-build-oneline-btn').hidden, true);
    assert.equal(primary.children[3].className, 'command-menu command-menu-right');

    const toolbarChildren = toolbar.children.map(child => child.tagName === 'details' ? menuLabel(child) : child.attrs['aria-label']);
    assert.deepEqual(toolbarChildren, ['Edit', 'Build', 'Insert', 'Arrange', 'View', 'Grid', 'Zoom 100%', 'File', 'Find devices']);
    assert.equal(toolbar.children[0].querySelector('.toolbar-group-label').textContent, 'Tools');
    assert.equal(toolbar.querySelector('.find-toolbar-group .toolbar-group-label'), null);

    const grid = toolbar.children[5].children[1];
    const [toggle, size] = grid.children;
    assert.ok(toggle.classList.contains('command-menu-check'));
    assert.equal(toggle.querySelector('img'), null);
    assert.ok(!toggle.querySelector('input').classList.contains('hidden-input'));
    assert.ok(size.classList.contains('command-menu-field'));
    assert.equal(size.children[0].textContent, 'Grid Size');

    const view = toolbar.children[4];
    assert.ok(view.classList.contains('drawing-mode-menu'));
    assert.equal(view.children[1].children[0].children[0].id, 'drawing-mode-select');
    assert.equal(toolbar.children[6].children[1].children[0].className, 'zoom-controls');
  });

  it('shows Auto-Build first when it has work to do, and runs only once', () => {
    const { doc, sheetControls } = buildPage();
    refineCommandSurface(doc, { autoBuildHasChanges: () => true });
    const primary = sheetControls.querySelector('.primary-action-group');
    assert.deepEqual(primary.children.slice(0, 2).map(child => [child.id, child.textContent]), [
      ['auto-build-oneline-btn', 'Auto-Build'],
      ['validate-btn', 'Validate']
    ]);
    assert.equal(doc.getElementById('auto-build-oneline-btn').hidden, false);
    refineCommandSurface(doc, { autoBuildHasChanges: () => assert.fail('second run should do nothing') });
    assert.equal(sheetControls.querySelectorAll('.primary-action-group').length, 1);
  });

  it('labels unlabelled commands from their aria-label or title', () => {
    const doc = createDocument();
    const icon = new FakeElement(doc, 'button', { attrs: { title: 'Zoom to fit' } });
    assert.equal(normalizeCommandButton(icon).textContent, 'Zoom to fit');
    const texted = new FakeElement(doc, 'button', { text: 'Keep me' });
    assert.equal(normalizeCommandButton(texted).textContent, 'Keep me');
    assert.equal(normalizeCommandButton(null), null);
  });

  it('keeps one menu open and closes menus on commands, outside clicks and Escape', () => {
    const { doc, toolbar } = buildPage();
    refineCommandSurface(doc, { autoBuildHasChanges: () => false });
    setupCommandMenus(doc);
    const menus = doc.querySelectorAll('.command-menu');
    assert.ok(menus.length >= 9);
    assert.ok(menus.every(menu => menu.open === false));

    const [build, insert] = [toolbar.children[1], toolbar.children[2]];
    build.open = true;
    insert.open = true;
    insert.listeners.toggle();
    assert.equal(build.open, false);
    assert.equal(insert.open, true);

    build.open = true;
    build.querySelector('.command-menu-panel button').listeners.click();
    assert.equal(build.open, false);

    insert.open = true;
    doc.listeners.click({ target: insert.children[0] });
    assert.equal(insert.open, true, 'clicks inside a menu keep it open');
    doc.listeners.click({ target: doc.body });
    assert.equal(insert.open, false);

    insert.open = true;
    doc.listeners.keydown({ key: 'Enter' });
    assert.equal(insert.open, true);
    doc.listeners.keydown({ key: 'Escape' });
    assert.equal(insert.open, false);

    build.open = true;
    insert.open = true;
    closeCommandMenus(doc, insert);
    assert.deepEqual([build.open, insert.open], [false, true]);
  });
});
