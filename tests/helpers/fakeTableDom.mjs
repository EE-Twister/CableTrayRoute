// A small DOM stand-in for running TableManager (tableUtils.mjs) under Node:
// elements with children, events on the element itself (no bubbling), table
// rows/cells, and the simple selectors TableManager uses (tag, .class,
// [name="..."], comma lists). Install it before importing tableUtils.mjs.

function createStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key(i) { return [...values.keys()][i] ?? null; },
    getItem(k) { return values.has(k) ? values.get(k) : null; },
    setItem(k, v) { values.set(k, String(v)); },
    removeItem(k) { values.delete(k); },
    clear() { values.clear(); }
  };
}

class FakeClassList {
  constructor() { this.set = new Set(); }
  add(...names) { names.forEach(n => this.set.add(n)); }
  remove(...names) { names.forEach(n => this.set.delete(n)); }
  contains(name) { return this.set.has(name); }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : !!force;
    if (on) this.set.add(name); else this.set.delete(name);
    return on;
  }
}

function matchesSimple(el, selector) {
  const sel = selector.trim();
  const attr = sel.match(/^(\w*)\[name="([^"]*)"\]$/);
  if (attr) return el.name === attr[2] && (!attr[1] || el.tagName === attr[1].toUpperCase());
  if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
  return el.tagName === sel.toUpperCase();
}

function matches(el, selector) {
  return selector.split(',').some(part => matchesSimple(el, part));
}

export class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.classList = new FakeClassList();
    this.attributes = new Map();
    this.listeners = new Map();
    this.value = '';
    this.textContent = '';
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    this._id = '';
  }

  get id() { return this._id; }
  set id(value) {
    this._id = String(value);
    this.ownerDocument?.registerId(this);
  }

  get className() { return [...this.classList.set].join(' '); }
  set className(value) {
    this.classList = new FakeClassList();
    String(value || '').split(/\s+/).filter(Boolean).forEach(n => this.classList.add(n));
  }

  get parentNode() { return this.parentElement; }
  get firstChild() { return this.children[0] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get nextElementSibling() {
    const siblings = this.parentElement?.children || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  get nextSibling() { return this.nextElementSibling; }
  get previousElementSibling() {
    const siblings = this.parentElement?.children || [];
    const index = siblings.indexOf(this);
    return index > 0 ? siblings[index - 1] : null;
  }

  set innerHTML(_value) {
    this.children.forEach(child => { child.parentElement = null; });
    this.children = [];
  }
  get innerHTML() { return ''; }

  get options() { return this.children.filter(c => c.tagName === 'OPTION'); }
  get selectedOptions() { return this.options.filter(option => (this.multiple ? option.selected : option.value === this.value)); }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  removeEventListener(type, listener) {
    const list = this.listeners.get(type) || [];
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }
  dispatchEvent(event) {
    const evt = event && typeof event === 'object' ? event : { type: String(event) };
    evt.target = evt.target || this;
    (this.listeners.get(evt.type) || []).slice().forEach(listener => listener(evt));
    return !evt.defaultPrevented;
  }

  appendChild(child) {
    if (child.parentElement) child.remove();
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, ref) {
    if (child.parentElement) child.remove();
    child.parentElement = this;
    const index = ref ? this.children.indexOf(ref) : -1;
    if (index < 0) this.children.push(child); else this.children.splice(index, 0, child);
    return child;
  }
  append(...nodes) { nodes.forEach(n => this.appendChild(n)); }
  remove() {
    const parent = this.parentElement;
    if (!parent) return;
    const index = parent.children.indexOf(this);
    if (index >= 0) parent.children.splice(index, 1);
    this.parentElement = null;
  }
  contains(node) {
    for (let n = node; n; n = n.parentElement) if (n === this) return true;
    return false;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = el => el.children.forEach(child => {
      if (matches(child, selector)) out.push(child);
      walk(child);
    });
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) {
    for (let n = this; n; n = n.parentElement) if (matches(n, selector)) return n;
    return null;
  }

  getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() {}
  select() {}
  click() { this.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} }); }

  // Tables
  createTHead() {
    let thead = this.children.find(c => c.tagName === 'THEAD');
    if (!thead) { thead = new FakeElement('thead', this.ownerDocument); this.insertBefore(thead, this.children[0] || null); }
    return thead;
  }
  createTBody() { return this.appendChild(new FakeElement('tbody', this.ownerDocument)); }
  get tBodies() { return this.children.filter(c => c.tagName === 'TBODY'); }
  get rows() { return this.children.filter(c => c.tagName === 'TR'); }
  get cells() { return this.children.filter(c => c.tagName === 'TD' || c.tagName === 'TH'); }
  insertRow() { return this.appendChild(new FakeElement('tr', this.ownerDocument)); }
  insertCell() { return this.appendChild(new FakeElement('td', this.ownerDocument)); }
}

export class FakeDocument {
  constructor() {
    this.ids = new Map();
    this.listeners = new Map();
    this.activeElement = null;
    this.visibilityState = 'visible';
    this.body = new FakeElement('body', this);
  }
  registerId(el) { this.ids.set(el.id, el); }
  createElement(tag) { return new FakeElement(tag, this); }
  getElementById(id) { return this.ids.get(id) || null; }
  querySelectorAll(selector) { return this.body.querySelectorAll(selector); }
  querySelector(selector) { return this.body.querySelector(selector); }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  removeEventListener(type, listener) {
    const list = this.listeners.get(type) || [];
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }
  dispatchEvent(event) {
    (this.listeners.get(event.type) || []).slice().forEach(listener => listener(event));
    return true;
  }
}

/**
 * Install document/window/localStorage globals and return the document.
 * Animation frames are queued and never run, so sticky-offset work stays out
 * of the measurements.
 */
export function installFakeTableDom() {
  const document = new FakeDocument();
  globalThis.document = document;
  globalThis.localStorage = createStorage();
  globalThis.sessionStorage = createStorage();
  globalThis.window = {
    location: { search: '', hostname: 'example.test', pathname: '/' },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    requestAnimationFrame() { return 0; },
    innerWidth: 1024,
    innerHeight: 768,
    pageXOffset: 0,
    pageYOffset: 0
  };
  if (typeof globalThis.CustomEvent === 'undefined') {
    globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };
  }
  return document;
}

/** Add a <table id> to the fake document's body and return it. */
export function addFakeTable(document, id) {
  const table = document.createElement('table');
  table.id = id;
  document.body.appendChild(table);
  return table;
}
