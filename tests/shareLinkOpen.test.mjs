/**
 * Opening a share link wrote the sender's project name over the recipient's
 * open project and left the recipient's own cables under it, so the next Save
 * replaced any saved project of that name. It also asked nothing first and
 * unpacked whatever the link held, however large.
 *
 * These run the sender and the recipient as two browsers, and the recipient's
 * reload and second tab, on the real projectStorage.js and dataStore.mjs.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { Browser } from './helpers/browserTabs.mjs';
import { decodeProjectFromUrl, encodeProjectForUrl } from '../src/projectShareLinkCodec.mjs';

let browser;
let tab;
const opened = [];
const newBrowser = () => {
  const next = new Browser();
  opened.push(next);
  return next;
};
after(() => Promise.all(opened.map(entry => entry.close())));

/** The sender's project "Plant": two scenarios, records in every part. */
async function senderTab() {
  const sender = await newBrowser().openTab({ hash: '#Plant' });
  await sender(({ store }) => {
    store.createNewProject('Plant');
    store.setEquipment([{ id: 'e1', tag: 'SENDER-MCC' }]);
    store.setLoads([{ id: 'l1', tag: 'SENDER-LOAD', kw: 5 }]);
    store.setPanels([{ id: 'p1', ref: 'SENDER-PANEL', breakers: [] }]);
    store.setCables([{ id: 'c1', tag: 'SENDER-CABLE' }]);
    store.setTrays([{ tray_id: 'SENDER-TRAY' }]);
    store.setOneLine({ activeSheet: 0, sheets: [{ name: 'SENDER-SHEET', components: [{ id: 'k1', type: 'bus', subtype: 'Bus', label: 'SENDER-BUS' }], connections: [] }] });
    store.setProjectMeta({ client: 'Sender client' });
    store.cloneScenario('option2');
    store.switchScenario('option2');
    store.setCables([{ id: 'c1', tag: 'SENDER-CABLE' }, { id: 'c2', tag: 'SENDER-OPTION2' }]);
    store.switchScenario('base');
    store.saveProject('Plant');
  });
  return sender;
}

const newLink = sender => sender(async ({ load }) => {
  const { buildSharedProject } = await load('src/projectShareLink.js');
  const { encodeProjectForUrl: encode } = await load('src/projectShareLinkCodec.mjs');
  return encode(buildSharedProject());
});
// What Copy Share Link encoded before this fix: the stored project record.
const oldLink = sender => sender(async ({ storage, store, load }) => {
  const { encodeProjectForUrl: encode } = await load('src/projectShareLinkCodec.mjs');
  // Switching scenario does not rewrite the record, an edit does.
  store.setCables([{ id: 'c1', tag: 'SENDER-CABLE', length: '10' }]);
  return encode(storage.getProjectState());
});

/** Open a link in `tab`, answering the two questions. */
const open = (inTab, encoded, { confirmOpen = true, leave = 'discard' } = {}) => inTab(async ({ load }, input) => {
  const { openShareLink } = await load('src/projectShareLink.js');
  const { confirmLeaveOpenProject } = await load('src/unsavedProjectPrompt.js');
  const asked = [];
  const result = await openShareLink(input.encoded, {
    confirmOpen: async details => { asked.push(details); return input.confirmOpen; },
    confirmLeave: action => confirmLeaveOpenProject(action, { ask: async work => { asked.push(work); return input.leave; } }),
    alert: async (title, message) => { asked.push({ title, message }); }
  });
  return { ...result, asked };
}, { encoded, confirmOpen, leave });

const view = inTab => inTab(({ store, storage, window }) => ({
  name: storage.getProjectState().name,
  pageProject: window.currentProjectId,
  scenario: store.getCurrentScenario(),
  scenarios: store.listScenarios(),
  cables: store.getCables().map(cable => cable.tag),
  equipment: store.getEquipment().map(row => row.tag),
  loads: store.getLoads().map(row => row.tag),
  panels: store.getPanels().map(row => row.ref),
  trays: store.getTrays().map(row => row.tray_id),
  sheets: store.getOneLine().sheets.map(sheet => sheet.name),
  client: store.getProjectMeta().client ?? null
}));
const saved = inTab => inTab(({ storage }) => Object.fromEntries(storage.listSavedProjects()
  .map(name => [name, storage.readSavedProject(name).cables.map(cable => cable.tag)])));
