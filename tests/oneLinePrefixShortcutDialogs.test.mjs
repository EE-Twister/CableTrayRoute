import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { listPrefixSubtypes, readPrefixEntries } from '../src/one-line/labelPrefixesModel.mjs';
import { LABEL_PREFIXES_DIALOG, openLabelPrefixesDialog } from '../src/one-line/labelPrefixesView.mjs';
import { assignShortcut, defaultShortcutBindings, findShortcutConflict } from '../src/one-line/shortcutSettingsModel.mjs';
import { SHORTCUT_DIALOG, openShortcutSettingsDialog } from '../src/one-line/shortcutSettingsView.mjs';

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.id = '';
    const el = this;
    this.classList = {
      add: (...names) => { el.className = [...new Set([...el.className.split(' ').filter(Boolean), ...names])].join(' '); },
      remove: (...names) => { el.className = el.className.split(' ').filter(n => n && !names.includes(n)).join(' '); },
      contains: name => el.className.split(' ').includes(name)
    };
  }
  set innerHTML(_) { this.children = []; }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); return node; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
  dispatch(type, event = {}) { [...(this.listeners[type] || [])].forEach(fn => fn({ preventDefault() {}, stopPropagation() {}, target: this, ...event })); }
  focus() { this.focused = true; }
  findAll(match) {
    return this.children.flatMap(child => [...(match(child) ? [child] : []), ...child.findAll(match)]);
  }
  querySelector(selector) {
    if (selector === 'input') return this.findAll(el => el.tagName === 'INPUT')[0] || null;
    return null;
  }
  querySelectorAll(selector) {
    if (selector === 'input[data-subtype]') return this.findAll(el => el.tagName === 'INPUT' && el.dataset.subtype);
    return [];
  }
}

function fakeDoc() {
  const byId = new Map();
  const doc = new FakeElement('document');
  doc.body = new FakeElement('body');
  doc.createElement = tag => new FakeElement(tag);
  doc.getElementById = id => byId.get(id) || null;
  const append = doc.body.appendChild.bind(doc.body);
  doc.body.appendChild = node => { if (node.id) byId.set(node.id, node); return append(node); };
  return doc;
}

describe('Label Prefixes model', () => {
  it('lists every metadata and saved subtype once, sorted ignoring case', () => {
    assert.deepEqual(listPrefixSubtypes(['bus', 'Motor', ''], ['alpha', 'bus', undefined]), ['alpha', 'bus', 'Motor']);
    assert.deepEqual(listPrefixSubtypes([], []), []);
  });

  it('drops blank prefixes so the default applies', () => {
    assert.deepEqual(readPrefixEntries([['bus', 'B-'], ['motor', ''], ['cable', null], [undefined, 'x'], ['gen', ' ']]), { bus: 'B-', gen: ' ' });
  });
});

describe('Label Prefixes dialog', () => {
  function open(onSave = () => {}) {
    const doc = fakeDoc();
    const modal = openLabelPrefixesDialog({ doc, subtypes: ['bus', 'motor'], valueFor: sub => (sub === 'bus' ? 'B-' : 'MTR-'), onSave });
    return { doc, modal };
  }

  it('lists one field per subtype with the current prefix and focuses the first', () => {
    const { doc, modal } = open();
    assert.equal(doc.getElementById('prefix-modal'), modal);
    assert.equal(modal.classList.contains('show'), true);
    assert.equal(modal.children[0].id, 'prefix-form');
    const inputs = modal.findAll(el => el.tagName === 'INPUT');
    assert.deepEqual(inputs.map(i => [i.dataset.subtype, i.value, i.attributes['aria-label']]), [
      ['bus', 'B-', 'Label prefix for bus'],
      ['motor', 'MTR-', 'Label prefix for motor']
    ]);
    assert.equal(inputs[0].focused, true);
    assert.equal(modal.findAll(el => el.tagName === 'H3')[0].textContent, LABEL_PREFIXES_DIALOG.title);
  });

  it('saves the edited prefixes and closes', () => {
    let saved = null;
    const { modal } = open(prefixes => { saved = prefixes; });
    const [bus, motor] = modal.findAll(el => el.tagName === 'INPUT');
    bus.value = 'BUS-';
    motor.value = '';
    modal.findAll(el => el.tagName === 'FORM')[0].dispatch('submit');
    assert.deepEqual(saved, { bus: 'BUS-' });
    assert.equal(modal.classList.contains('show'), false);
  });

  it('closes on Escape and on a click outside, and replaces the old handlers when reopened', () => {
    const doc = fakeDoc();
    const args = { doc, subtypes: ['bus'], valueFor: () => 'B-', onSave() {} };
    const modal = openLabelPrefixesDialog(args);
    doc.dispatch('keydown', { key: 'Escape' });
    assert.equal(modal.classList.contains('show'), false);
    assert.equal(doc.listeners.keydown.length, 0);
    openLabelPrefixesDialog(args);
    openLabelPrefixesDialog(args);
    assert.equal(doc.listeners.keydown.length, 1, 'reopening does not stack key handlers');
    assert.equal(modal.classList.contains('show'), true);
    modal.dispatch('click', { target: modal });
    assert.equal(modal.classList.contains('show'), false);
    assert.equal(modal.children.length, 1, 'one form is kept');
  });
});

