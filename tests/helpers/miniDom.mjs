/**
 * A page's HTML as a small DOM under Node: tags, attributes, innerHTML, form
 * values, the selectors the pages use, and events that capture and bubble.
 * No layout, styles or default actions apart from submit buttons and boxes.
 */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', deg: '°', sup2: '²', sup3: '³', middot: '·', times: '×', minus: '−', micro: 'µ', mdash: '—', ndash: '–' };
const decode = text => text.replace(/&(#x?[\da-f]+|\w+);/gi, (whole, name) => {
  if (name[0] !== '#') return ENTITIES[name] ?? whole;
  return String.fromCodePoint(/^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10));
});
const camel = name => name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
const kebab = name => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);

// --- Selectors ---------------------------------------------------------
const compiled = new Map();
function compile(selector) {
  if (compiled.has(selector)) return compiled.get(selector);
  const alternatives = [];
  let steps = [{ join: ' ', tests: [] }];
  let rest = selector.trim();
  const take = pattern => {
    const match = rest.match(pattern);
    if (match) rest = rest.slice(match[0].length);
    return match;
  };
  while (rest) {
    let match;
    const { tests } = steps[steps.length - 1];
    if (take(/^\s*,\s*/)) { alternatives.push(steps); steps = [{ join: ' ', tests: [] }]; }
    else if ((match = take(/^\s*([>+~])\s*/))) steps.push({ join: match[1], tests: [] });
    else if (take(/^\s+/)) steps.push({ join: ' ', tests: [] });
    else if (take(/^\*/)) tests.push(() => true);
    else if ((match = take(/^[a-z][\w-]*/i))) { const tag = match[0].toUpperCase(); tests.push(el => el.tagName.toUpperCase() === tag); }
    else if ((match = take(/^#([\w-]+)/))) { const id = match[1]; tests.push(el => el.id === id); }
    else if ((match = take(/^\.([\w-]+)/))) { const name = match[1]; tests.push(el => el.classList.contains(name)); }
    else if ((match = take(/^\[([\w-]+)(?:([~*^$|]?)=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*i?)?\]/))) {
      const [, name, how, a, b, c] = match;
      const wanted = a ?? b ?? c;
      tests.push(el => {
        const value = el.getAttribute(name);
        if (value === null) return false;
        if (wanted === undefined) return true;
        if (how === '~') return value.split(/\s+/).includes(wanted);
        if (how === '*') return value.toLowerCase().includes(wanted.toLowerCase());
        if (how === '^') return value.startsWith(wanted);
        if (how === '$') return value.endsWith(wanted);
        return value === wanted;
      });
    } else if ((match = take(/^:not\(([^)]*)\)/))) { const inner = match[1]; tests.push(el => !el.matches(inner)); }
    else if (take(/^:scope/)) tests.push((el, scope) => el === scope);
    else if (take(/^:checked/)) tests.push(el => el.checked === true || el.selected === true);
    else if (take(/^:required/)) tests.push(el => el.hasAttribute('required'));
    else if (take(/^:first-child/)) tests.push(el => el.parentElement?.children[0] === el);
    else if (take(/^:last-child/)) tests.push(el => el.parentElement?.lastElementChild === el);
    else throw new Error(`miniDom does not know the selector ${selector}`);
  }
  alternatives.push(steps);
  compiled.set(selector, alternatives);
  return alternatives;
}

function stepMatches(el, steps, index, scope) {
  if (!steps[index].tests.every(test => test(el, scope))) return false;
  if (index === 0) return true;
  const { join } = steps[index];
  if (join === '>') return Boolean(el.parentElement) && stepMatches(el.parentElement, steps, index - 1, scope);
  if (join === '+') return Boolean(el.previousElementSibling) && stepMatches(el.previousElementSibling, steps, index - 1, scope);
  for (let up = el.parentElement; up; up = up.parentElement) if (stepMatches(up, steps, index - 1, scope)) return true;
  return false;
}
const matchesSelector = (el, selector, scope = null) => compile(selector).some(steps => stepMatches(el, steps, steps.length - 1, scope));

// --- Nodes -------------------------------------------------------------
const observers = new Set();
/** Child and text changes, told once per turn as a browser does. */
export class MiniMutationObserver {
  constructor(callback) { this.callback = callback; this.targets = []; this.records = []; }
  observe(target) { this.targets.push(target); observers.add(this); }
  disconnect() { this.targets = []; observers.delete(this); }
  takeRecords() { return []; }
}
function mutated(target, addedNodes = [], removedNodes = []) {
  observers.forEach(observer => {
    if (!observer.targets.some(watched => watched.contains(target))) return;
    if (observer.records.push({ target, addedNodes, removedNodes }) > 1) return;
    queueMicrotask(() => { const records = observer.records.splice(0); if (observer.targets.length) observer.callback(records, observer); });
  });
}

class Listeners {
  constructor() { this.map = new Map(); }
  addEventListener(type, listener, options) {
    if (!this.map.has(type)) this.map.set(type, []);
    this.map.get(type).push({ listener, capture: options === true || options?.capture === true, once: options?.once === true });
  }
  removeEventListener(type, listener) { this.map.set(type, (this.map.get(type) || []).filter(entry => entry.listener !== listener)); }
  hear(event, phase) {
    for (const entry of [...(this.map.get(event.type) || [])]) {
      if (event.stopped === 'now') return;
      if (phase !== 'target' && entry.capture !== (phase === 'capture')) continue;
      if (entry.once) this.removeEventListener(event.type, entry.listener);
      event.currentTarget = this;
      if (typeof entry.listener === 'function') entry.listener.call(this, event); else entry.listener?.handleEvent(event);
    }
  }
}

export class MiniEvent {
  constructor(type, options = {}) { Object.assign(this, options, { type }); this.defaultPrevented = false; this.stopped = ''; }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped ||= 'after'; }
  stopImmediatePropagation() { this.stopped = 'now'; }
}

class TextNode {
  constructor(text) { this.nodeType = 3; this.data = text; this.parentElement = null; }
  get textContent() { return this.data; }
  set textContent(text) { this.data = String(text); if (this.parentElement) mutated(this.parentElement); }
  get parentNode() { return this.parentElement; }
  remove() { this.parentElement?.removeChild(this); }
}

export class MiniElement extends Listeners {
  constructor(tag, document) {
    super();
    this.nodeType = 1;
    this.localName = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = document;
    this.childNodes = [];
    this.parentElement = null;
    this.attrs = new Map();
    this.props = {};
    this.style = new Proxy({ setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; }, getPropertyValue() { return ''; } }, {});
    const element = this;
    this.dataset = new Proxy({}, {
      get: (_target, name) => (typeof name === 'string' ? element.getAttribute(`data-${kebab(name)}`) ?? undefined : undefined),
      set: (_target, name, value) => { element.setAttribute(`data-${kebab(name)}`, value); return true; },
      has: (_target, name) => element.hasAttribute(`data-${kebab(name)}`),
      deleteProperty: (_target, name) => { element.removeAttribute(`data-${kebab(name)}`); return true; }
    });
    this.classList = {
      list: () => (element.getAttribute('class') || '').split(/\s+/).filter(Boolean),
      contains(name) { return this.list().includes(name); },
      add(...names) { element.setAttribute('class', [...new Set([...this.list(), ...names])].join(' ')); },
      remove(...names) { element.setAttribute('class', this.list().filter(name => !names.includes(name)).join(' ')); },
      toggle(name, force) { const on = force === undefined ? !this.contains(name) : Boolean(force); if (on) this.add(name); else this.remove(name); return on; }
    };
  }

  // Attributes
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  removeAttribute(name) { this.attrs.delete(name); }
  hasAttribute(name) { return this.attrs.has(name); }
  toggleAttribute(name, on = !this.hasAttribute(name)) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }

  // Tree
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get childElementCount() { return this.children.length; }
  get parentNode() { return this.parentElement; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  sibling(step) { const all = this.parentElement?.children || []; return all[all.indexOf(this) + step] || null; }
  get nextElementSibling() { return this.sibling(1); }
  get previousElementSibling() { return this.parentElement?.children.indexOf(this) > 0 ? this.sibling(-1) : null; }
  get isConnected() { return this.ownerDocument.documentElement.contains(this); }
  contains(node) { for (let up = node; up; up = up.parentElement) if (up === this) return true; return false; }
  insertAt(index, nodes) {
    const flat = nodes.flatMap(node => (node?.isFragment ? [...node.childNodes] : [typeof node === 'object' ? node : new TextNode(String(node))]));
    const before = this.childNodes[index] || null;
    flat.forEach(node => { if (node !== before) node.remove(); });
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, ...flat.filter(node => node !== before));
    flat.forEach(node => { node.parentElement = this.isFragment ? null : this; });
    if (this.isFragment) flat.forEach(node => { node.parentElement = this; });
    if (flat.length) mutated(this, flat);
  }
  append(...nodes) { this.insertAt(this.childNodes.length, nodes); }
  prepend(...nodes) { this.insertAt(0, nodes); }
  appendChild(node) { this.append(node); return node; }
  insertBefore(node, before) { this.insertAt(before ? this.childNodes.indexOf(before) : this.childNodes.length, [node]); return node; }
  removeChild(node) { this.childNodes.splice(this.childNodes.indexOf(node), 1); node.parentElement = null; mutated(this, [], [node]); return node; }
  remove() { if (this.parentElement) this.parentElement.removeChild(this); }
  before(...nodes) { this.parentElement.insertAt(this.parentElement.childNodes.indexOf(this), nodes); }
  after(...nodes) { this.parentElement.insertAt(this.parentElement.childNodes.indexOf(this) + 1, nodes); }
  replaceWith(...nodes) { this.before(...nodes); this.remove(); }
  replaceChildren(...nodes) { [...this.childNodes].forEach(node => node.remove()); this.append(...nodes); }
  insertAdjacentElement(where, element) {
    ({ beforebegin: () => this.before(element), afterbegin: () => this.prepend(element), beforeend: () => this.append(element), afterend: () => this.after(element) })[where]();
    return element;
  }
  insertAdjacentHTML(where, html) {
    const nodes = parse(html, this.ownerDocument);
    ({ beforebegin: () => this.before(...nodes), afterbegin: () => this.prepend(...nodes), beforeend: () => this.append(...nodes), afterend: () => this.after(...nodes) })[where]();
  }
  cloneNode(deep) {
    const copy = new MiniElement(this.localName, this.ownerDocument);
    this.attrs.forEach((value, name) => copy.setAttribute(name, value));
    if (deep) this.childNodes.forEach(node => copy.append(node.nodeType === 3 ? new TextNode(node.data) : node.cloneNode(true)));
    return copy;
  }
  get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
  set textContent(text) { this.replaceChildren(...(text === null || text === '' ? [] : [new TextNode(String(text))])); }
  get innerText() { return this.textContent; }
  get innerHTML() { return this.childNodes.map(node => (node.nodeType === 3 ? node.data : `<${node.localName}>${node.innerHTML}</${node.localName}>`)).join(''); }
  set innerHTML(html) { this.replaceChildren(...parse(String(html), this.ownerDocument)); delete this.props.value; }
  get content() { return this; }

  // Selectors
  matches(selector) { return matchesSelector(this, selector); }
  closest(selector) { for (let up = this; up; up = up.parentElement) if (up.matches(selector)) return up; return null; }
  querySelectorAll(selector) {
    const found = [];
    const walk = el => el.children.forEach(child => { if (matchesSelector(child, selector, this)) found.push(child); walk(child); });
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getElementsByTagName(tag) { return this.querySelectorAll(tag); }

  // Forms
  get type() {
    if (this.localName === 'select') return 'select-one';
    if (this.localName === 'textarea') return 'textarea';
    return this.getAttribute('type') || (this.localName === 'input' ? 'text' : this.localName === 'button' ? 'submit' : '');
  }
  set type(value) { this.setAttribute('type', value); }
  get options() { return this.querySelectorAll('option'); }
  get selectedIndex() { return this.options.indexOf(this.selectedOptions[0]); }
  set selectedIndex(index) { this.value = this.options[index]?.value ?? ''; }
  get selectedOptions() { return this.options.filter(option => option.value === this.value).slice(0, 1); }
  get selected() { return this.localName === 'option' && this.closest('select')?.value === this.value; }
  set selected(on) { if (on) { this.setAttribute('selected', ''); const select = this.closest('select'); if (select) select.value = this.value; } }
  get value() {
    if (this.localName === 'option') return this.getAttribute('value') ?? this.textContent.trim();
    if (this.localName === 'select') {
      if (this.props.value !== undefined) return this.props.value;
      return (this.options.find(option => option.hasAttribute('selected')) || this.options[0])?.value ?? '';
    }
    if (this.props.value !== undefined) return this.props.value;
    if (this.localName === 'textarea') return this.textContent;
    return this.getAttribute('value') ?? (['checkbox', 'radio'].includes(this.type) ? 'on' : '');
  }
  set value(next) {
    const text = next === null || next === undefined ? '' : String(next);
    if (this.localName === 'option') this.setAttribute('value', text);
    else if (this.localName === 'select') this.props.value = this.options.some(option => option.value === text) ? text : '';
    // A number box refuses text that is not a number.
    else this.props.value = this.type === 'number' && text !== '' && !Number.isFinite(Number(text)) ? '' : text;
  }
  get checked() { return ['checkbox', 'radio'].includes(this.type) ? this.props.checked ?? this.hasAttribute('checked') : undefined; }
  set checked(on) { this.props.checked = Boolean(on); }
  get files() { return this.type === 'file' ? [] : undefined; }
  get form() { return this.hasAttribute('form') ? this.ownerDocument.getElementById(this.getAttribute('form')) : this.closest('form'); }
  get elements() {
    const fields = this.querySelectorAll('input,select,textarea,button,fieldset');
    fields.namedItem = name => fields.find(field => field.name === name || field.id === name) || null;
    return new Proxy(fields, { get: (list, name) => (name in list ? list[name] : typeof name === 'string' ? list.namedItem(name) ?? undefined : undefined) });
  }
  get willValidate() { return !this.disabled; }
  get validity() { return { valid: this.checkValidity() }; }
  get validationMessage() { return this.checkValidity() ? '' : 'Please fill out this field.'; }
  checkValidity() {
    if (this.localName === 'form') return this.elements.every(field => field.checkValidity());
    return this.disabled || !this.hasAttribute('required') || this.value !== '';
  }
  reportValidity() { return this.checkValidity(); }
  setCustomValidity() {}
  reset() { if (this.dispatchEvent(new MiniEvent('reset', { bubbles: true }))) this.elements.forEach(field => { field.props = {}; }); }

  // Events
  dispatchEvent(event) {
    if (!(event instanceof MiniEvent)) throw new TypeError('dispatchEvent needs an Event');
    event.target = this;
    const path = [];
    for (let up = this.parentElement; up; up = up.parentElement) path.push(up);
    path.push(this.ownerDocument);
    // As in a browser, the window hears an event of the page last.
    if (this.ownerDocument.windowTarget && this !== this.ownerDocument.windowTarget) path.push(this.ownerDocument.windowTarget);
    [...path].reverse().forEach(node => { if (!event.stopped) node.hear(event, 'capture'); });
    if (!event.stopped) { this[`on${event.type}`]?.(event); this.hear(event, 'target'); }
    if (event.bubbles) path.forEach(node => { if (!event.stopped) node.hear(event, 'bubble'); });
    return !event.defaultPrevented;
  }
  click() {
    if (this.disabled) return;
    const checks = this.type === 'checkbox' && this.localName === 'input';
    if (checks) this.checked = !this.checked;
    const go = this.dispatchEvent(new MiniEvent('click', { bubbles: true, cancelable: true }));
    if (checks) ['input', 'change'].forEach(type => this.dispatchEvent(new MiniEvent(type, { bubbles: true })));
    else if (go && this.type === 'submit' && this.form) this.form.requestSubmit();
  }
  requestSubmit() { if (this.hasAttribute('novalidate') || this.checkValidity()) this.dispatchEvent(new MiniEvent('submit', { bubbles: true, cancelable: true })); }
  focus() { this.ownerDocument.activeElement = this; }
  blur() {}
  select() {}
  scrollIntoView() {}
  getContext() { return new Proxy({}, { get: (_t, name) => (name === 'measureText' ? () => ({ width: 0 }) : name === 'canvas' ? this : () => ({ addColorStop() {} })), set: () => true }); }
  toDataURL() { return 'data:image/png;base64,'; }
  getBoundingClientRect() { return { top: 0, left: 0, right: 800, bottom: 400, width: 800, height: 400, x: 0, y: 0 }; }
  getClientRects() { return [this.getBoundingClientRect()]; }
  get width() { return Number(this.getAttribute('width')) || 800; }
  set width(value) { this.setAttribute('width', value); }
  get height() { return Number(this.getAttribute('height')) || 400; }
  set height(value) { this.setAttribute('height', value); }
  get offsetWidth() { return 100; }
  get offsetHeight() { return 20; }
  get clientWidth() { return 800; }
  get clientHeight() { return 400; }

  // Tables
  get tBodies() { return this.children.filter(child => child.localName === 'tbody'); }
  get tHead() { return this.children.find(child => child.localName === 'thead') || null; }
  get rows() { return this.querySelectorAll('tr'); }
  get cells() { return this.children.filter(child => /^t[dh]$/.test(child.localName)); }
  get rowIndex() { return this.closest('table')?.rows.indexOf(this) ?? -1; }
  get cellIndex() { return this.parentElement?.cells.indexOf(this) ?? -1; }
  createTHead() { if (!this.tHead) this.prepend(new MiniElement('thead', this.ownerDocument)); return this.tHead; }
  createTBody() { return this.appendChild(new MiniElement('tbody', this.ownerDocument)); }
  insertRow(index = -1) { return this.insertBefore(new MiniElement('tr', this.ownerDocument), index < 0 ? null : this.rows[index] || null); }
  insertCell(index = -1) { return this.insertBefore(new MiniElement('td', this.ownerDocument), index < 0 ? null : this.cells[index] || null); }
  deleteRow(index) { this.rows.at(index)?.remove(); }
}
for (const name of ['id', 'name', 'title', 'href', 'src', 'placeholder', 'htmlFor', 'min', 'max', 'step', 'role', 'download', 'rel', 'target', 'lang']) {
  const attribute = name === 'htmlFor' ? 'for' : name;
  Object.defineProperty(MiniElement.prototype, name, { get() { return this.getAttribute(attribute) || ''; }, set(value) { this.setAttribute(attribute, value); } });
}
for (const name of ['hidden', 'disabled', 'required', 'open', 'multiple', 'readOnly']) {
  const attribute = name.toLowerCase();
  Object.defineProperty(MiniElement.prototype, name, { get() { return this.hasAttribute(attribute); }, set(on) { this.toggleAttribute(attribute, Boolean(on)); } });
}

