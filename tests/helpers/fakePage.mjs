/**
 * Runs one of the app's schedule pages under Node: the real page script on the
 * stand-in DOM of fakeTableDom.mjs, with an element for every id in the page's
 * HTML. Layout, bubbling and innerHTML are not modelled; `type()` and
 * `change()` send events to the cell and to its table.
 *
 *   const page = await openFakePage({ html: 'racewayschedule.html', script: 'src/racewayschedule.js', before: store => {...} });
 */
import fs from 'node:fs';
import { FakeDocument, FakeElement, installFakeTableDom } from './fakeTableDom.mjs';

const root = new URL('../../', import.meta.url);
const quiet = () => {};
export const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

function extendElements() {
  const proto = FakeElement.prototype;
  Object.assign(proto, {
    insertAdjacentElement(_position, child) { return this.appendChild(child); },
    insertAdjacentHTML: quiet, scrollIntoView: quiet, after: quiet, showModal: quiet, close: quiet,
    before(...nodes) { nodes.forEach(node => this.parentElement?.insertBefore(node, this)); },
    prepend(...nodes) { nodes.forEach(node => this.appendChild(node)); },
    replaceChildren(...nodes) { this.children = []; nodes.forEach(node => this.appendChild(node)); },
    removeChild(child) { child.remove(); return child; },
    replaceWith(node) { const parent = this.parentElement; parent?.insertBefore(node, this); this.remove(); },
    cloneNode() { return this.ownerDocument.createElement(this.tagName.toLowerCase()); },
    toggleAttribute: quiet, getContext: () => null, matches(selector) { return /^\w+$/.test(selector) && this.tagName === selector.toUpperCase(); },
    getClientRects: () => [{}], checkValidity: () => true, reportValidity: () => true, setCustomValidity: quiet
  });
  // The page's elements are not nested here, so "#id" inside one is looked up in the page.
  const { querySelector } = proto;
  if (!proto.findsIds) {
    proto.findsIds = true;
    proto.querySelector = function find(selector) {
      const [, id] = String(selector).match(/^#([\w-]+)$/) || [];
      return id ? this.ownerDocument.getElementById(id) : querySelector.call(this, selector);
    };
  }
  Object.defineProperty(proto, 'tHead', { configurable: true, get() { return this.children.find(child => child.tagName === 'THEAD') || null; } });
}

// An input holds text, as in a browser. A select starts on its first option and
// goes blank when it is given a value it has no option for.
export function makeField(element) {
  let value = '';
  let chosen = false;
  const offered = text => element.tagName !== 'SELECT' || element.options.some(option => String(option.value ?? option.textContent) === text);
  Object.defineProperty(element, 'value', {
    get: () => (chosen || element.tagName !== 'SELECT' ? value : String(element.options[0]?.value ?? '')),
    set(next) {
      const text = next === null || next === undefined ? '' : String(next);
      value = offered(text) ? text : '';
      chosen = true;
    }
  });
  return element;
}

export async function openFakePage({ html, script, before = quiet, files = {}, project = 'Plant', search = '' }) {
  const document = installFakeTableDom();
  extendElements();
  const create = document.createElement.bind(document);
  document.createElement = tag => (/^(input|select|textarea)$/i.test(tag) ? makeField(create(tag)) : create(tag));
  document.createTextNode = text => Object.assign(create('span'), { textContent: text });
  document.createElementNS = (_ns, tag) => create(tag);
  document.documentElement = create('html');
  document.head = create('head');
  const markup = fs.readFileSync(new URL(html, root), 'utf8');
  for (const [, tag, id] of markup.matchAll(/<(\w+)[^>]*?\sid="([^"]+)"[^>]*>/g)) {
    const element = document.createElement(tag);
    element.id = id;
    document.body.appendChild(element);
    if (tag !== 'table') continue;
    const head = element.createTHead();
    head.insertRow = () => head.appendChild(create('tr'));
    const row = head.insertRow();
    const headerCells = (markup.slice(markup.indexOf(`id="${id}"`)).split('</thead>')[0].match(/<th\b/g) || []).length;
    for (let i = 0; i < headerCells; i += 1) row.appendChild(create('th'));
    element.createTBody();
  }
  // "#id" and "#id tag", which the pages use on the document.
  const find = document.querySelector.bind(document);
  document.querySelector = selector => {
    const [, id, , child] = String(selector).match(/^#([\w-]+)(\s+(\w+))?$/) || [];
    if (!id) return /^[\w.[]/.test(selector) ? find(selector) : null;
    const element = document.getElementById(id);
    return child ? element?.querySelector(child) || null : element;
  };

  const windowListeners = new Map();
  const location = { search, href: `https://app.test/${html}#${project}`, hash: `#${project}`, hostname: 'app.test', pathname: `/${html}`, origin: 'https://app.test', protocol: 'https:', reload: quiet };
  Object.assign(globalThis, {
    window: globalThis, location, currentProjectId: project, innerWidth: 1200, innerHeight: 800, pageXOffset: 0, pageYOffset: 0,
    addEventListener: (type, listener) => windowListeners.set(type, [...(windowListeners.get(type) || []), listener]),
    removeEventListener: quiet, dispatchEvent: () => true,
    requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener: quiet, removeEventListener: quiet }),
    HTMLElement: FakeElement, Element: FakeElement, Node: FakeElement, HTMLInputElement: FakeElement, HTMLSelectElement: FakeElement,
    MutationObserver: class { observe() {} disconnect() {} },
    fetch: async path => {
      const text = files[path] ?? null;
      return { ok: text !== null, status: text === null ? 404 : 200, text: async () => text, json: async () => JSON.parse(text) };
    }
  });
  globalThis.Event = class { constructor(type, options = {}) { Object.assign(this, options); this.type = type; } preventDefault() { this.defaultPrevented = true; } stopPropagation() {} stopImmediatePropagation() {} };
  globalThis.CustomEvent = class extends globalThis.Event {};
  console.assert = quiet;
  console.warn = quiet;
  console.time = quiet;
  console.timeEnd = quiet;

  const store = await import(new URL('dataStore.mjs', root));
  before(store);
  const problems = [];
  await import(new URL(script, root));
  for (const listener of document.listeners.get('DOMContentLoaded') || []) {
    try {
      await listener({ type: 'DOMContentLoaded' });
    } catch (error) {
      // The assistant panel is built from an HTML string.
      if (!/copilot/.test(error.stack)) problems.push(error);
    }
  }
  await wait(20);

  const send = (tableId, type, target) => {
    const table = document.getElementById(tableId);
    if (!target.pageCloset) {
      const closest = target.closest.bind(target);
      target.pageCloset = true;
      target.closest = selector => (selector === `#${tableId}` ? table : closest(selector));
    }
    target.dispatchEvent({ type, target });
    [table.tBodies[0], table].forEach(element => (element.listeners.get(type) || []).forEach(listener => listener({ type, target })));
  };
  return {
    document, store, problems, wait,
    body: tableId => document.getElementById(tableId).tBodies[0],
    /** The control of a TableManager cell. */
    cell: (tableId, row, name) => document.getElementById(tableId).tBodies[0].rows[row].querySelector(`[name="${name}"]`),
    /** Type text one character at a time, then leave the cell. `pause` is the time between keys. */
    async type(tableId, field, text, { pause = 0, leave = true } = {}) {
      send(tableId, 'focusin', field);
      for (let i = 1; i <= text.length; i += 1) {
        field.value = text.slice(0, i);
        send(tableId, 'input', field);
        if (pause) await wait(pause);
      }
      if (leave) send(tableId, 'change', field);
    },
    press: id => document.getElementById(id).click(),
    leavePage: () => (windowListeners.get('pagehide') || []).forEach(listener => listener({ type: 'pagehide' })),
    fire: (type, detail) => document.dispatchEvent({ type, detail })
  };
}

export { FakeDocument };
