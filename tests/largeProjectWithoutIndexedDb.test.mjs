/**
 * Without IndexedDB (some private windows), a schedule over 2.5 MB is not
 * stored a second time under its scenario: the only stored copy is inside the
 * project record. That copy was never read back, so 12,000 cables read as 0
 * after a reload, and the next Save or export stored 0 cables.
 *
 * Browser localStorage holds about 5.2 million characters, so the limit here
 * is the same: 2 × 2.6 million would not fit.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

const QUOTA_CHARACTERS = 5 * 1024 * 1024;
const COUNT = 12_000;
let browser;
let tab;
after(() => browser?.close());

const limited = async options => {
  const inTab = await browser.openTab(options);
  await inTab((_, quota) => {
    const write = globalThis.localStorage.setItem;
    globalThis.localStorage.setItem = (key, value) => {
      const others = [...globalThis.localStorage.values].reduce((sum, [name, text]) => (name === key ? sum : sum + name.length + text.length), 0);
      if (others + key.length + String(value).length > quota) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      write.call(globalThis.localStorage, key, value);
    };
  }, QUOTA_CHARACTERS);
  return inTab;
};
const setCables = (inTab, count, prefix = 'C') => inTab(({ store }, input) => {
  // About 230 characters a row, so 12,000 rows are about 2.8 million.
  store.setCables(Array.from({ length: input.count }, (_, index) => ({
    id: `${input.prefix.toLowerCase()}${index}`, tag: `${input.prefix}-${index}`, from_tag: 'SWBD-1', to_tag: `MCC-${index}`, notes: 'n'.repeat(140)
  })));
  return JSON.stringify(store.getCables()).length;
}, { count, prefix });
const read = inTab => inTab(({ store }) => {
  const cables = store.getCables();
  return { count: cables.length, last: cables.at(-1)?.tag ?? null, exported: store.exportProject().cables.length, scenario: store.getCurrentScenario() };
});
const banner = inTab => inTab(async () => {
  await new Promise(resolve => setTimeout(resolve, 5));
  return document.querySelector('.ctr-quota-banner')?.children[0].textContent ?? '';
});

beforeEach(async () => {
  await browser?.close();
  browser = new Browser();
  tab = await limited({ hash: '#Big' });
  await tab(({ store }) => { store.createNewProject('Big'); });
});

describe('12,000 cables without IndexedDB', () => {
  it('are all there after a reload, and in what is saved next', async () => {
    assert.ok(await setCables(tab, COUNT) > 2.5 * 1024 * 1024);
    assert.equal(browser.stored.has('base:cableSchedule') && browser.stored.get('base:cableSchedule').length > 10, false, 'not stored twice');
    assert.equal(await banner(tab), '', 'nothing is lost, so nothing to report');
    const page = await limited({ hash: '#Big' });
    assert.deepEqual(await read(page), { count: COUNT, last: 'C-11999', exported: COUNT, scenario: 'base' });
    // Another edit and another reload keep them too.
    await page(({ store }) => store.setTrays([{ tray_id: 'T-1' }]));
    assert.equal((await read(await limited({ hash: '#Big' }))).count, COUNT);
  });

  it('win over the smaller copy stored before the schedule grew', async () => {
    await setCables(tab, 50, 'OLD');
    assert.match(browser.stored.get('base:cableSchedule'), /OLD-49/);
    await setCables(tab, COUNT);
    assert.deepEqual(await read(await limited({ hash: '#Big' })), { count: COUNT, last: 'C-11999', exported: COUNT, scenario: 'base' });
  });

  it('give way to a smaller schedule stored later', async () => {
    await setCables(tab, COUNT);
    const page = await limited({ hash: '#Big' });
    await setCables(page, 10, 'NEW');
    assert.deepEqual(await read(await limited({ hash: '#Big' })), { count: 10, last: 'NEW-9', exported: 10, scenario: 'base' });
  });

  it('are recovered from storage an earlier version wrote', async () => {
    await setCables(tab, COUNT);
    browser.stored.delete('ctr_project_scenario_v1');
    assert.equal((await read(await limited({ hash: '#Big' }))).count, COUNT);
  });

  it('are not taken for another scenario\'s', async () => {
    await tab(({ store }) => { store.cloneScenario('small'); });
    await setCables(tab, COUNT);
    // A tab that was on "small" before a reload stays on it.
    const page = await limited({ hash: '#Big', session: { ctr_tab_scenario_v1: 'small' } });
    assert.deepEqual(await read(page), { count: 0, last: null, exported: 0, scenario: 'small' });
    assert.deepEqual(await page(({ storage }) => storage.getProjectState().cables), []);
  });

  it('warn when another scenario is opened, which leaves them no stored copy', async () => {
    await tab(({ store }) => { store.cloneScenario('small'); });
    await setCables(tab, COUNT);
    await tab(({ store }) => { store.switchScenario('small'); });
    assert.match(await banner(tab), /Scenario "base" is too large for this browser to keep while another scenario is open/);
    // Going back in the same tab still has them, and stores them again.
    await tab(({ store }) => { store.switchScenario('base'); store.setTrays([{ tray_id: 'T-1' }]); });
    assert.equal((await read(await limited({ hash: '#Big' }))).count, COUNT);
  });

  it('are not written over by a second tab that read them before they changed', async () => {
    await setCables(tab, COUNT);
    const second = await limited({ hash: '#Big' });
    await setCables(tab, COUNT + 1);
    assert.equal((await read(second)).count, COUNT + 1);
    // An unrelated edit stores the whole project record again.
    await second(({ store }) => store.setTrays([{ tray_id: 'T-1' }]));
    assert.equal((await read(await limited({ hash: '#Big' }))).count, COUNT + 1);
  });

  it('are gone from a second tab once the first has gone back to a small schedule', async () => {
    await setCables(tab, 50, 'OLD');
    await setCables(tab, COUNT);
    const second = await limited({ hash: '#Big' });
    // The copy stored before the schedule grew is the same, so writing it again raises no event.
    await setCables(tab, 50, 'OLD');
    assert.equal((await read(second)).count, 50);
    await second(({ store }) => store.setTrays([{ tray_id: 'T-1' }]));
    assert.equal((await read(await limited({ hash: '#Big' }))).count, 50);
  });

  it('are refused as a second scenario instead of stored short', async () => {
    await setCables(tab, COUNT);
    const outcome = await tab(({ store }) => {
      try { store.cloneScenario('copy'); } catch (error) { return { error: error.message, listed: store.listScenarios(), cables: store.getCables().length }; }
      return null;
    });
    assert.match(outcome.error, /too large/);
    assert.deepEqual([outcome.listed, outcome.cables], [['base'], COUNT]);
  });
});
