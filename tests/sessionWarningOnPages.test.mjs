/**
 * The "session expires" warning was scheduled only by the sign-in itself, and
 * the sign-in page is left at once. So no page warned, and 60 minutes after
 * signing in the user was signed out mid-work. Every page now schedules it,
 * and follows a session another tab has renewed or ended.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

const WARNING_MS = 5 * 60 * 1000;
let browser;
after(() => browser?.close());
beforeEach(async () => {
  await browser?.close();
  browser = new Browser();
});

/**
 * A page that is already signed in (the sign-in was on an earlier page). Both
 * tabs are open before the clock starts, because opening one can take longer on
 * a busy machine than the times these tests measure.
 */
async function page(msLeft) {
  const signIn = await browser.openTab();
  const tab = await browser.openTab();
  await signIn(({ storage }, ms) => storage.setAuthContextState({ csrfToken: 'c1', expiresAt: Date.now() + ms, user: 'ada' }), msLeft);
  await tab(async ({ storage }) => {
    globalThis.seen = [];
    globalThis.dispatchEvent = event => { globalThis.seen.push(event.type); return true; };
    storage.watchSessionExpiry();
  });
  return { signIn, tab };
}
const wait = (tab, ms) => tab(async ({ storage }, time) => {
  await new Promise(resolve => setTimeout(resolve, time));
  return { seen: globalThis.seen, signedIn: Boolean(storage.getAuthContextState()) };
}, ms);

describe('a page opened after signing in', () => {
  it('warns five minutes before the session ends', async () => {
    const { tab } = await page(WARNING_MS + 600);
    assert.deepEqual(await wait(tab, 1), { seen: [], signedIn: true });
    assert.deepEqual(await wait(tab, 900), { seen: ['session-expiring'], signedIn: true });
  });

  it('warns at once when less than five minutes are left, then says it ended', async () => {
    const { tab } = await page(600);
    assert.deepEqual((await wait(tab, 1)).seen, ['session-expiring']);
    assert.deepEqual(await wait(tab, 900), { seen: ['session-expiring', 'session-expired'], signedIn: false });
  });

  it('does not sign out when another tab renewed the session', async () => {
    const { signIn, tab } = await page(600);
    await wait(tab, 1);
    await signIn(({ storage }) => storage.setAuthContextState({ csrfToken: 'c2', expiresAt: Date.now() + 3_600_000, user: 'ada' }));
    // Both tabs' first timers run out here.
    assert.deepEqual(await wait(tab, 900), { seen: ['session-expiring', 'session-renewed'], signedIn: true });
  });

  it('stays quiet when another tab signed out, and when nobody is signed in', async () => {
    const { signIn, tab } = await page(WARNING_MS + 600);
    await signIn(({ storage }) => storage.clearAuthContextState());
    assert.deepEqual(await wait(tab, 900), { seen: [], signedIn: false });
  });

  it('does not take a session of a month for one that has ended', async () => {
    const { tab } = await page(40 * 24 * 3_600_000);
    assert.deepEqual(await wait(tab, 30), { seen: [], signedIn: true });
  });

  it('is started by projectManager.js, whose banner it shows', async () => {
    const signIn = await browser.openTab();
    await signIn(({ storage }) => storage.setAuthContextState({ csrfToken: 'c1', expiresAt: Date.now() + 120_000, user: 'ada' }));
    const tab = await browser.openTab();
    const banner = await tab(async ({ load, window }) => {
      const { answerDialogs } = await load('tests/helpers/tabDialogs.mjs');
      answerDialogs([]);
      globalThis.dispatchEvent = event => window.dispatchEvent(event);
      document.body.prepend = node => { node.remove(); document.body.children.unshift(node); };
      Object.assign(document, { readyState: 'complete', querySelector: () => null });
      await load('src/projectManager.js');
      return document.getElementById('session-expiry-banner')?.textContent ?? '';
    });
    assert.match(banner, /Your session expires in 2 minutes/);
    assert.match(banner, /Stay Logged In/);
  });
});
