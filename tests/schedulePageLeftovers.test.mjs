/** Faults that two build rounds left open on the schedule pages, each on the page itself and on the Core sample. */
import assert from 'node:assert/strict';
import { linkedToList } from '../src/equipment-arrangements/roomAnswer.mjs';
import { openOnSample, runPageCases, text } from './helpers/samplePages.mjs';

/** Types into a field and leaves it. */
function change(field, value) {
  field.value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

const byTag = (rows, tag) => rows.find(row => String(row.tag).toUpperCase() === tag);

await runPageCases(import.meta.url, {
  /** The rated voltage of a breaker is its own. Before: 17.5 kV typed here became 17500 V in the Equipment List. */
  async 'datamanager: a breaker with a row'() {
    const page = await openOnSample({ html: 'datamanager.html', scripts: ['src/oneLineDataManager.js'], change: async store => {
      store.setEquipment([...store.getEquipment(), { id: 'brk-row', tag: 'BRK-9', voltage: '13800' }]);
      const oneLine = structuredClone(store.getOneLine());
      oneLine.sheets[0].components.push({ id: 'brk', type: 'breaker', entityId: 'brk-row', tag: 'BRK-9', label: 'BRK-9', props: { rated_voltage_kv: 15 } });
      store.setOneLine(oneLine);
    } });
    change(page.document.querySelector('tr[data-component-id="brk"] input[data-dm-field="voltageKv"]'), '17.5');
    assert.equal(page.store.getOneLine().sheets[0].components.find(item => item.id === 'brk').props.rated_voltage_kv, 17.5);
    assert.equal(byTag(page.store.getEquipment(), 'BRK-9').voltage, '13800');
    assert.doesNotMatch(text(page.document.getElementById('dm-status')), /Equipment List/);
  },

  /** A voltage or a tag changed in the Data Manager is the schedules' own value and reaches Load Flow. */
  async datamanager() {
    const page = await openOnSample({ html: 'datamanager.html', scripts: ['src/oneLineDataManager.js'] });
    const { document, store } = page;
    const set = change;
    const { buildLoadFlowModel } = await import('../analysis/loadFlowModel.js');
    const field = (id, name) => document.querySelector(`tr[data-component-id="${id}"] input[data-dm-field="${name}"]`);
    const status = () => text(document.getElementById('dm-status'));
    const busKv = () => buildLoadFlowModel(store.getOneLine()).buses.find(bus => bus.id === 'comp-swbd-101').baseKV;

    // All five motors have 480 V, and a transformer has two voltages of its own.
    for (const motor of ['pmp-101', 'pmp-102', 'fan-101']) assert.equal(field(`comp-${motor}`, 'voltageKv').value, '0.48', motor);
    assert.equal(field('comp-xfmr-101', 'voltageKv'), null);
    assert.match(text(document.querySelector('tr[data-component-id="comp-xfmr-101"]')), /0\.48 \/ 0\.208 kV/);

    // The switchboard holds its voltage as 480 V, 0.48 kV base and 0.48 kV rated. All of them follow.
    assert.equal(busKv(), 0.48);
    set(field('comp-swbd-101', 'voltageKv'), '4.16');
    assert.equal(byTag(store.getEquipment(), 'SWBD-101').voltage, '4160');
    assert.equal(busKv(), 4.16);
    assert.equal(field('comp-swbd-101', 'voltageKv').value, '4.16');
    assert.match(status(), /Updated comp-swbd-101\. Also changed in the Equipment List\./);

    // A motor is in two schedules.
    set(field('comp-pmp-101', 'voltageKv'), '0.46');
    assert.deepEqual([byTag(store.getLoads(), 'PMP-101').voltage, byTag(store.getEquipment(), 'PMP-101').voltage], ['460', '460']);

    // A new tag goes to the row and to everything that names it, and it stays.
    set(field('comp-mcc-101', 'tag'), 'MCC-NEW');
    assert.equal(field('comp-mcc-101', 'tag').value, 'MCC-NEW');
    assert.equal(field('comp-mcc-101', 'label').value, 'MCC-NEW');
    assert.equal(byTag(store.getEquipment(), 'MCC-101'), undefined);
    assert.equal(byTag(store.getLoads(), 'PMP-101').source, 'MCC-NEW');
    assert.equal(byTag(store.getCables(), 'CBL-MCC-PMP-101').from_tag, 'MCC-NEW');
    set(field('comp-pmp-101', 'tag'), 'P-9');
    assert.deepEqual([byTag(store.getLoads(), 'P-9')?.source, Boolean(byTag(store.getEquipment(), 'P-9')), field('comp-pmp-101', 'tag').value], ['MCC-NEW', true, 'P-9']);

    // The tag of another row, and no tag at all, are refused in words.
    set(field('comp-mcc-101', 'tag'), 'mcc-102');
    assert.match(status(), /mcc-102 is already the tag of another row in the schedules, so MCC-NEW keeps its tag\./);
    set(field('comp-mcc-101', 'tag'), '');
    assert.match(status(), /MCC-NEW has a row in the Equipment List, so its tag can't be empty\./);
    assert.equal(field('comp-mcc-101', 'tag').value, 'MCC-NEW');
  },

  /** An older project holds 'P1' on the load, and the store keeps the panel's id as 'p1'. The load is still on the panel. */
  async panelschedule() {
    const page = await openOnSample({ html: 'panelschedule.html', scripts: ['src/panelSchedule.js'], change(store) {
      store.setPanels([{ id: 'P1', phases: '1', voltage: '120', circuitCount: 12, breakerLayout: [{ start: 1, size: 1, position: 0 }] }]);
      store.setLoads([{ id: 'L1', tag: 'HEATER', panelId: 'P1', breaker: 1, kw: '1.8', kva: '1.8', demandKva: '1.8', voltage: '120', phases: '1' }]);
    } });
    assert.equal(page.store.getPanels()[0].id, 'p1');
    const shown = text(page.document.body);
    assert.doesNotMatch(shown, /has no load on its circuits/);
    // 1.8 kW / 0.90 = 2.00 kVA, as the Load List shows it, also where an older version saved 1.80.
    assert.match(shown, /Connected: 2\.00 kVA/);
    assert.match(shown, /Demand 2\.00 kVA/);
    assert.equal(page.store.getLoads()[0].kva, '1.8', 'the saved row stays as it is');
  },

  /** A voltage entered as '480Y/277' was no plain number, so the card showed a dash. */
  async fieldview() {
    const page = await openOnSample({ html: 'fieldview.html', scripts: ['src/fieldview.js'], change(store) {
      store.setCables(store.getCables().map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, operating_voltage: '480Y/277' } : cable)));
    } });
    window.location.hash = '#cable=CBL-MCC-PMP-101';
    window.dispatchEvent(new Event('hashchange'));
    assert.match(text(page.byId('fv-content')), /Operating Voltage ?480Y\/277 V/);
  },

  /** A voltage changed in the Equipment List reaches Load Flow, also where the symbol holds a base voltage of its own. */
  async equipmentlist() {
    const page = await openOnSample({ html: 'equipmentlist.html', scripts: ['src/equipmentlist.js'] });
    const { buildLoadFlowModel } = await import('../analysis/loadFlowModel.js');
    const busKv = () => buildLoadFlowModel(page.store.getOneLine()).buses.find(bus => bus.id === 'comp-swbd-101').baseKV;
    assert.equal(busKv(), 0.48);
    const field = page.document.querySelectorAll('#equipment-table tbody input').find(input => input.name === 'voltage' && input.value === '480/277');
    field.value = '4160';
    ['input', 'change', 'blur'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
    await page.wait(900);
    assert.equal(byTag(page.store.getEquipment(), 'SWBD-101').voltage, '4160');
    assert.equal(busKv(), 4.16);
  },

  /** A block follows its Equipment List row through a new tag, so a later change of size still reaches it. */
  async equipmentarrangements() {
    const room = { width: 40, depth: 30, height: 12, walls: { north: 'Gypsum', south: 'Gypsum', east: 'Gypsum', west: 'Gypsum' }, interiorWalls: [], doorways: [] };
    const block = { name: 'SWBD-101', width: 5, depth: 3, height: 7, voltage: '480V', facing: 'south', x: 10, y: 5 };
    const page = await openOnSample({ html: 'equipmentarrangements.html', scripts: ['src/equipmentarrangements.js'], change(store) {
      const row = store.getEquipment().find(item => item.tag === 'SWBD-101');
      store.setItem('equipmentArrangements', [{ id: 'a1', name: 'Room', room, equipment: [
        { ...block, id: 'e1', listTag: 'SWBD-101', listId: row.id },
        { ...block, id: 'e2', name: 'Typed by hand', x: 25 },
      ] }]);
      store.setEquipment(store.getEquipment().map(item => (item === row || item.id === row.id ? { ...item, tag: 'SWBD-9', width: '9' } : item)));
    } });
    await page.wait(30);
    assert.match(text(page.byId('list-change-notice')), /SWBD-9, .*width 5 to 9 ft/);
    assert.deepEqual(linkedToList([{ name: 'A', listTag: 'A' }, { name: 'B' }], [{ id: 'a', tag: 'A' }]), [{ name: 'A', listTag: 'A', listId: 'a' }, { name: 'B' }]);
  },
});
