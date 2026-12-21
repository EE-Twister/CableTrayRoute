/**
 * A concurrent-save conflict toast offers Keep mine / Use theirs, stays up
 * until one is chosen, and calls the client's resolveConflict with it.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

class MockElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.className = '';
    this.textContent = '';
    this.style = {};
    this.attrs = {};
    this.children = [];
    this.listeners = {};
  }
  setAttribute(name, value) { this.attrs[name] = value; }
  getAttribute(name) { return this.attrs[name] ?? null; }
  removeAttribute(name) { delete this.attrs[name]; }
  appendChild(child) { this.children.push(child); return child; }
  querySelector(selector) {
    const cls = selector.replace(/^\./, '');
    return this.children.find(child => String(child.className).split(' ').includes(cls)) || null;
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  click() { (this.listeners.click || []).forEach(fn => fn()); }
  get hidden() { return 'hidden' in this.attrs; }
}
const body = [];
globalThis.document = { createElement: tag => new MockElement(tag), body: { appendChild: el => { body.push(el); return el; } } };
const timers = [];
globalThis.setTimeout = fn => { timers.push(fn); return timers.length; };
globalThis.clearTimeout = () => {};

const { initConflictNotifications } = await import('../src/collaborationConflict.js');

function makeClient() {
  const target = new EventTarget();
  const client = {
    choices: [],
    onConflict(fn) { target.addEventListener('conflict', event => fn(event.detail)); },
    addEventListener: (...args) => target.addEventListener(...args),
    resolveConflict(choice) { client.choices.push(choice); return true; },
    raise(detail) { const event = new Event('conflict'); event.detail = detail; target.dispatchEvent(event); },
    resolved() { target.dispatchEvent(new Event('conflictResolved')); }
  };
  return client;
}

describe('concurrent conflict toast', () => {
  it('offers both choices, does not time out, and resolves with the one pressed', () => {
    const client = makeClient();
    initConflictNotifications(client);
    client.raise({ kind: 'concurrent', username: 'alice', gap: 1, canUseTheirs: true });
    const toast = body.at(-1);
    const mine = toast.querySelector('.collab-conflict-keep-mine');
    const theirs = toast.querySelector('.collab-conflict-use-theirs');
    assert.equal(toast.hidden, false);
    assert.equal(mine.hidden, false);
    assert.equal(theirs.hidden, false);
    assert.match(toast.querySelector('.collab-conflict-msg').textContent, /alice saved this project at the same time/);
    assert.equal(timers.length, 0, 'the choice must not disappear on a timer');
    theirs.click();
    assert.deepEqual(client.choices, ['theirs']);
    assert.equal(toast.hidden, true);
  });

  it('hides Use theirs when only the refusal is known, and closes when resolved elsewhere', () => {
    const client = makeClient();
    initConflictNotifications(client);
    client.raise({ kind: 'concurrent', username: '', gap: 1, canUseTheirs: false });
    const toast = body.at(-1);
    assert.equal(toast.querySelector('.collab-conflict-use-theirs').hidden, true);
    assert.equal(toast.querySelector('.collab-conflict-keep-mine').hidden, false);
    client.resolved();
    assert.equal(toast.hidden, true);
  });

  it('a sequence-gap warning still auto-dismisses and shows no choices', () => {
    const client = makeClient();
    initConflictNotifications(client);
    client.raise({ kind: 'gap', username: 'bob', gap: 2 });
    const toast = body.at(-1);
    assert.equal(toast.querySelector('.collab-conflict-keep-mine').hidden, true);
    assert.equal(timers.length, 1);
  });
});
