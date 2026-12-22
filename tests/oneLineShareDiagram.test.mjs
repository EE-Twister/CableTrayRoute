// Review 3, item 93: Share posted the diagram to a public gist without saying
// so and kept the GitHub token in plain text.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildGistRequest, describeSharedDiagram, gistFailureMessage, policyAllowsGitHub, shareDiagram } from '../src/one-line/shareDiagram.mjs';

class El {
  constructor(tag) { Object.assign(this, { tag, children: [], listeners: {}, textContent: '', value: '', attrs: {} }); }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  focus() { El.focused = this; }
  all() { return this.children.flatMap(child => (child instanceof El ? [child, ...child.all()] : [])); }
  words() { return [this.textContent, ...this.children.map(child => (child instanceof El ? child.words() : child))].join(' '); }
}
const doc = { createElement: tag => new El(tag), location: { href: 'https://example.test/oneline.html#x' } };
const diagram = { sheets: [{ name: 'S', components: [{ id: 'a', tag: 'SECRET-1' }], backgroundImage: { url: 'x' } }, { components: [{}, {}] }] };

/** Runs Share; `act` works the dialog and returns true to press its button. */
async function share(act, { csp = null, reply = { ok: true, status: 201, json: async () => ({ html_url: 'https://gist.github.com/x/1' }) } } = {}) {
  const log = { posts: [], alerts: [], files: 0, links: 0, dialogs: [] };
  await shareDiagram({
    doc,
    getDiagram: () => diagram,
    exportFile: () => { log.files += 1; },
    copyProjectLink: async () => { log.links += 1; },
    showAlert: (title, message) => { log.alerts.push([title, message]); },
    openModal: async options => {
      const body = new El('body');
      options.render(body, { setPrimaryText: text => { options.primaryText = text; } });
      log.dialogs.push({ options, body });
      if (log.dialogs.length > 1) return null;
      return act({ options, body, field: name => body.all().find(node => node.name === name), pick: value => { const radio = body.all().find(node => node.value === value); radio.checked = true; radio.listeners.change(); } }) ? options.onSubmit() || 'refused' : null;
    },
    request: async (url, init) => {
      if (init.method === 'HEAD') return { headers: { get: () => csp } };
      log.posts.push([url, init]);
      return reply;
    }
  });
  return log;
}

describe('Share on the One-Line', () => {
  it('starts on the file, and a file or a project link posts nothing', async () => {
    const file = await share(({ options, body }) => {
      assert.equal(options.primaryText, 'Download File');
      assert.equal(body.all().find(node => node.name === 'gistToken').type, 'password');
      return true;
    });
    assert.deepEqual([file.files, file.posts.length], [1, 0]);
    const link = await share(({ pick }) => { pick('link'); return true; });
    assert.deepEqual([link.links, link.files, link.posts.length], [1, 0, 0]);
    const cancelled = await share(({ pick }) => { pick('gist'); return false; });
    assert.deepEqual([cancelled.files, cancelled.links, cancelled.posts.length], [0, 0, 0]);
  });

  it('says what a gist shows and to whom, and posts only with a token and a yes', async () => {
    const log = await share(({ options, body, field, pick }) => {
      pick('gist');
      assert.equal(options.primaryText, 'Post to GitHub');
      const words = body.words();
      assert.match(words, /2 sheets with 3 components and 1 background image, including names, tags, ratings, notes, cable data/);
      assert.match(words, /not private: anyone who gets the link can read it without signing in/);
      assert.match(words, /not stored/);
      assert.equal(options.onSubmit(), false);
      assert.equal(El.focused, field('gistToken'));
      field('gistToken').value = ' ghp_abc ';
      assert.equal(options.onSubmit(), false, 'the box is not ticked');
      field('gistAgree').checked = true;
      return true;
    });
    assert.equal(log.posts.length, 1);
    const [url, init] = log.posts[0];
    assert.equal(url, 'https://api.github.com/gists');
    assert.equal(init.headers.Authorization, 'Bearer ghp_abc');
    assert.equal(JSON.parse(init.body).public, false);
    assert.equal(log.dialogs[1].options.title, 'Diagram Posted');
    assert.equal(log.dialogs[1].body.all().find(node => node.tag === 'input').value, 'https://gist.github.com/x/1');
  });

  it('gives the reason when GitHub refuses', async () => {
    const log = await share(({ field, pick }) => { pick('gist'); field('gistToken').value = 't'; field('gistAgree').checked = true; return true; }, { reply: { ok: false, status: 401 } });
    assert.deepEqual(log.alerts, [['Not Shared', 'GitHub did not accept the token. Nothing was posted.']]);
    assert.match(gistFailureMessage(500), /\(500\)/);
  });

  it('does not offer a gist where the site cannot reach GitHub', async () => {
    const live = "default-src 'self'; connect-src 'self' https://*.supabase.co; object-src 'none'";
    assert.deepEqual([policyAllowsGitHub(live), policyAllowsGitHub(null), policyAllowsGitHub("default-src 'self'"), policyAllowsGitHub("connect-src 'self' https://api.github.com"), policyAllowsGitHub("img-src 'self'")], [false, true, false, true, true]);
    await share(({ body }) => { assert.deepEqual(body.all().filter(node => node.type === 'radio').map(node => node.value), ['file', 'link']); return false; }, { csp: live });
  });

  it('describes a small diagram in the singular, and sends it whole', () => {
    assert.match(describeSharedDiagram({ sheets: [{ components: [{}] }] }), /^1 sheet with 1 component, /);
    assert.deepEqual(JSON.parse(JSON.parse(buildGistRequest(diagram, 't').body).files['oneline.json'].content), diagram);
  });
});

describe('A GitHub token stored by an earlier version', () => {
  it('is removed when any page of the app opens, and nothing else is', async () => {
    const store = entries => { const map = new Map(Object.entries(entries)); return { map, getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key), key: index => [...map.keys()][index] ?? null, get length() { return map.size; } }; };
    const local = store({ gistToken: '"ghp_old"', onelineTourDone: 'true' });
    const session = store({ gistToken: 'ghp_old' });
    Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { value: session, configurable: true });
    await import('../projectStorage.js?gist');
    assert.deepEqual([local.map.has('gistToken'), session.map.has('gistToken'), local.map.get('onelineTourDone')], [false, false, 'true']);
  });
});
