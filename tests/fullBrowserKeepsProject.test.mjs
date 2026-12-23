/**
 * A browser without IndexedDB (some private windows) that is full. Before: the input rows of a saved run could be what
 * filled it, and from then on no edit was stored, so all later work was lost on reload. The rows only name what changed
 * since a run, so they go first.
 *
 * 300 cables are stored twice (the project and its scenario), 97,000 characters in all, and so are the rows of a run,
 * about 25,000 each time. The limit of 115,000 holds the project with its result, and the rows not even once more.
 */
import { after, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

const QUOTA_CHARACTERS = 115_000;
const browser = new Browser();
after(() => browser.close());

async function openTab() {
  const tab = await browser.openTab({ hash: '#Full' });
  await tab((_, quota) => {
    const write = globalThis.localStorage.setItem;
    globalThis.localStorage.setItem = (key, value) => {
      const others = [...globalThis.localStorage.values].reduce((sum, [name, text]) => (name === key ? sum : sum + name.length + text.length), 0);
      if (others + key.length + String(value).length > quota) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      write.call(globalThis.localStorage, key, value);
    };
  }, QUOTA_CHARACTERS);
  return tab;
}

it('keeps storing the project when the rows of a run no longer fit', async () => {
  const tab = await openTab();
  const run = await tab(async ({ store }) => {
    store.createNewProject('Full');
    store.setCables(Array.from({ length: 300 }, (_, index) => ({ id: `cable-${index}`, tag: `CBL-SWBD-MCC-${index}`, from_tag: `SWBD-NORTH-${index}`, to_tag: `MCC-SOUTH-${index}`, length: 100 + index * 1.37, est_load: 20 + index * 0.713 })));
    const size = () => [...globalThis.localStorage.values].reduce((sum, [name, text]) => sum + name.length + text.length, 0);
    const stored = size();
    const record = store.saveStudyResult('voltageDropStudy', { results: [{ tag: 'C-1', dropPct: 1.2, status: 'pass' }], summary: { total: 300 } }, store.captureStudyRunContext('voltageDropStudy', { inputs: {}, options: {} }));
    store.setTrays([{ tray_id: 'AFTER-THE-RUN' }]);
    await new Promise(resolve => setTimeout(resolve, 5));
    return { stored, end: size(), saved: Boolean(record), banner: document.querySelector('.ctr-quota-banner')?.children[0].textContent ?? '', records: store.getItem('studyInputRecords') };
  });
  assert.ok(run.stored > 90_000 && run.stored < 105_000, `the project itself fits: ${run.stored}`);
  assert.equal(run.saved, true);
  assert.equal(run.banner, '', 'nothing of the project is lost, so nothing to report');
  assert.equal(run.records, null, 'the rows are what was left out');

  const after = await (await openTab())(({ store }) => ({
    cables: store.getCables().length, trays: store.getTrays().map(tray => tray.tray_id), study: store.getStudies().voltageDropStudy?.summary.total,
  }));
  assert.deepEqual(after, { cables: 300, trays: ['AFTER-THE-RUN'], study: 300 });
});

it('still says so when the project itself does not fit', async () => {
  const tab = await openTab();
  const banner = await tab(async ({ store }) => {
    store.setCables(Array.from({ length: 1500 }, (_, index) => ({ id: `c${index}`, tag: `C-${index}`, notes: 'n'.repeat(240) })));
    await new Promise(resolve => setTimeout(resolve, 5));
    return document.querySelector('.ctr-quota-banner')?.children[0].textContent ?? '';
  });
  assert.match(banner, /Local storage is full/);
});
