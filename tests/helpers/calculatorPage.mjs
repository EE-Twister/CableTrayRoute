/**
 * A small DOM for running one of the app's calculator pages under Node: it parses the page's own
 * HTML, events travel through capture and bubble, innerHTML builds elements, and
 * MutationObserver reports child and text changes. Layout and styles are not modelled.
 *
 *   const page = await openPage('emf.html', 'src/pages/emf.js');
 *   page.set('load-current', '20000');
 *   page.click('calc-btn');
 */
import fs from 'node:fs';

const root = new URL('../../', import.meta.url);
const VOID = new Set(['area', 'base', 'br', 'col', 'hr', 'img', 'input', 'link', 'meta', 'source', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const quiet = () => {};
const decode = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

let observers = [];
function mutated(target) {
  observers.filter(observer => observer.targets.some(item => item === target || item.contains(target))).forEach(observer => {
    if (observer.queued) return;
    observer.queued = true;
    queueMicrotask(() => { observer.queued = false; observer.callback([]); });
  });
}

class Target {
  constructor() { this.listeners = []; }
  addEventListener(type, listener, options) {
    if (typeof listener !== 'function') return;
    this.listeners.push({ type, listener, capture: options === true || options?.capture === true, once: options?.once === true });
  }
  removeEventListener(type, listener) { this.listeners = this.listeners.filter(item => item.type !== type || item.listener !== listener); }
  fire(event, phases) {
    this.listeners.filter(item => item.type === event.type && phases.includes(item.capture)).forEach(item => {
      if (event.stoppedNow) return;
      if (item.once) this.removeEventListener(item.type, item.listener);
      event.currentTarget = this;
      item.listener.call(this, event);
    });
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    const path = [];
    for (let node = this.parentNode; node; node = node.parentNode) path.push(node);
    if (this instanceof Target && path.at(-1) === globalThis.document) path.push(globalThis.window.target);
    for (const node of [...path].reverse()) { if (event.stopped) return !event.defaultPrevented; node.fire(event, [true]); }
    if (!event.stopped) this.fire(event, [true, false]);
    if (event.bubbles) for (const node of path) { if (event.stopped) break; node.fire(event, [false]); }
    return !event.defaultPrevented;
  }
}

class PageEvent {
  constructor(type, { bubbles = false, detail } = {}) { Object.assign(this, { type, bubbles, detail, target: null }); }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
  stopImmediatePropagation() { this.stopped = true; this.stoppedNow = true; }
}

class Text { constructor(text) { this.text = text; } get textContent() { return this.text; } }

function simpleMatch(element, selector) {
  const parts = selector.match(/^\*|^[\w-]+|#[\w-]+|\.[\w-]+|\[[^\]]+\]|:[\w-]+(?:\([^)]*\))?/g) || [];
  if (parts.join('') !== selector) throw new Error(`calculatorPage.mjs does not know the selector ${selector}`);
  return parts.every(part => {
    if (part === '*') return true;
    if (part[0] === '#') return element.id === part.slice(1);
    if (part[0] === '.') return element.classList.contains(part.slice(1));
    if (part === ':checked') return element.checked || element.selected;
    if (part === ':disabled') return element.disabled;
    if (part === ':required') return element.hasAttribute('required');
    if (part.startsWith(':not(')) return !simpleMatch(element, part.slice(5, -1));
    if (part[0] === ':') throw new Error(`calculatorPage.mjs does not know ${part}`);
    if (part[0] === '[') {
      const [, name, operator, , wanted = '', flag] = part.match(/^\[([\w-]+)(?:([*^$]?=)(["']?)([^"'\]]*)\3( i)?)?\]$/) || [];
      if (!name) throw new Error(`calculatorPage.mjs does not know ${part}`);
      let actual = element.getAttribute(name);
      if (actual === null) return false;
      if (!operator) return true;
      let value = wanted;
      if (flag) { actual = actual.toLowerCase(); value = value.toLowerCase(); }
      return { '=': actual === value, '*=': actual.includes(value), '^=': actual.startsWith(value), '$=': actual.endsWith(value) }[operator];
    }
    return element.tagName.toLowerCase() === part.toLowerCase();
  });
}

function matches(element, selectorList, scope) {
  return selectorList.split(/,(?![^[]*\])/).some(selector => {
    const steps = selector.trim().replace(/\s*>\s*/g, ' > ').split(/\s+(?![^[]*\])/);
    const test = (node, index) => {
      if (steps[index] === ':scope') return node === scope;
      if (!(node instanceof Element) || !simpleMatch(node, steps[index])) return false;
      if (index === 0) return true;
      if (steps[index - 1] === '>') return test(node.parentNode, index - 2);
      for (let up = node.parentNode; up; up = up.parentNode) if (test(up, index - 1)) return true;
      return false;
    };
    return test(element, steps.length - 1);
  });
}

class Element extends Target {
  constructor(tag) {
    super();
    Object.assign(this, { nodeType: 1, tagName: tag.toUpperCase(), nodeName: tag.toUpperCase(), attributes: new Map(), childNodes: [], parentNode: null, style: { setProperty: quiet, cssText: '' }, tabIndex: 0 });
    const element = this;
    const words = () => (element.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    this.classList = {
      contains: name => words().includes(name),
      add: (...names) => element.setAttribute('class', [...new Set([...words(), ...names])].join(' ')),
      remove: (...names) => element.setAttribute('class', words().filter(word => !names.includes(word)).join(' ')),
      toggle(name, force) { const on = force ?? !this.contains(name); this[on ? 'add' : 'remove'](name); return on; },
    };
    this.dataset = new Proxy({}, {
      get: (_target, key) => element.getAttribute(`data-${String(key).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`) ?? undefined,
      set: (_target, key, value) => { element.setAttribute(`data-${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`, value); return true; },
      deleteProperty: (_target, key) => { element.removeAttribute(`data-${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`); return true; },
    });
  }
  get ownerDocument() { return globalThis.document; }
  get parentElement() { return this.parentNode instanceof Element ? this.parentNode : null; }
  get isConnected() { return globalThis.document.contains(this); }
  get children() { return this.childNodes.filter(node => node instanceof Element); }
  get childElementCount() { return this.children.length; }
  get firstChild() { return this.childNodes[0] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get options() { return this.querySelectorAll('option'); }
  get rows() { return this.querySelectorAll('tr'); }
  get cells() { return this.children.filter(child => /^T[DH]$/.test(child.tagName)); }
  get tBodies() { return this.querySelectorAll('tbody'); }
  get selectedIndex() { return this.options.findIndex(option => option.selected); }
  get content() { return this; }
  get files() { return this.type === 'file' ? [] : undefined; }
  get form() { return this.closest('form'); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  setAttributeNS(_ns, name, value) { this.setAttribute(name, value); }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  toggleAttribute(name, on = !this.hasAttribute(name)) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); }
  get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
  set textContent(text) { this.childNodes = text === '' ? [] : [new Text(String(text))]; mutated(this); }
  get innerText() { return this.textContent; }
  get innerHTML() { return this.childNodes.length ? this.html || this.textContent || '<!-- -->' : ''; }
  set innerHTML(html) { this.html = String(html); this.childNodes = []; parse(this.html, this); mutated(this); }
  appendChild(child) { child.parentNode?.removeChild?.(child); child.parentNode = this; this.childNodes.push(child); mutated(this); return child; }
  append(...nodes) { nodes.forEach(node => (typeof node === 'string' ? this.childNodes.push(new Text(node)) : this.appendChild(node))); mutated(this); }
  prepend(...nodes) { nodes.reverse().forEach(node => this.insertBefore(node, this.childNodes[0])); }
  insertBefore(child, before) {
    child.parentNode?.removeChild?.(child);
    child.parentNode = this;
    const index = this.childNodes.indexOf(before);
    this.childNodes.splice(index < 0 ? this.childNodes.length : index, 0, child);
    mutated(this);
    return child;
  }
  removeChild(child) { this.childNodes = this.childNodes.filter(node => node !== child); child.parentNode = null; mutated(this); return child; }
  replaceChildren(...nodes) { this.childNodes = []; mutated(this); nodes.forEach(node => this.appendChild(node)); }
  remove() { this.parentNode?.removeChild(this); }
  insertAdjacentElement(position, node) {
    if (position === 'beforebegin') return this.parentNode.insertBefore(node, this);
    if (position === 'afterend') return this.parentNode.insertBefore(node, this.parentNode.childNodes[this.parentNode.childNodes.indexOf(this) + 1]);
    return position === 'afterbegin' ? this.insertBefore(node, this.childNodes[0]) : this.appendChild(node);
  }
  insertAdjacentHTML(position, html) {
    const holder = new Element('template');
    parse(html, holder);
    [...holder.childNodes].forEach(node => { if (node instanceof Element) this.insertAdjacentElement(position, node); });
  }
  cloneNode(deep) {
    const copy = new Element(this.tagName.toLowerCase());
    this.attributes.forEach((value, name) => copy.attributes.set(name, value));
    if (deep) this.childNodes.forEach(node => copy.append(node instanceof Element ? node.cloneNode(true) : node.textContent));
    return copy;
  }
  contains(node) { for (let up = node; up; up = up.parentNode) if (up === this) return true; return false; }
  matches(selector) { return matches(this, selector); }
  closest(selector) { for (let node = this; node instanceof Element; node = node.parentNode) if (node.matches(selector)) return node; return null; }
  querySelectorAll(selector) {
    const found = [];
    const walk = node => node.children.forEach(child => { if (matches(child, selector, this)) found.push(child); walk(child); });
    walk(this);
    found.item = index => found[index];
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getElementsByTagName(tag) { return this.querySelectorAll(tag); }
  get elements() {
    const list = this.querySelectorAll('input,select,textarea,button');
    list.namedItem = name => list.find(item => item.id === name || item.getAttribute('name') === name) || null;
    return list;
  }
  click() {
    if (this.disabled) return;
    const event = new PageEvent('click', { bubbles: true });
    const type = this.getAttribute('type');
    if (this.dispatchEvent(event) && this.form && (type === 'submit' || (this.tagName === 'BUTTON' && !type))) {
      this.form.dispatchEvent(new PageEvent('submit', { bubbles: true }));
    }
  }
  reset() {
    this.querySelectorAll('input,select,textarea').forEach(field => { field.typed = undefined; field.ticked = undefined; field.querySelectorAll('option').forEach(option => { option.ticked = undefined; }); });
    this.dispatchEvent(new PageEvent('reset', { bubbles: true }));
  }
  get value() {
    if (this.tagName === 'SELECT') return (this.options.find(option => option.selected) || this.options[0])?.value ?? '';
    if (this.tagName === 'OPTION') return this.getAttribute('value') ?? this.textContent;
    return this.typed ?? this.getAttribute('value') ?? (this.tagName === 'TEXTAREA' ? this.textContent : ['checkbox', 'radio'].includes(this.type) ? 'on' : '');
  }
  set value(text) {
    if (this.tagName === 'SELECT') this.options.forEach(option => { option.ticked = option.value === String(text); });
    else if (this.tagName === 'OPTION') this.setAttribute('value', text);
    else this.typed = text === null || text === undefined ? '' : String(text);
  }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
  get selected() { return this.ticked ?? this.hasAttribute('selected'); }
  set selected(on) { this.ticked = Boolean(on); }
  get checked() { return this.ticked ?? this.hasAttribute('checked'); }
  set checked(on) {
    if (on && this.type === 'radio') globalThis.document.querySelectorAll(`input[name="${this.getAttribute('name')}"]`).forEach(other => { other.ticked = false; });
    this.ticked = Boolean(on);
  }
  get type() { return this.getAttribute('type') ?? (this.tagName === 'INPUT' ? 'text' : ''); }
  checkValidity() { return !(this.hasAttribute('required') && this.value === ''); }
  reportValidity() { return this.checkValidity(); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 400, right: 800, bottom: 400 }; }
  getContext() { return new Proxy({}, { get: (target, key) => target[key] ?? (() => ({ width: 10, addColorStop: quiet })), set: (target, key, value) => { target[key] = value; return true; } }); }
  get clientWidth() { return 800; }
  get offsetWidth() { return 800; }
}
['focus', 'blur', 'scrollIntoView', 'setCustomValidity', 'showModal', 'close'].forEach(name => { Element.prototype[name] = quiet; });
['id', 'name', 'title', 'placeholder', 'href', 'min', 'max', 'step', 'src'].forEach(name => Object.defineProperty(Element.prototype, name, {
  get() { return this.getAttribute(name) ?? ''; }, set(value) { this.setAttribute(name, value); },
}));
Object.defineProperty(Element.prototype, 'className', { get() { return this.getAttribute('class') ?? ''; }, set(value) { this.setAttribute('class', value); } });
Object.defineProperty(Element.prototype, 'type', { ...Object.getOwnPropertyDescriptor(Element.prototype, 'type'), set(value) { this.setAttribute('type', value); } });
['hidden', 'disabled', 'required', 'readonly'].forEach(name => Object.defineProperty(Element.prototype, name === 'readonly' ? 'readOnly' : name, {
  get() { return this.hasAttribute(name); }, set(on) { this.toggleAttribute(name, Boolean(on)); },
}));

function parse(html, parent) {
  const stack = [parent];
  const token = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([\w-]+)\s*>|<([\w-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|[^<]+|</gi;
  let found;
  while ((found = token.exec(html))) {
    const [text, closing, tag, attributes, selfClosing] = found;
    if (text.startsWith('<!')) continue;
    if (closing) {
      const index = stack.findLastIndex(node => node.tagName === closing.toUpperCase());
      if (index > 0) stack.length = index;
    } else if (tag) {
      const element = new Element(tag);
      for (const [, name, , double, single, bare] of attributes.matchAll(/([^\s=/]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        element.attributes.set(name, decode(double ?? single ?? bare ?? ''));
      }
      element.parentNode = stack.at(-1);
      stack.at(-1).childNodes.push(element);
      const name = tag.toLowerCase();
      if (RAW.has(name)) {
        const end = html.toLowerCase().indexOf(`</${name}`, token.lastIndex);
        element.childNodes.push(new Text(html.slice(token.lastIndex, end)));
        token.lastIndex = html.indexOf('>', end) + 1;
      } else if (!VOID.has(name) && !selfClosing) stack.push(element);
    } else stack.at(-1).childNodes.push(new Text(decode(text)));
  }
}

class Document extends Element {
  constructor() { super('#document'); this.readyState = 'loading'; }
  getElementById(id) { return this.querySelector(`#${id}`); }
  createElement(tag) { return new Element(tag); }
  createElementNS(_ns, tag) { return new Element(tag); }
  createTextNode(text) { return new Text(text); }
  get documentElement() { return this.querySelector('html') || this; }
  get head() { return this.querySelector('head'); }
  get body() { return this.querySelector('body'); }
  get activeElement() { return this.body; }
}

export const settle = (ms = 5) => new Promise(resolve => { setTimeout(resolve, ms); });

/**
 * Open a page with its own script. The setup calls of the shared header are stubbed. With
 * `registry`, the page is watched as resultFreshnessRegistry.js says, which site.js starts in the
 * app. One process can open one page, because the page's modules keep their state.
 */
export async function openPage(html, script, { registry = false } = {}) {
  observers = [];
  const document = new Document();
  const windowTarget = new Target();
  Object.assign(globalThis, {
    document, window: globalThis, target: windowTarget, Event: PageEvent, CustomEvent: PageEvent, Element, HTMLElement: Element, Node: Element,
    addEventListener: windowTarget.addEventListener.bind(windowTarget), removeEventListener: windowTarget.removeEventListener.bind(windowTarget),
    currentProjectId: 'Plant', location: new URL(`https://app.test/${html}#Plant`), innerWidth: 1200, innerHeight: 800, scrollTo: quiet, print: quiet,
    getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: () => ({ matches: false, addEventListener: quiet, removeEventListener: quiet }),
    units: {}, requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout,
    MutationObserver: class {
      constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
      observe(target) { this.targets.push(target); }
      disconnect() { this.targets = []; }
    },
  });
  ['initSettings', 'initDarkMode', 'initCompactMode', 'initHelpModal', 'initNavToggle'].forEach(name => { globalThis[name] ||= quiet; });
  parse(fs.readFileSync(new URL(html, root), 'utf8'), document);
  // form.baseMVA is the control with that name.
  document.querySelectorAll('form').forEach(form => form.elements.forEach(control => {
    if (control.name && !Object.hasOwn(form, control.name)) Object.defineProperty(form, control.name, { configurable: true, get: () => form.elements.namedItem(control.name) });
  }));
  if (registry) {
    const { initResultFreshness } = await import(new URL('src/components/resultFreshness.js', root));
    document.addEventListener('DOMContentLoaded', () => initResultFreshness(html));
  }
  if (script) await import(new URL(script, root));
  document.dispatchEvent(new PageEvent('DOMContentLoaded', { bubbles: true }));
  document.readyState = 'complete';
  windowTarget.fire(new PageEvent('load'), [true, false]);
  await settle();
  const byId = id => {
    const element = typeof id === 'string' ? document.getElementById(id) : id;
    if (!element) throw new Error(`${html} has no #${id}`);
    return element;
  };
  return {
    document, byId,
    /** Type a value, or tick a box, and leave the field. */
    async set(id, value) {
      const field = byId(id);
      if (typeof value === 'boolean') field.checked = value; else field.value = value;
      field.dispatchEvent(new PageEvent('input', { bubbles: true }));
      field.dispatchEvent(new PageEvent('change', { bubbles: true }));
      await settle();
    },
    async click(id) { byId(id).click(); await settle(); },
    /** The text a person sees in an element, or '' while it is hidden or outdated. */
    shown(id) {
      for (let node = byId(id); node instanceof Element; node = node.parentNode) {
        if (node.hidden || node.classList.contains('hidden') || node.hasAttribute('data-result-outdated')) return '';
      }
      return byId(id).textContent.replace(/\s+/g, ' ').trim();
    },
    notes: () => document.querySelectorAll('.result-outdated').map(note => note.textContent.trim()),
  };
}