function parse(html, document) {
  const top = { children: [] };
  const stack = [{ nodes: top.children, tag: '' }];
  const add = node => { const { element, nodes } = stack[stack.length - 1]; if (element) element.append(node); else nodes.push(node); };
  const token = /<!--[\s\S]*?-->|<!\w[^>]*>|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
  let at = 0;
  let match;
  const text = value => { if (value) add(new TextNode(decode(value))); };
  while ((match = token.exec(html))) {
    text(html.slice(at, match.index));
    at = token.lastIndex;
    const [, closing, tag, attributes, selfClosing] = match;
    if (closing) {
      const index = stack.findLastIndex(entry => entry.tag === closing.toLowerCase());
      if (index > 0) stack.length = index;
    } else if (tag) {
      const name = tag.toLowerCase();
      const current = stack[stack.length - 1].tag;
      if ((name === 'option' && current === 'option') || (/^(td|th)$/.test(name) && /^(td|th)$/.test(current)) || (name === 'li' && current === 'li')) stack.pop();
      const element = document.createElement(name);
      for (const [, key, , a, b, c] of attributes.matchAll(/([^\s=]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) element.setAttribute(key, decode(a ?? b ?? c ?? ''));
      add(element);
      if (RAW.has(name)) {
        const end = html.toLowerCase().indexOf(`</${name}`, at);
        element.append(new TextNode(name === 'script' ? '' : decode(html.slice(at, end < 0 ? undefined : end))));
        at = end < 0 ? html.length : html.indexOf('>', end) + 1;
        token.lastIndex = at;
      } else if (!VOID.has(name) && !selfClosing) stack.push({ element, tag: name });
    }
  }
  text(html.slice(at));
  return top.children;
}

export class MiniDocument extends Listeners {
  constructor(html) {
    super();
    this.nodeType = 9;
    this.readyState = 'loading';
    this.visibilityState = 'visible';
    this.activeElement = null;
    this.title = '';
    this.cookie = '';
    this.documentElement = new MiniElement('html', this);
    const nodes = parse(html, this).filter(node => node.nodeType === 1);
    const root = nodes.find(node => node.localName === 'html');
    this.documentElement.append(...(root ? [...root.childNodes] : nodes));
    this.head = this.querySelector('head');
    this.body = this.querySelector('body');
    this.baseURI = 'https://app.test/';
    // form.fieldName, which some pages read.
    this.querySelectorAll('form').forEach(form => form.elements.forEach(field => {
      [field.id, field.name].filter(name => name && !(name in form)).forEach(name => Object.defineProperty(form, name, { configurable: true, get: () => form.elements.namedItem(name) }));
    }));
  }
  createElement(tag) { return new MiniElement(tag, this); }
  createElementNS(_namespace, tag) { return new MiniElement(tag, this); }
  createTextNode(text) { return new TextNode(String(text)); }
  createComment() { return new TextNode(''); }
  createDocumentFragment() { return Object.assign(new MiniElement('fragment', this), { isFragment: true }); }
  getElementById(id) { return this.documentElement.querySelectorAll(`#${id}`)[0] || null; }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  getElementsByTagName(tag) { return this.querySelectorAll(tag); }
  contains(node) { return this.documentElement.contains(node); }
  dispatchEvent(event) { event.target ??= this; this.hear(event, 'target'); return !event.defaultPrevented; }
}
