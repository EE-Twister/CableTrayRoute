/**
 * Import CAD replaced every tray with the ones in the file and stored them
 * under `id`, `width` and `height`, which the Raceway Schedule does not read.
 * Exporting a 24 in by 4 in tray TR-1 and importing that file again left one
 * tray without an ID, shown and then saved as 2 in by 2 in.
 */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  constructor() { this.values = new Map(); }
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

globalThis.localStorage = new MemoryStorage();
globalThis.sessionStorage = new MemoryStorage();

const store = await import('../dataStore.mjs');
const { exportRevit, exportRevitJSON } = await import('../exporters/revit.mjs');
const { describeCadImport } = await import('../src/importers/cadMerge.mjs').catch(() => ({}));

const TR1 = {
  id: '5f0c-row-1', tray_id: 'TR-1', start_x: 0, start_y: 0, start_z: 10, end_x: 40, end_y: 0, end_z: 10,
  inside_width: '24', tray_depth: '4', tray_type: 'Ladder (50 % fill)', cover_condition: 'No Cover', material: 'Steel',
  num_slots: 2, slot_groups: '{"0":"power","1":"instrument"}', allowed_cable_group: 'LV'
};
const TR2 = { id: '5f0c-row-2', tray_id: 'TR-2', start_x: 0, start_y: 5, start_z: 10, end_x: 20, end_y: 5, end_z: 10, inside_width: '12', tray_depth: '6', tray_type: 'Solid Channel' };
const accept = async () => true;
const byId = id => store.getTrays().find(tray => tray.tray_id === id);

beforeEach(() => {
  store.setDuctbanks([]);
  store.setConduits([]);
  store.setTrays([TR1, TR2].map(tray => ({ ...tray })));
});

