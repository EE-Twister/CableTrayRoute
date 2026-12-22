// Review 3, item 82: undo or delete on the One-Line left the loads in the Load
// List and in the demand totals. The page now offers to remove their rows, and
// removes none without an answer.
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import * as store from '../dataStore.mjs';
import { orphanRowsMessage } from '../src/one-line/orphanScheduleRows.mjs';
import { openOrphanRowsDialog, renderOrphanRowsNotice } from '../src/one-line/orphanScheduleRowsView.mjs';
import { buildScheduleDataFromComponents } from '../src/one-line/scheduleDataModel.mjs';
import { createScheduleSync } from '../src/one-line/scheduleSync.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const helpers = {
  getCategory: comp => comp.type, getComponentTag: comp => comp?.label || comp?.id || '',
  isConductorSegmentComponent: () => false, isBusComponent: comp => comp.type === 'bus', hasStoredPhases: () => false,
  buildCableSpecFromComponent: () => null, formatLoadFlowCurrentValue: () => '', propSchemas: { motor: [{ name: 'hp' }] }
};
const A = 'nmf0a1b2c1';
const B = 'nmf0a1b2c2';
const motor = (id, label, hp) => ({ id, type: 'load', subtype: 'motor', label, hp, x: 0, connections: [] });
function openOneLine() {
  const page = { sheets: store.getOneLine().sheets };
  const sync = createScheduleSync({
    getSheets: () => page.sheets, buildFromDiagram: () => buildScheduleDataFromComponents(page.sheets.flatMap(sheet => sheet.components), helpers),
    readSchedules: () => ({ equipment: store.getEquipment(), panels: store.getPanels(), loads: store.getLoads(), cables: store.getCables() }),
    writeSchedules: store.setProjectEntityCollections, getScenario: store.getCurrentScenario
  });
  sync.reset();
  const save = () => { store.setOneLine({ activeSheet: 0, sheets: clone(page.sheets) }); sync.synchronize(); };
  return Object.assign(page, { sync, save, show: (...components) => { page.sheets = [{ name: 'S', components, connections: [] }]; save(); } });
}
const loads = () => store.getLoads().filter(load => load.tag).map(load => load.tag);
const orphans = page => page.sync.orphanRows().map(row => [row.tag, row.made]);

describe('Rows whose symbol was deleted or undone', () => {
  beforeEach(() => { store.setOneLine({ sheets: [] }); store.setCables([]); store.setEquipment([]); store.setPanels([]); store.setProjectEntityCollections({ loads: [] }); });

  it('are offered, stay until answered, and drop out when the symbol returns', () => {
    const page = openOneLine();
    page.show(motor(A, 'M-1', 100), motor(B, 'M-2', 25));
    assert.deepEqual(orphans(page), []);
    page.show(motor(B, 'M-2', 25)); // undo or delete
    assert.deepEqual(orphans(page), [['M-1', true]]);
    assert.deepEqual(loads(), ['M-1', 'M-2']);
    page.show(motor(A, 'M-1', 100), motor(B, 'M-2', 25)); // redo
    assert.deepEqual([orphans(page), loads()], [[], ['M-1', 'M-2']]);
  });

  it('are removed on a yes, and come back with the symbol', () => {
    const page = openOneLine();
    page.show(motor(A, 'M-1', 100), motor(B, 'M-2', 25));
    page.show(motor(B, 'M-2', 25));
    const rows = page.sync.orphanRows();
    page.sync.settleOrphanRows(rows, new Set(rows.map(row => row.key)));
    assert.deepEqual([loads(), orphans(page)], [['M-2'], []]);
    page.show(motor(A, 'M-1', 100), motor(B, 'M-2', 25));
    assert.deepEqual(loads().sort(), ['M-1', 'M-2']);
  });

  it('are kept on a no, and not asked about again, also after reopening', () => {
    const page = openOneLine();
    page.show(motor(A, 'M-1', 100));
    page.show();
    page.sync.settleOrphanRows(page.sync.orphanRows(), new Set());
    page.save();
    assert.deepEqual([loads(), orphans(page), orphans(openOneLine())], [['M-1'], [], []]);
  });

  it('are not ticked when something was entered or changed in the Load List', () => {
    const page = openOneLine();
    page.show(motor(A, 'M-1', 100), motor(B, 'M-2', 25));
    store.setLoads(store.getLoads().map(load => (load.tag === 'M-1' ? { ...load, demandFactor: 0.8 } : { ...load, hp: 30 })));
    page.show();
    assert.deepEqual(orphans(page), [['M-1', false], ['M-2', false]]);
  });

  it('do not include rows entered in the Load List that were never drawn', () => {
    store.setLoads([{ id: 'l-1', tag: 'M-1', hp: 100 }, { id: 'l-2', ref: 'EQ-2', tag: 'M-2' }]);
    const page = openOneLine();
    page.show(motor(A, 'M-1', 100));
    page.show();
    assert.deepEqual(orphans(page), [['M-1', false]], 'drawn from a typed row: asked about, not ticked');
  });

  it('left by an earlier version are found on opening', () => {
    store.setLoads([{ id: A, ref: A, tag: 'M-1', hp: 100 }, { id: 'mcc-01', ref: 'MCC-01', tag: 'MCC-01' }]);
    assert.deepEqual(orphans(openOneLine()), [['M-1', false]]);
  });

  it('are not a deleted symbol whose label was drawn again', () => {
    const page = openOneLine();
    page.show(motor(A, 'M-1', 100));
    page.show(motor(B, 'M-1', 100));
    assert.deepEqual([orphans(page), loads()], [[], ['M-1']]);
  });
});