const DEFINITIONS = [
  { id: 'rotate', label: 'Rotate selection', defaultShortcut: 'R' },
  { id: 'fit', label: 'Fit diagram', defaultShortcut: 'F' }
];

describe('Keyboard Shortcuts model', () => {
  it('builds default bindings, finds conflicts and reassigns', () => {
    const defaults = defaultShortcutBindings(DEFINITIONS);
    assert.deepEqual(defaults, { rotate: 'R', fit: 'F' });
    assert.equal(findShortcutConflict(DEFINITIONS, defaults, 'rotate', 'F')?.label, 'Fit diagram');
    assert.equal(findShortcutConflict(DEFINITIONS, defaults, 'rotate', 'R'), undefined, 'a command does not conflict with itself');
    assert.deepEqual(assignShortcut(defaults, 'rotate', 'T'), { rotate: 'T', fit: 'F' });
    assert.deepEqual(defaults, { rotate: 'R', fit: 'F' }, 'the original is not changed');
  });
});

describe('Keyboard Shortcuts dialog', () => {
  function open(initial = { rotate: 'R', fit: 'F' }) {
    const state = { saved: null, toasts: [], bindings: initial };
    let options = null;
    const body = new FakeElement('div');
    openShortcutSettingsDialog({
      doc: fakeDoc(),
      openModal: opts => { options = opts; opts.focus = opts.render(body); return Promise.resolve(); },
      definitions: DEFINITIONS,
      getBindings: () => state.bindings,
      setBindings: bindings => { state.saved = bindings; },
      shortcutFromEvent: event => event.shortcut || '',
      showToast: message => state.toasts.push(message)
    });
    const rows = () => body.findAll(el => el.className === 'shortcut-settings-row');
    const kbds = () => body.findAll(el => el.tagName === 'KBD').map(k => k.textContent);
    const changeButton = index => rows()[index].children[2];
    return { state, options, body, rows, kbds, changeButton };
  }

  it('lists each command with its shortcut', () => {
    const { options, kbds, body } = open();
    assert.equal(options.title, SHORTCUT_DIALOG.title);
    assert.equal(options.primaryText, SHORTCUT_DIALOG.primaryText);
    assert.deepEqual(kbds(), ['R', 'F']);
    assert.ok(body.classList.contains('shortcut-settings-body'));
  });

  it('waits for a key, rejects conflicts and keeps edits in a draft until saved', () => {
    const { state, options, kbds, changeButton } = open();
    changeButton(0).dispatch('click');
    assert.equal(changeButton(0).textContent, SHORTCUT_DIALOG.listening);
    changeButton(0).dispatch('keydown', { shortcut: '' });
    assert.deepEqual(kbds(), ['R', 'F'], 'a key that is not a shortcut is ignored');
    changeButton(0).dispatch('keydown', { shortcut: 'F' });
    assert.deepEqual(state.toasts, ['F is already assigned to Fit diagram']);
    assert.deepEqual(kbds(), ['R', 'F']);
    changeButton(0).dispatch('keydown', { shortcut: 'T' });
    assert.deepEqual(kbds(), ['T', 'F']);
    assert.equal(state.saved, null, 'nothing is stored before Save');
    assert.equal(options.onSubmit(), true);
    assert.deepEqual(state.saved, { rotate: 'T', fit: 'F' });
    assert.equal(state.toasts.at(-1), SHORTCUT_DIALOG.saved);
  });

  it('restores the default bindings', () => {
    const { body, kbds, options, state } = open({ rotate: 'T', fit: 'G' });
    assert.deepEqual(kbds(), ['T', 'G']);
    body.findAll(el => el.textContent === 'Restore Defaults')[0].dispatch('click');
    assert.deepEqual(kbds(), ['R', 'F']);
    options.onSubmit();
    assert.deepEqual(state.saved, { rotate: 'R', fit: 'F' });
  });
});
