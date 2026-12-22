// Review 3, item 81: two loads with one label were merged into one Load List
// row, so 100 hp and 25 hp became a single 25 hp.
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import * as store from '../dataStore.mjs';
import { assignScheduleRows, duplicateLabels } from '../analysis/scheduleRowOwners.mjs';
import { previewScheduleReconcile } from '../analysis/scheduleReconcile.mjs';
import { buildScheduleDataFromComponents } from '../src/one-line/scheduleDataModel.mjs';
import { createScheduleSync } from '../src/one-line/scheduleSync.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const helpers = {
  getCategory: comp => comp.type, getComponentTag: comp => comp?.tag || comp?.label || comp?.id || '',
  isConductorSegmentComponent: () => false, isBusComponent: comp => comp.type === 'bus', hasStoredPhases: () => false,
  buildCableSpecFromComponent: () => null, formatLoadFlowCurrentValue: () => '',
  propSchemas: { motor: [{ name: 'hp' }] }
};
const motor = (id, label, hp, extra = {}) => ({ id, type: 'load', subtype: 'motor', label, hp, x: 0, connections: [], ...extra });

function openOneLine() {
  const page = { sheets: store.getOneLine().sheets };
  const all = () => page.sheets.flatMap(sheet => sheet.components);
  const sync = createScheduleSync({
    getSheets: () => page.sheets, buildFromDiagram: () => buildScheduleDataFromComponents(all(), helpers),
    readSchedules: () => ({ equipment: store.getEquipment(), panels: store.getPanels(), loads: store.getLoads(), cables: store.getCables() }),
    writeSchedules: store.setProjectEntityCollections, getScenario: store.getCurrentScenario
  });
  sync.reset();
  return Object.assign(page, {
    sync, find: id => all().find(comp => comp.id === id),
    save: () => { store.setOneLine({ activeSheet: 0, sheets: clone(page.sheets) }); return sync.synchronize(); }
  });
}
const rows = () => store.getLoads().filter(load => load.tag).map(load => [load.tag, Number(load.hp)]);
const draw = (...components) => store.setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components, connections: [] }] });