describe('Import CAD', () => {
  it('gives back the same trays from the app\'s own export', async () => {
    const file = store.exportToCad('json');
    const before = store.getTrays();
    const asked = [];
    const result = await store.importFromCad(file, { confirm: async plan => { asked.push(plan); return true; } });
    assert.equal(result.applied, false);
    assert.equal(asked.length, 0, 'nothing to change, nothing to ask');
    assert.deepEqual(store.getTrays(), before);
  });

  it('restores the full trays into an empty project', async () => {
    const file = store.exportToCad('json');
    store.setTrays([]);
    const result = await store.importFromCad(file, { confirm: accept });
    assert.equal(result.applied, true);
    const [first, second] = store.getTrays();
    assert.equal(first.tray_id, 'TR-1');
    assert.equal(Number(first.inside_width), 24);
    assert.equal(Number(first.tray_depth), 4);
    assert.equal(first.tray_type, 'Ladder (50 % fill)');
    assert.equal(first.num_slots, 2);
    assert.equal(first.slot_groups, TR1.slot_groups);
    assert.equal(first.end_x, 40);
    assert.equal(second.tray_id, 'TR-2');
    assert.equal(Number(second.inside_width), 12);
  });

  it('merges by ID and keeps the trays the file does not have', async () => {
    const file = JSON.stringify({ trays: [
      { id: 991, tag: 'tr-1', x1: 0, y1: 0, z1: 10, x2: 55, y2: 0, z2: 10, width: 30, height: 4 },
      { tag: 'TR-900', start: { x: 1, y: 2, z: 3 }, end: { x: 4, y: 5, z: 6 }, width: 18, height: 6 }
    ] });
    let plan;
    const result = await store.importFromCad(file, { confirm: async shown => { plan = shown; return true; } });
    assert.equal(result.applied, true);
    assert.deepEqual(store.getTrays().map(tray => tray.tray_id), ['TR-1', 'TR-2', 'TR-900']);
    // The file moves the end from 40 to 55 and widens TR-1 from 24 to 30.
    assert.deepEqual(byId('TR-1'), { ...TR1, end_x: 55, inside_width: 30 });
    assert.deepEqual(byId('TR-2'), TR2);
    assert.equal(byId('TR-900').inside_width, 18);
    assert.equal(byId('TR-900').tray_depth, 6);
    assert.equal(byId('TR-900').tray_type, '', 'a type the file does not give shows as missing');
    assert.deepEqual(describeCadImport(plan), [
      'Add 1 tray: TR-900.',
      'Change 1 existing tray:',
      'TR-1: new start or end point, width 24 to 30',
      'Trays and conduits that are not in the file are kept.'
    ]);
  });

  it('changes nothing when the answer is no, or when nobody can be asked', async () => {
    const before = store.getTrays();
    const file = JSON.stringify({ trays: [{ tray_id: 'TR-1', width: 6 }, { tray_id: 'TR-3', width: 6, height: 4 }] });
    assert.equal((await store.importFromCad(file, { confirm: async () => null })).applied, false);
    assert.equal((await store.importFromCad(file)).applied, false);
    assert.deepEqual(store.getTrays(), before);
  });

  it('shows a tray without a size as missing one, not as 2 in by 2 in', async () => {
    let plan;
    // An IFC segment has a name and two points, no width or depth.
    await store.importFromCad('#1=IFCCABLECARRIERSEGMENTIFCPOLYLINE((0,0,0),(10,0,0))', { confirm: async shown => { plan = shown; return true; } });
    assert.equal(byId('SEG-0').inside_width, '');
    assert.equal(byId('SEG-0').tray_depth, '');
    assert.ok(describeCadImport(plan).includes('The file gives no size for 1 of the added trays. Enter it in the Raceway Schedule.'));
  });

  it('leaves a tray alone when the file has its ID twice', async () => {
    const file = JSON.stringify({ trays: [{ tag: 'TR-1', width: 6 }, { tag: 'TR-1', width: 9 }, { tag: 'TR-2', width: 9 }] });
    const result = await store.importFromCad(file, { confirm: accept });
    assert.deepEqual(result.plan.trays.ambiguous, ['TR-1']);
    assert.deepEqual(byId('TR-1'), TR1);
    assert.equal(byId('TR-2').inside_width, 9);
  });

  it('repairs a tray an earlier import stored without its ID', async () => {
    store.setTrays([{ id: 'TR-900', width: 24, height: 4, material: '' }]);
    const file = JSON.stringify({ trays: [{ id: 'TR-900', width: 24, height: 4 }] });
    await store.importFromCad(file, { confirm: accept });
    assert.equal(store.getTrays().length, 1);
    assert.equal(byId('TR-900').inside_width, 24);
    assert.equal(byId('TR-900').tray_depth, 4);
  });

  it('matches conduits within their ductbank and updates the ductbank too', async () => {
    const c1 = tag => ({ conduit_id: 'C1', ductbankTag: tag, type: 'PVC Sch 40', trade_size: '4', start_x: 0, end_x: 10 });
    store.setDuctbanks([{ tag: 'DB-1', conduits: [c1('DB-1')] }, { tag: 'DB-2', conduits: [c1('DB-2')] }]);
    store.setConduits([c1('DB-1'), c1('DB-2'), { conduit_id: 'C-9', type: 'EMT', trade_size: '2' }]);
    const exported = JSON.parse(store.exportToCad('json'));
    exported.conduits[1].trade_size = '5';
    const result = await store.importFromCad(JSON.stringify(exported), { confirm: accept });
    assert.equal(result.applied, true);
    assert.deepEqual(store.getConduits().map(row => `${row.ductbankTag || ''}/${row.conduit_id}/${row.trade_size}`), ['DB-1/C1/4', 'DB-2/C1/5', '/C-9/2']);
    assert.deepEqual(store.getDuctbanks().map(bank => bank.conduits[0].trade_size), ['4', '5']);
    // Without a ductbank in the file, C1 could be either one.
    const unclear = await store.importFromCad(JSON.stringify({ conduits: [{ conduit_id: 'C1', trade_size: '6' }] }), { confirm: accept });
    assert.equal(unclear.applied, false);
    assert.deepEqual(unclear.plan.conduits.ambiguous, ['C1']);
  });

  it('does not touch the project for a file without raceways', async () => {
    const before = store.getTrays();
    const result = await store.importFromCad('ISO-10303-21; nothing here', { confirm: accept });
    assert.equal(result.plan.isEmpty, true);
    assert.equal(result.applied, false);
    assert.deepEqual(store.getTrays(), before);
  });

  it('updates a conduit that only its ductbank holds, without listing it a second time', async () => {
    store.setDuctbanks([{ tag: 'DB-1', conduits: [{ conduit_id: 'C1', type: 'PVC Sch 40', trade_size: '4' }] }]);
    store.setConduits([]);
    const exported = JSON.parse(store.exportToCad('json'));
    assert.deepEqual(exported.conduits.map(row => `${row.ductbankTag}/${row.conduit_id}`), ['DB-1/C1']);
    exported.conduits[0].trade_size = '5';
    const result = await store.importFromCad(JSON.stringify(exported), { confirm: accept });
    assert.deepEqual([result.applied, result.plan.conduits.added], [true, []]);
    assert.equal(store.getDuctbanks()[0].conduits[0].trade_size, '5');
    assert.deepEqual(store.getConduits(), []);
  });

  it('puts everything back when one of the lists cannot be stored', async () => {
    const before = store.getTrays();
    const original = globalThis.localStorage.setItem;
    globalThis.localStorage.setItem = function setItem(key, value) {
      if (key === 'base:conduitSchedule') throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
      return original.call(this, key, value);
    };
    const file = JSON.stringify({ trays: [{ tag: 'TR-7', width: 6, height: 4 }], conduits: [{ conduit_id: 'C7', type: 'EMT', trade_size: '1' }] });
    const result = await store.importFromCad(file, { confirm: accept });
    globalThis.localStorage.setItem = original;
    assert.equal(result.applied, false);
    assert.deepEqual(store.getTrays(), before);
    assert.deepEqual(store.getConduits(), []);
  });
});

