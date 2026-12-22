/**
 * Browser tabs for tests: each tab is a worker thread with its own module
 * instances, page globals and sessionStorage. They share one localStorage, and
 * a write in one tab reaches the others as a `storage` event, as in a browser.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

export class Browser {
  constructor() {
    this.stored = new Map();
    this.tabs = [];
  }

  /** Open a tab. `hash` is its URL hash, for example `#Plant`; `session` its sessionStorage entries. */
  async openTab({ hash = '', session = {} } = {}) {
    const worker = new Worker(new URL(import.meta.url), { workerData: { stored: [...this.stored], hash, session: Object.entries(session) } });
    this.tabs.push(worker);
    const pending = new Map();
    let runs = 0;
    await new Promise((resolve, reject) => {
      worker.once('error', reject);
      worker.on('message', message => {
        if (message.type === 'ready') resolve();
        if (message.type === 'result') pending.get(message.id)(message);
        if (message.type === 'write') {
          if (message.value === null) this.stored.delete(message.key);
          else this.stored.set(message.key, message.value);
          this.tabs.filter(tab => tab !== worker).forEach(tab => tab.postMessage(message));
        }
      });
    });
    /**
     * Run a function in the tab, then let its writes reach the other tabs.
     * The function is sent as text, so it can only use its arguments:
     * `{ store, storage, load, window, document }` and a JSON value.
     */
    return async (fn, input = null) => {
      runs += 1;
      const id = runs;
      const result = await new Promise(resolve => {
        pending.set(id, resolve);
        worker.postMessage({ type: 'run', id, source: fn.toString(), input });
      });
      await Promise.all(this.tabs.map(tab => new Promise(resolve => {
        const settled = message => {
          if (message.type !== 'settled') return;
          tab.off('message', settled);
          resolve();
        };
        tab.on('message', settled);
        tab.postMessage({ type: 'settle' });
      })));
      if (result.error) throw new Error(result.error);
      return result.value;
    };
  }

  async close() {
    await Promise.all(this.tabs.map(tab => tab.terminate()));
  }
}

function fakeStorage(entries, onWrite = () => {}) {
  const values = new Map(entries);
  return {
    values,
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem(key, value) {
      const text = String(value);
      if (values.get(key) === text) return;
      values.set(key, text);
      onWrite(key, text);
    },
    removeItem(key) {
      if (!values.delete(key)) return;
      onWrite(key, null);
    }
  };
}

function eventTarget() {
  const listeners = {};
  return {
    addEventListener(type, listener) { (listeners[type] ??= []).push(listener); },
    removeEventListener(type, listener) { listeners[type] = (listeners[type] || []).filter(entry => entry !== listener); },
    dispatchEvent(event) { [...(listeners[event.type] || [])].forEach(listener => listener(event)); return true; }
  };
}

function fakeElement(tagName) {
  return {
    ...eventTarget(),
    tagName, className: '', textContent: '', children: [], style: {}, dataset: {}, attributes: {},
    get firstChild() { return this.children[0] ?? null; },
    setAttribute(name, value) { this.attributes[name] = value; },
    append(...nodes) { nodes.forEach(node => this.appendChild(node)); },
    appendChild(node) { node.parent = this; this.children.push(node); return node; },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); },
    querySelector(selector) {
      for (const child of this.children) {
        if (`.${child.className}` === selector) return child;
        const found = child.querySelector(selector);
        if (found) return found;
      }
      return null;
    }
  };
}

async function runTab() {
  const { stored, hash, session: sessionEntries } = workerData;
  const local = fakeStorage(stored, (key, value) => parentPort.postMessage({ type: 'write', key, value }));
  const session = fakeStorage(sessionEntries);
  // The page sits at the repository root, so dist/vendor modules resolve.
  const root = new URL('../../', import.meta.url);
  let currentHash = hash;
  const location = {
    href: `${new URL('index.html', root).href}${hash}`,
    get hash() { return currentHash; },
    // As a browser does, whether or not the "#" is given.
    set hash(value) { currentHash = value ? `#${String(value).replace(/^#/, '')}` : ''; },
    search: '', hostname: 'app.test', origin: 'https://app.test', pathname: '/index.html', reload() {}
  };
  const body = fakeElement('body');
  globalThis.localStorage = local;
  globalThis.sessionStorage = session;
  globalThis.location = location;
  globalThis.window = { ...eventTarget(), location, localStorage: local, sessionStorage: session, currentProjectId: '', navigator: { userAgent: 'node' } };
  globalThis.document = {
    ...eventTarget(), body, head: fakeElement('head'), documentElement: fakeElement('html'), readyState: 'loading',
    createElement: fakeElement,
    querySelector: selector => body.querySelector(selector),
    querySelectorAll: () => [],
    getElementById: () => null
  };
  globalThis.CustomEvent ??= class CustomEvent extends Event {
    constructor(type, init) { super(type); this.detail = init?.detail; }
  };
  console.warn = () => {};
  const load = path => import(new URL(path, root));
  const storage = await load('projectStorage.js');
  await storage.initializeProjectStorage();
  const store = await load('dataStore.mjs');

  parentPort.on('message', async message => {
    if (message.type === 'settle') parentPort.postMessage({ type: 'settled' });
    if (message.type === 'write') {
      if (message.value === null) local.values.delete(message.key);
      else local.values.set(message.key, message.value);
      window.dispatchEvent({ type: 'storage', key: message.key, newValue: message.value });
    }
    if (message.type === 'run') {
      try {
        const fn = new Function(`return (${message.source});`)();
        const value = await fn({ store, storage, load, window: globalThis.window, document: globalThis.document }, message.input);
        parentPort.postMessage({ type: 'result', id: message.id, value: JSON.parse(JSON.stringify(value ?? null)) });
      } catch (error) {
        parentPort.postMessage({ type: 'result', id: message.id, error: error.stack });
      }
    }
  });
  parentPort.postMessage({ type: 'ready' });
}

if (!isMainThread && workerData?.stored) await runTab();
