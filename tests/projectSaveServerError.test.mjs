/**
 * When the server refuses a save, the user has to see why: "Server sync failed"
 * alone gives nothing to act on.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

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
const { describeProjectNameProblem, toProjectName } = await import('../src/projectNameRule.mjs');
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

  it('tells a reviewer it is their role, and keeps them signed in', async () => {
    const message = await savedMessage(403, { error: 'Insufficient permissions' });
    assert.equal(message.state, 'error');
    assert.match(message.detail, /saved locally\. Server sync failed\. Your account's role can view projects on this server but not change them/);
    // The save used to sign the user out, so the next one was not even tried.
    assert.equal(projectStorage.getAuthContextState()?.user, 'eng');
  });

  it('says when the server does not take the project\'s name', async () => {
    const message = await savedMessage(400, { error: 'Invalid project name' });
    assert.match(message.detail, /The server cannot store a project named "Plant"\. Rename the project and save again\./);
  });

  it('gives the size as the reason when a proxy refuses the upload', async () => {
    assert.match((await savedMessage(413, null)).detail, /larger than the server accepts/);
  });

  it('says when the server could not be reached', async () => {
    const answer = globalThis.fetch;
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    try {
      assert.match((await savedMessage(0, null)).detail, /Server sync failed\. The server could not be reached\./);
    } finally {
      globalThis.fetch = answer;
    }
  });

  it('signs out only when the server has ended the session', async () => {
    const browser = new Browser();
    try {
      const tab = await browser.openTab({ hash: '#Plant' });
      const outcomes = await tab(async ({ storage, load, window }) => {
        const { answerDialogs } = await load('tests/helpers/tabDialogs.mjs');
        const answered = answerDialogs(Array.from({ length: 3 }, () => ['Project Saved', 'Close']));
        const manager = await load('src/projectManager.js');
        const signedIn = [];
        for (const [status, error] of [[401, 'Unauthorized'], [403, 'Invalid CSRF token'], [403, 'Insufficient permissions']]) {
          storage.setAuthContextState({ csrfToken: 'csrf', expiresAt: Date.now() + 3600_000, user: 'eng' });
          globalThis.fetch = async () => ({ ok: false, status, json: async () => ({ error }) });
          await manager.saveProject({ skipManual: true });
          signedIn.push(Boolean(storage.getAuthContextState()));
        }
        return { signedIn, answered };
      });
      assert.deepEqual(outcomes.signedIn, [false, false, true]);
      assert.match(outcomes.answered[0], /You are no longer signed in\. Sign in again\./);
      assert.match(outcomes.answered[1], /You are no longer signed in\. Sign in again\./);
      assert.match(outcomes.answered[2], /Ask an administrator to change your role/);
    } finally {
      await browser.close();
    }
  });
});

describe('the project name rule', () => {
  it('takes spaces, accents and punctuation', () => {
    for (const name of ['Plant A', 'Usine électrique n° 2', 'Unit 4 (rev B) & yard', 'x'.repeat(100)]) assert.equal(describeProjectNameProblem(name), '', name);
  });

  it('gives a reason for the names it does not take', () => {
    assert.match(describeProjectNameProblem('  '), /required/);
    assert.match(describeProjectNameProblem('x'.repeat(101)), /at most 100 characters/);
    for (const name of ['a:b', 'a/b', 'a\\b', 'a\u0000b']) assert.match(describeProjectNameProblem(name), /cannot include/, name);
    for (const name of ['..', '.', 'Default', 'project=abc']) assert.match(describeProjectNameProblem(name), /cannot be used/, name);
  });

  it('makes a usable name from text it is given', () => {
    assert.equal(toProjectName(' North/South:\n plant ', 'x'), 'North South plant');
    assert.equal(toProjectName(undefined, 'Shared project'), 'Shared project');
    assert.equal(toProjectName('..', 'Shared project'), 'Shared project');
    assert.equal(describeProjectNameProblem(`${toProjectName('y'.repeat(300), 'x')} (12)`), '');
  });
});