/**
 * Export Revit read `width`, `depth`, `id`, `from` and `route`. The schedules store
 * `inside_width`, `tray_depth`, `tray_id`, `from_tag` and `raceway_ids`, so a 24 in by
 * 4 in TR-1 went out with a null size and its internal row key for a name.
 */
describe('Export Revit', () => {
  const C1 = {
    id: 'row-9', conduit_id: 'C-1', type: 'EMT', material: 'Steel', trade_size: '2', capacity: 40,
    start_x: 40, start_y: 0, start_z: 10, end_x: 40, end_y: 8, end_z: 10, allowed_cable_group: 'LV'
  };
  const CABLE = {
    id: 'row-3', tag: 'CBL-7', from_tag: 'MCC-1', to_tag: 'P-101', raceway_ids: ['TR-1', 'C-1'], cable_type: 'Power',
    conductors: 3, conductor_size: '#2 AWG', operating_voltage: 480, cable_rating: 600, parallel_count: 2, length: 48
  };
  const exportProject = () => ({ trays: store.getTrays(), conduits: store.getConduits(), cables: [CABLE] });
  beforeEach(() => store.setConduits([{ ...C1 }]));

  it('writes the IDs, sizes and types the Raceway Schedule shows', () => {
    const { trays: [tray], conduits: [conduit] } = exportRevit(exportProject());
    assert.deepEqual(
      [tray.TrayID, tray.Tag, tray.Width, tray.Height, tray.TrayType, tray.EndX],
      ['TR-1', 'TR-1', 24, 4, 'Ladder (50 % fill)', 40]
    );
    assert.deepEqual([conduit.ConduitID, conduit.Tag, conduit.ConduitType, conduit.TradeSize], ['C-1', 'C-1', 'EMT', '2']);
  });

  it('writes the tags, voltage and route the Cable Schedule shows', () => {
    const { cables: [cable] } = exportRevit(exportProject());
    assert.deepEqual(
      [cable.CableTag, cable.From, cable.To, cable.Voltage, cable.NumConductors, cable.ParallelRuns, cable.RouteTrays, cable.Length],
      ['CBL-7', 'MCC-1', 'P-101', 480, 3, 2, 'TR-1, C-1', 48]
    );
  });

  it('leaves an end point nobody entered empty instead of putting it at 0', () => {
    const { trays: [tray] } = exportRevit({ trays: [{ tray_id: 'TR-9', start_x: '', end_x: 12 }] });
    assert.equal(tray.StartX, null);
    assert.equal(tray.EndX, 12);
  });

  it('changes nothing when Import CAD reads the file back', async () => {
    const before = [store.getTrays(), store.getConduits()];
    const result = await store.importFromCad(exportRevitJSON(exportProject()), { confirm: accept });
    assert.deepEqual(result.plan.trays.updated, []);
    assert.deepEqual(result.plan.conduits.updated, []);
    assert.equal(result.plan.hasChanges, false);
    assert.equal(result.plan.trays.unchanged, 2);
    assert.equal(result.plan.conduits.unchanged, 1);
    assert.deepEqual([store.getTrays(), store.getConduits()], before);
  });

  it('restores trays and conduits into an empty project, and takes a size changed in Revit', async () => {
    const file = JSON.parse(exportRevitJSON(exportProject()));
    file.trays[0].Width = 30;
    file.trays[0].TrayType = 'Solid Channel';
    store.setTrays([]);
    store.setConduits([]);
    await store.importFromCad(JSON.stringify(file), { confirm: accept });
    const { id: _tray, ...tray } = TR1;
    const { id: _conduit, ...conduit } = C1;
    assert.deepEqual(byId('TR-1'), { ...tray, inside_width: 30, tray_depth: 4, tray_type: 'Solid Channel' });
    assert.deepEqual(store.getConduits(), [conduit]);
  });
});