describe('The notice and the dialog', () => {
  class El {
    constructor(tag) { Object.assign(this, { tag, children: [], listeners: {}, textContent: '' }); }
    append(...nodes) { this.children.push(...nodes); }
    appendChild(node) { this.children.push(node); return node; }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute(name, value) { this[name] = value; }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    before(node) { doc.notice = node; }
    remove() { doc.notice = null; }
  }
  const doc = { notice: null, createElement: tag => new El(tag), getElementById: () => doc.notice, querySelector: () => new El('div') };
  const rows = [{ key: 'loads:1', collection: 'loads', id: '1', tag: 'M-1', detail: 'Load List, 100 hp', made: true }, { key: 'loads:2', collection: 'loads', id: '2', tag: 'M-2', detail: 'Load List', made: false }];

  it('ticks only rows the diagram made, and reports the answer', async () => {
    const answers = [];
    const deps = { doc, orphans: rows, onSettle: (_rows, keys) => answers.push([...keys]) };
    const openModal = confirm => async options => {
      const body = new El('div');
      options.render(body, {});
      const boxes = body.children[0].children.slice(1).map(label => label.children[0]);
      assert.deepEqual(boxes.map(box => box.checked), [true, false]);
      assert.equal(body.children[0].children[2].children[1].textContent, 'M-2 (Load List): may hold values entered in the schedule');
      return confirm;
    };
    await openOrphanRowsDialog({ ...deps, openModal: openModal(null) });
    assert.deepEqual(answers, [], 'Cancel decides nothing');
    await openOrphanRowsDialog({ ...deps, openModal: openModal(true) });
    assert.deepEqual(answers, [['loads:1']]);
    renderOrphanRowsNotice({ ...deps, openModal: openModal(null) });
    assert.equal(doc.notice.children[0].textContent, 'M-1, M-2 are no longer on the One-Line, but their schedule rows are kept and still count in the load and demand totals.');
    doc.notice.children[2].listeners.click();
    assert.deepEqual(answers[1], [], 'Keep removes nothing');
    renderOrphanRowsNotice({ ...deps, orphans: [], openModal });
    assert.equal(doc.notice, null);
  });

  it('counts the rest of a long list', () => {
    assert.match(orphanRowsMessage(['a', 'b', 'c', 'd', 'e'].map(tag => ({ ...rows[0], tag, collection: 'panels' }))), /^a, b, c, d and 1 more are no longer on the One-Line, but their schedule rows are kept\.$/);
  });
});