const reloaded = (session = {}, hash = '') => browser.openTab({ hash, session });

/** The recipient has their own "Plant" saved, open, with one unsaved cable. */
beforeEach(async () => {
  browser = newBrowser();
  tab = await browser.openTab({ hash: '#Plant' });
  await tab(({ store }) => {
    store.createNewProject('Plant');
    store.setCables([{ id: 'm1', tag: 'MINE' }]);
    store.setProjectMeta({ client: 'My client' });
    store.cloneScenario('option2');
    store.cloneScenario('mine-only');
    store.saveProject('Plant');
    store.setCables([{ id: 'm1', tag: 'MINE' }, { id: 'm2', tag: 'MINE-UNSAVED' }]);
  });
});

describe('opening a share link', () => {
  for (const [form, link] of [['new', newLink], ['old', oldLink]]) {
    it(`shows the sender's project, from a link in the ${form} form, as a project of its own`, async () => {
      const result = await open(tab, await link(await senderTab()));
      assert.deepEqual([result.opened, result.projectName], [true, 'Plant (2)']);
      // The page reloads; a new tab sees the same stored state.
      const page = await reloaded({}, '#Plant (2)');
      const shown = await view(page);
      assert.equal(shown.name, 'Plant (2)');
      assert.equal(shown.scenario, 'base');
      assert.deepEqual(shown.cables, ['SENDER-CABLE']);
      assert.deepEqual(shown.equipment, ['SENDER-MCC']);
      assert.deepEqual(shown.loads, ['SENDER-LOAD']);
      assert.deepEqual(shown.panels, ['SENDER-PANEL']);
      assert.deepEqual(shown.trays, ['SENDER-TRAY']);
      assert.deepEqual(shown.sheets, ['SENDER-SHEET']);
      assert.equal(shown.client, 'Sender client');
      // Only the new form carries the other scenarios; the old one never did.
      assert.deepEqual(shown.scenarios, form === 'new' ? ['base', 'option2'] : ['base']);
      if (form === 'new') {
        assert.deepEqual(await page(({ store }) => store.getCablesForScenario('option2').map(cable => cable.tag)), ['SENDER-CABLE', 'SENDER-OPTION2']);
      }
      // The recipient's own project keeps its name and its saved cables.
      assert.deepEqual((await saved(page)).Plant, ['MINE']);
    });
  }

  it('leaves the recipient\'s project alone when they then edit and save', async () => {
    await open(tab, await newLink(await senderTab()));
    const page = await reloaded({}, '#Plant (2)');
    await page(({ store, window }) => {
      store.openProject(window.location.hash.slice(1));
      store.setCables([{ id: 'c9', tag: 'EDITED-COPY' }]);
      store.saveProject('Plant (2)');
    });
    assert.deepEqual(await saved(page), { Plant: ['MINE'], 'Plant (2)': ['EDITED-COPY'] });
    await page(({ store }) => store.loadProject('Plant'));
    const mine = await view(page);
    assert.deepEqual([mine.name, mine.cables, mine.client], ['Plant', ['MINE'], 'My client']);
    assert.deepEqual(mine.scenarios.sort(), ['base', 'mine-only', 'option2']);
  });

  it('asks first, naming both projects, and changes nothing when refused', async () => {
    const before = [...browser.stored].sort();
    const link = await newLink(await senderTab());
    const refused = await open(tab, link, { confirmOpen: false });
    assert.equal(refused.opened, false);
    assert.equal(refused.asked.length, 1);
    assert.deepEqual({ ...refused.asked[0], counts: refused.asked[0].counts.cables }, { name: 'Plant (2)', sharedName: 'Plant', counts: 1, openName: 'Plant' });
    // Agreeing to open it still offers to keep the unsaved cable first.
    const cancelled = await open(tab, link, { leave: 'cancel' });
    assert.equal(cancelled.opened, false);
    assert.deepEqual(cancelled.asked[1], { projectName: 'Plant', inOtherTab: false });
    assert.deepEqual([...browser.stored].sort(), before);
    assert.deepEqual((await view(tab)).cables, ['MINE', 'MINE-UNSAVED']);
  });

  it('saves the open project first when told to', async () => {
    const result = await open(tab, await newLink(await senderTab()), { leave: 'save' });
    assert.equal(result.opened, true);
    assert.deepEqual(await saved(tab), { Plant: ['MINE', 'MINE-UNSAVED'], 'Plant (2)': ['SENDER-CABLE'] });
  });

  it('gives each opened copy its own name', async () => {
    const link = await newLink(await senderTab());
    assert.equal((await open(tab, link)).projectName, 'Plant (2)');
    assert.equal((await open(tab, link)).projectName, 'Plant (3)');
  });

  it('works in a browser that has never held a project', async () => {
    browser = newBrowser();
    tab = await browser.openTab({ hash: '' });
    const result = await open(tab, await newLink(await senderTab()));
    assert.equal(result.projectName, 'Plant');
    assert.equal(result.asked[0].openName, '');
    assert.deepEqual((await view(await reloaded({}, '#Plant'))).cables, ['SENDER-CABLE']);
  });

  it('puts another tab that showed the recipient\'s project out of date, not into the copy', async () => {
    const other = await browser.openTab({ hash: '#Plant' });
    await open(tab, await newLink(await senderTab()));
    assert.equal(await other(({ store }) => store.setCables([{ id: 'x', tag: 'FROM-OTHER-TAB' }])), false);
    assert.equal(await other(({ store }) => store.saveProject('Plant')), false);
    assert.deepEqual(await saved(tab), { Plant: ['MINE'], 'Plant (2)': ['SENDER-CABLE'] });
    assert.deepEqual((await view(tab)).cables, ['SENDER-CABLE']);
  });

  it('puts everything back when storage is full', async () => {
    const before = [...browser.stored].sort();
    const link = await newLink(await senderTab());
    const result = await tab(async ({ load }, encoded) => {
      const { openShareLink } = await load('src/projectShareLink.js');
      const write = globalThis.localStorage.setItem;
      globalThis.localStorage.setItem = (key, value) => {
        if (/^CTR_SAVED_PROJECTS/.test(key) && /SENDER/.test(value)) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
        write.call(globalThis.localStorage, key, value);
      };
      try {
        return await openShareLink(encoded, { confirmOpen: async () => true, confirmLeave: async () => true, alert: async () => {} });
      } finally {
        globalThis.localStorage.setItem = write;
      }
    }, link);
    assert.equal(result.opened, false);
    assert.match(result.error, /Your own projects were not changed/);
    assert.deepEqual([...browser.stored].sort(), before);
    const mine = await view(tab);
    assert.deepEqual([mine.name, mine.cables], ['Plant', ['MINE', 'MINE-UNSAVED']]);
  });

  it('refuses links that are cut short, hold no project, or come from a newer version', async () => {
    const link = await newLink(await senderTab());
    const before = [...browser.stored].sort();
    const refusals = {
      [link.slice(0, link.length / 2)]: /the link is incomplete/,
      '%%%': /the link is incomplete/,
      [await encodeProjectForUrl([1, 2])]: /does not hold a project/,
      [await encodeProjectForUrl({ name: 'X', meta: { scenario: 'base' }, cables: 'no' })]: /not valid/,
      [await encodeProjectForUrl({ name: 'X', schemaVersion: 999 })]: /version 999/
    };
    for (const [encoded, reason] of Object.entries(refusals)) {
      const result = await open(tab, encoded);
      assert.equal(result.opened, false);
      assert.match(result.error, reason);
      assert.match(result.asked[0].title, /Not Opened/);
    }
    assert.deepEqual([...browser.stored].sort(), before);
  });
});

describe('the size of what a link unpacks to', () => {
  it('stops a small link that unpacks to a very large text', async () => {
    // 64 MB of spaces packs into about 64 kB.
    const bomb = encodeURIComponent(gzipSync(Buffer.alloc(64 * 1024 * 1024, 32)).toString('base64'));
    assert.ok(bomb.length < 200_000);
    const heapBefore = process.memoryUsage().arrayBuffers + process.memoryUsage().heapUsed;
    await assert.rejects(decodeProjectFromUrl(bomb), /unpacks to more than 10 MB/);
    const grown = process.memoryUsage().arrayBuffers + process.memoryUsage().heapUsed - heapBefore;
    assert.ok(grown < 60 * 1024 * 1024, `grew by ${Math.round(grown / 1e6)} MB`);
  });

  it('reads a link made in a browser without compression', async () => {
    const plain = encodeURIComponent(Buffer.from(JSON.stringify({ name: 'Plain' })).toString('base64'));
    assert.deepEqual(await decodeProjectFromUrl(plain), { name: 'Plain' });
  });
});