describe('Two loads with one label', () => {
  beforeEach(() => { store.setOneLine({ sheets: [] }); store.setCables([]); store.setEquipment([]); store.setPanels([]); store.setLoads([]); });

  it('each have their own row, through saves and reopening', () => {
    draw(motor('n1', 'M-1', 100), motor('n2', 'M-1', 25));
    openOneLine().save();
    assert.deepEqual(rows(), [['M-1', 100], ['M-1', 25]]);
    const page = openOneLine();
    assert.deepEqual([page.find('n1').hp, page.find('n2').hp], [100, 25], 'the diagram reads each its own row');
    page.find('n2').hp = 30;
    page.save();
    page.save();
    openOneLine().save();
    assert.deepEqual(rows(), [['M-1', 100], ['M-1', 30]]);
  });

  it('come apart again in a project saved with one shared row', () => {
    // Saved by an earlier version: both symbols carry the entity id of the row made for the first.
    draw(motor('n1', 'M-1', 100, { entityId: 'n1' }), motor('n2', 'M-1', 25, { entityId: 'n1' }));
    store.setLoads([{ id: 'n1', ref: 'n1', tag: 'M-1', hp: 100 }]);
    const page = openOneLine();
    assert.equal(page.find('n2').hp, 25, 'not overwritten by the other load');
    page.save();
    assert.deepEqual(rows(), [['M-1', 100], ['M-1', 25]]);
  });

  it('are reported on both symbols', () => {
    draw(motor('n1', 'M-1', 100), motor('n2', 'm-1 ', 25), motor('n3', 'M-3', 5));
    const page = openOneLine();
    page.save();
    const issues = page.sync.duplicateLabelIssues(page.sheets[0].components);
    assert.deepEqual(issues.map(issue => [issue.component, issue.code]), [['n1', 'duplicate-label'], ['n2', 'duplicate-label']]);
    assert.match(issues[0].message, /^2 symbols are labelled "M-1", and each has its own schedule row\. Give this load its own label/);
    page.find('n2').label = 'M-2';
    page.save();
    assert.deepEqual(page.sync.duplicateLabelIssues(page.sheets[0].components), []);
    assert.deepEqual(rows(), [['M-1', 100], ['M-2', 25], ['M-3', 5]]);
  });

  it('share a row only when both are linked to it by hand', () => {
    store.setLoads([{ id: 'l-1', tag: 'M-1', hp: 100 }]);
    const link = { scheduleLinks: { load: 'l-1' }, loadRef: 'l-1' };
    draw(motor('n1', 'M-1', 100, link), motor('n2', 'M-1', 100, link));
    const page = openOneLine();
    page.save();
    assert.deepEqual(rows(), [['M-1', 100]]);
    assert.deepEqual(page.sync.duplicateLabelIssues(page.sheets[0].components), []);
  });

  it('one symbol still takes a row entered in the Load List by its label, also when drawn again', () => {
    store.setLoads([{ id: 'l-1', tag: 'M-1', hp: 100, notes: 'typed' }]);
    draw(motor('n1', 'M-1', 100));
    openOneLine().save();
    assert.equal(store.getLoads().length, 1);
    draw(motor('n9', 'M-1', 100)); // deleted and drawn again
    openOneLine().save();
    assert.deepEqual(store.getLoads().map(load => [load.tag, load.notes]), [['M-1', 'typed']]);
  });

  it('a row deleted in the Load List does not come back or fall onto the other load', () => {
    draw(motor('n1', 'M-1', 100), motor('n2', 'M-1', 25));
    openOneLine().save();
    openOneLine().save(); // the symbols now know their rows
    store.setLoads(store.getLoads().filter(load => Number(load.hp) === 100));
    const page = openOneLine();
    page.save();
    assert.deepEqual(rows(), [['M-1', 100]]);
  });

  it('a row deleted in another tab does not come back from a One-Line left open', () => {
    draw(motor('n1', 'M-1', 100), motor('n2', 'M-2', 25));
    const page = openOneLine();
    page.save();
    store.setLoads(store.getLoads().filter(load => load.tag !== 'M-1'));
    page.save();
    page.save();
    assert.deepEqual(rows(), [['M-2', 25]]);
    page.find('n1').hp = 125; // editing the symbol asks for the row again
    page.save();
    assert.deepEqual(rows(), [['M-2', 25], ['M-1', 125]]);
  });

  it('are two new rows in the review dialog as well', () => {
    const records = buildScheduleDataFromComponents([motor('n1', 'M-1', 100), motor('n2', 'M-1', 25)], helpers);
    const preview = previewScheduleReconcile({ loads: [] }, records);
    assert.equal(preview.loads.counts.creates, 2);
    assert.equal('scheduleLink' in preview.loads.result[0], false);
  });
});

describe('assignScheduleRows', () => {
  it('goes by the symbol before the label, whatever the order of the rows', () => {
    const list = [{ id: 'b', ref: 'n2', tag: 'M-1' }, { id: 'a', ref: 'n1', tag: 'M-1' }, { id: 'c', tag: 'M-1' }];
    const records = [{ ref: 'n3', id: 'n3', tag: 'M-1' }, { ref: 'n1', id: 'n1', tag: 'M-1' }, { ref: 'n2', id: 'n2', tag: 'M-1' }, { ref: 'n4', id: 'n4', tag: 'M-1' }];
    const assigned = assignScheduleRows(list, records);
    assert.deepEqual(assigned, [2, 1, 0, -1]);
    assert.deepEqual(duplicateLabels(records, assigned), [{ tag: 'M-1', count: 4, refs: ['n3', 'n1', 'n2', 'n4'] }]);
  });
});
