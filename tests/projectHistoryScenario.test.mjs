/**
 * The project-level undo rewrote every record of the current scenario from the
 * page's in-memory project. That still held the scenario that was open before
 * a switch, or what another tab had stored, so undoing one edit put another
 * scenario's cables and equipment into this one.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

let browser;
let tab;
after(() => browser?.close());

const view = (inTab, scenario) => inTab(({ store }, name) => ({
  cables: store.getCablesForScenario(name).map(row => row.tag),
  equipment: (store.getItem('equipment', [], name)).map(row => row.tag),
  trays: (store.getItem('traySchedule', [], name)).map(row => row.tray_id),
  note: store.getItem('note', null, name)
}), scenario);
const history = (inTab, step) => inTab(({ storage }, name) => {
  storage[name]();
  return [storage.canUndo(), storage.canRedo()];
}, step);

const BASE = { cables: ['BASE'], equipment: ['BASE-MCC'], trays: ['BASE-T'], note: 'base note' };
const OPTION = { cables: ['OPTION'], equipment: ['OPTION-MCC'], trays: ['OPTION-T'], note: null };

beforeEach(async () => {
  await browser?.close();
  browser = new Browser();
  tab = await browser.openTab({ hash: '#P' });
  await tab(({ store, storage }) => {
    store.createNewProject('P');
    store.cloneScenario('option');
    const fill = prefix => {
      store.setEquipment([{ id: `${prefix}e`, tag: `${prefix}-MCC` }]);
      store.setTrays([{ tray_id: `${prefix}-T` }]);
      store.setCables([{ id: `${prefix}c`, tag: prefix }]);
    };
    fill('BASE');
    store.setItem('note', 'base note');
    store.switchScenario('option');
    fill('OPTION');
    store.switchScenario('base');
    store.saveProject('P');
    // Start with no steps, so each test undoes only its own.
    storage.clearProjectHistory();
  });
  assert.deepEqual([await view(tab, 'base'), await view(tab, 'option')], [BASE, OPTION]);
});

describe('project-level undo', () => {
  it('after a scenario switch changes only that scenario\'s edit', async () => {
    await tab(({ store }) => {
      store.switchScenario('option');
      store.setCables([{ id: 'x', tag: 'OPTION-EDIT' }]);
    });
    await history(tab, 'undoProjectChange');
    assert.deepEqual([await view(tab, 'base'), await view(tab, 'option')], [BASE, OPTION]);
    await history(tab, 'redoProjectChange');
    assert.deepEqual(await view(tab, 'option'), { ...OPTION, cables: ['OPTION-EDIT'] });
    assert.deepEqual(await view(tab, 'base'), BASE);
  });

  it('does not undo one scenario\'s edit in another, and still can after going back', async () => {
    await tab(({ store }) => {
      store.setCables([{ id: 'x', tag: 'BASE-EDIT' }]);
      store.switchScenario('option');
    });
    const before = await view(tab, 'option');
    await history(tab, 'undoProjectChange');
    assert.deepEqual(await view(tab, 'option'), before);
    await tab(({ store }) => store.switchScenario('base'));
    await history(tab, 'undoProjectChange');
    assert.deepEqual([await view(tab, 'base'), await view(tab, 'option')], [BASE, OPTION]);
  });

  it('does not write over what another tab stored since', async () => {
    await tab(({ store }) => store.setCables([{ id: 'x', tag: 'MY-EDIT' }]));
    const other = await browser.openTab({ hash: '#P' });
    await other(({ store }) => store.setTrays([{ tray_id: 'FROM-OTHER-TAB' }]));
    await history(tab, 'undoProjectChange');
    assert.deepEqual(await view(other, 'base'), { ...BASE, cables: ['MY-EDIT'], trays: ['FROM-OTHER-TAB'] });
  });

  it('keeps this tab\'s scenario apart from another tab\'s', async () => {
    const other = await browser.openTab({ hash: '#P', session: { ctr_tab_scenario_v1: 'option' } });
    await other(({ store }) => store.setTrays([{ tray_id: 'OPTION-T2' }]));
    // This tab then edits base and undoes it.
    await tab(({ store }) => store.setCables([{ id: 'x', tag: 'BASE-EDIT' }]));
    await history(tab, 'undoProjectChange');
    assert.deepEqual([await view(tab, 'base'), await view(tab, 'option')], [BASE, { ...OPTION, trays: ['OPTION-T2'] }]);
    assert.deepEqual(await tab(({ storage }) => storage.getProjectState().trays.map(row => row.tray_id)), ['BASE-T']);
  });

  it('does not take up a setting only the other tab\'s scenario has', async () => {
    const other = await browser.openTab({ hash: '#P', session: { ctr_tab_scenario_v1: 'option' } });
    await tab(({ store }) => store.setItem('note', 'base note 2'));
    await other(({ store }) => store.setItem('note', 'option note'));
    await history(other, 'undoProjectChange');
    assert.deepEqual([(await view(other, 'base')).note, (await view(other, 'option')).note], ['base note 2', null]);
  });

  it('keeps scenarios apart in storage an earlier version wrote', async () => {
    // Earlier versions left the previous scenario's records in the project
    // record after a switch, and did not say which scenario it held.
    await tab(({ store }) => store.setItem('other', 1));
    const baseRecord = browser.stored.get('CTR_PROJECT_V1');
    assert.deepEqual(JSON.parse(baseRecord).cables.map(cable => cable.tag), ['BASE']);
    await tab(({ store }) => store.switchScenario('option'));
    browser.stored.set('CTR_PROJECT_V1', baseRecord);
    browser.stored.delete('ctr_project_scenario_v1');
    const upgraded = await browser.openTab({ hash: '#P' });
    await upgraded(({ store }) => store.setCables([{ id: 'x', tag: 'OPTION-EDIT' }]));
    await history(upgraded, 'undoProjectChange');
    assert.deepEqual([await view(upgraded, 'base'), await view(upgraded, 'option')], [BASE, OPTION]);
  });

  it('does not reach back into the project that was open before', async () => {
    await tab(({ store }) => {
      store.setCables([{ id: 'x', tag: 'P-EDIT' }]);
      store.createNewProject('N');
    });
    assert.deepEqual(await history(tab, 'undoProjectChange'), [false, false]);
    assert.deepEqual(await view(tab, 'base'), { cables: [], equipment: [], trays: [], note: null });
    assert.equal(await tab(({ storage }) => storage.getProjectState().name), 'N');
  });
});
