/**
 * When the server refuses a save, the user has to see why: "Server sync failed"
 * alone gives nothing to act on.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const store = {};
globalThis.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = String(value); },
  removeItem: key => { delete store[key]; },
  clear: () => { Object.keys(store).forEach(key => delete store[key]); },
  key: index => Object.keys(store)[index] ?? null,
  get length() { return Object.keys(store).length; },
};
globalThis.location = { hash: '' };

let reply = null;
globalThis.fetch = async () => ({
  ok: reply.status >= 200 && reply.status < 300,
  status: reply.status,
  headers: { get: () => 'application/json' },
  json: async () => reply.body
});

const projectStorage = await import('../projectStorage.js');
const { saveProject } = await import('../src/projectManager.js');

projectStorage.setAuthContextState({ csrfToken: 'csrf', expiresAt: Date.now() + 3600_000, user: 'eng' });

async function savedMessage(status, body) {
  reply = { status, body };
  location.hash = '#Plant';
  const messages = [];
  // projectManager reports the outcome of a save through this event.
  globalThis.window = { dispatchEvent: event => { messages.push(event.detail); return true; } };
  try {
    await saveProject({ skipManual: true });
  } finally {
    delete globalThis.window;
  }
  return messages.filter(message => /Plant/.test(message?.detail || '')).at(-1);
}

describe('saving to the server', () => {
  it('shows the reason a save was refused', async () => {
    const error = 'This save is 12 MB. This server stores at most 10 MB per project or library.';
    const message = await savedMessage(413, { error, code: 'SAVE_TOO_LARGE' });
    assert.equal(message.state, 'error');
    assert.match(message.detail, /saved locally\. Server sync failed\. This save is 12 MB\./);
  });

  it('keeps the plain message when the server gives no reason', async () => {
    const message = await savedMessage(502, null);
    assert.equal(message.state, 'error');
    assert.match(message.detail, /Server sync failed\./);
    assert.doesNotMatch(message.detail, /undefined|null/);
  });

  it('still reports a successful save', async () => {
    const message = await savedMessage(200, { version: '1000' });
    assert.equal(message.state, 'saved');
  });
});
