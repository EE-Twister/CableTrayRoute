/**
 * Opens one of the app's pages under Node the way a person does who has no
 * project: the page's own HTML (miniDom.mjs) and its own script. A test sets
 * what is typed, presses the page's button and reads what the page shows.
 * The app counts jsdom and ?e2e as an open project, so neither is used here.
 * With `project` the page opens on that project, after `before` has filled it.
 * With `storage`, from a page's storage(), it opens as that page does after a reload.
 * One page per process: the app's modules keep the page's state.
 */
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import './builtVendorModule.mjs';
import { MiniDocument, MiniElement, MiniEvent, MiniMutationObserver } from './miniDom.mjs';

const root = new URL('../../', import.meta.url);
const quiet = () => {};
// The page bundles take JSON files as plain imports.
registerHooks({
  load: (url, context, next) => next(url, url.endsWith('.json') ? { ...context, importAttributes: { type: 'json' } } : context)
});
/** Stands in for a chart library: every call answers with itself. */
const chart = new Proxy(quiet, { get: (_target, name) => (name === Symbol.toPrimitive ? () => 0 : name === 'then' ? undefined : chart), apply: () => chart });
/** Only drawings are SVG elements. With every element counted as one, the summary above a results table missed the first draw. */
class MiniSvgElement { static [Symbol.hasInstance](node) { return node instanceof MiniElement && Boolean(node.closest('svg')); } }
export const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

function memoryStorage(saved = []) {
  const items = new Map(saved);
  return {
    get length() { return items.size; },
    key: index => [...items.keys()][index] ?? null,
    getItem: key => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: key => { items.delete(key); },
    clear: () => items.clear(),
    keys: () => [...items.keys()],
    entries: () => [...items],
    text: () => [...items.values()].join('\n')
  };
}

export async function openBlankPage({ html, scripts, project = '', before = quiet, storage = null }) {
  const document = new MiniDocument(fs.readFileSync(new URL(html, root), 'utf8'));
  const windowTarget = new MiniElement('window', document);
  document.windowTarget = windowTarget;
  const events = [];
  document.addEventListener('ctr:study-unsaved', event => events.push(event), true);
  document.addEventListener('ctr:project-required', event => events.push(event), true);
  const send = windowTarget.dispatchEvent.bind(windowTarget);
  const location = { search: '', href: `https://app.test/${html}${project && `#${project}`}`, hostname: 'app.test', host: 'app.test', pathname: `/${html}`, origin: 'https://app.test', protocol: 'https:', reload: quiet, assign: quiet, replace: quiet };
  let hash = project && `#${project}`;
  Object.defineProperty(location, 'hash', { enumerable: true, get: () => hash, set: text => { hash = text && `#${String(text).replace(/^#/, '')}`; } });
  const deviceStorage = memoryStorage(storage?.device);
  const tabStorage = memoryStorage(storage?.tab);
  const define = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  const list = {
    window: globalThis, self: globalThis, document, location, innerWidth: 1200, innerHeight: 800, scrollTo: quiet, scrollY: 0,
    history: { replaceState: quiet, pushState: quiet, state: null },
    localStorage: deviceStorage, sessionStorage: tabStorage,
    addEventListener: windowTarget.addEventListener.bind(windowTarget), removeEventListener: windowTarget.removeEventListener.bind(windowTarget),
    dispatchEvent: event => { events.push(event); return send(event); },
    requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener: quiet, removeEventListener: quiet }),
    getComputedStyle: () => ({ getPropertyValue: () => '', display: 'block', visibility: 'visible' }),
    alert: text => { throw new Error(`alert: ${text}`); }, confirm: () => true,
    Event: MiniEvent, CustomEvent: MiniEvent, KeyboardEvent: MiniEvent, MouseEvent: MiniEvent, InputEvent: MiniEvent,
    HTMLElement: MiniElement, Element: MiniElement, SVGElement: MiniSvgElement, Node: MiniElement,
    HTMLCanvasElement: MiniElement,
    MutationObserver: MiniMutationObserver,
    ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
    IntersectionObserver: class { observe() {} disconnect() {} unobserve() {} },
    FormData: class {
      constructor(form) { this.form = form; }
      get(name) { return this.form.elements.namedItem(name)?.value ?? null; }
      entries() { return this.form.querySelectorAll('input,select,textarea').filter(field => field.name).map(field => [field.name, field.value])[Symbol.iterator](); }
    },
    fetch: async () => ({ ok: false, status: 404, text: async () => '', json: async () => ({}) }),
    d3: chart, Plotly: { newPlot: quiet, react: quiet, purge: quiet },
    currentProjectId: project || 'default'
  };
  for (const [name, value] of Object.entries(list)) define(name, value);
  // Checks such as "field instanceof HTMLInputElement" go by the tag.
  for (const tag of ['Input', 'Select', 'TextArea', 'Button', 'Form', 'Table', 'Dialog', 'Details', 'Anchor', 'Image']) {
    const name = { Anchor: 'a', Image: 'img' }[tag] || tag.toLowerCase();
    define(`HTML${tag}Element`, class { static [Symbol.hasInstance](value) { return value?.localName === name; } });
  }
  document.defaultView = globalThis;
  for (const name of ['warn', 'time', 'timeEnd', 'assert', 'info', 'log', 'debug']) console[name] = quiet;
  const problems = [];
  console.error = (...parts) => problems.push(parts.map(part => part?.stack || String(part)).join(' '));

  await before(await import(new URL('dataStore.mjs', root)));
  for (const script of scripts) await import(new URL(script, root));
  process.on('unhandledRejection', error => problems.push(error?.stack || String(error)));
  process.on('uncaughtException', error => problems.push(error?.stack || String(error)));
  document.readyState = 'interactive';
  document.dispatchEvent(new MiniEvent('DOMContentLoaded'));
  // It bubbles to the window. As in a browser, a page script that fails there is only reported.
  try { dispatchEvent(new MiniEvent('DOMContentLoaded')); } catch (error) { problems.push(error.stack); }
  document.readyState = 'complete';
  dispatchEvent(new MiniEvent('load'));
  await wait(60);
  const byId = id => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`${html} has no #${id}`);
    return element;
  };
  return {
    document, events, problems, wait, byId,
    fired: type => events.filter(event => event.type === type),
    type(id, value) {
      const field = byId(id);
      if (typeof value === 'boolean') field.checked = value; else field.value = value;
      ['input', 'change'].forEach(type => field.dispatchEvent(new MiniEvent(type, { bubbles: true })));
    },
    stored: () => deviceStorage.text(),
    storage: () => ({ device: deviceStorage.entries(), tab: tabStorage.entries() }),
    line: () => document.getElementById('unsaved-result-line')
  };
}
