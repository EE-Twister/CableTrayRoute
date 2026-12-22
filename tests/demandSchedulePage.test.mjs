/**
 * Runs the Demand Schedule page script against a small stand-in for the DOM: the table must not show
 * "undefined", and a CSV exported straight after a run must be labelled as a current run.
 */
import assert from 'node:assert/strict';

const elements = new Map();
function element(id) {
  if (!elements.has(id)) {
    elements.set(id, {
      id, value: '', innerHTML: '', hidden: true, disabled: false, style: {}, dataset: {}, listeners: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      setAttribute() {}, getAttribute: () => null, removeAttribute() {}, appendChild() {}, remove() {},
      querySelector: () => null, querySelectorAll: () => [], focus() {}, click() {},
      fire(type) { (this.listeners[type] || []).forEach(fn => fn({ target: this })); },
    });
  }
  return elements.get(id);
}
const store = new Map();
const storage = {
  getItem: key => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
  key: i => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const ready = [];
globalThis.localStorage = storage;
globalThis.sessionStorage = storage;
globalThis.document = {
  body: element('body'), documentElement: element('html'), readyState: 'complete',
  getElementById: element, createElement: tag => element(`new-${tag}`),
  querySelector: () => null, querySelectorAll: () => [],
  addEventListener(type, fn) { if (type === 'DOMContentLoaded') ready.push(fn); },
  removeEventListener() {}, dispatchEvent() {},
};
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
globalThis.CustomEvent ||= class { constructor(type, init) { Object.assign(this, { type, ...init }); } };
for (const name of ['initSettings', 'initDarkMode', 'initCompactMode', 'initHelpModal', 'initNavToggle']) globalThis[name] = () => {};
let csv = null;
URL.createObjectURL = blob => { csv = blob; return 'blob:test'; };
URL.revokeObjectURL = () => {};

const { setLoads } = await import('../dataStore.mjs');
await import('../src/pages/demandschedule.js');
setLoads([
  { tag: 'R1', source: 'P1', kw: '20', loadType: 'receptacle', powerFactor: '1' },
  { tag: 'L1', source: 'P1', kw: '40', loadType: 'lighting', powerFactor: '1' },
]);
element('mode-select').value = 'nec';
element('profile-select').value = 'commercial';
element('lighting-occupancy-select').value = 'hotel';
ready.forEach(fn => fn());

element('run-btn').fire('click');
const table = element('results').innerHTML;
assert.ok(table.includes('R1'), 'the results table is drawn');
assert.ok(!/undefined|NaN/.test(table), 'no cell reads "undefined"');
assert.equal((table.match(/<th /g) || []).length, (table.split('<tbody>')[1].split('</tr>')[0].match(/<td/g) || []).length);

element('export-btn').fire('click');
assert.ok(csv, 'the CSV was built');
const text = await csv.text();
assert.ok(!/withheld/.test(text), `an export straight after a run is not withheld:\n${text}`);

// Changing the occupancy clears the run, so an old result can't be read under the new setting.
element('lighting-occupancy-select').value = 'warehouse';
element('lighting-occupancy-select').fire('change');
assert.equal(element('results').innerHTML, '');
assert.equal(element('export-btn').disabled, true);
console.log('demand schedule page: ok');
