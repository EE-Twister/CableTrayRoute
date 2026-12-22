// A One-Line save writes only what changed on the diagram. Sizes, lengths and
// other values edited in the schedules are shown on the diagram and kept.
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import * as store from '../dataStore.mjs';
import { buildCableSpecFromComponent, buildScheduleDataFromComponents, formatLoadFlowCurrentValue } from '../src/one-line/scheduleDataModel.mjs';
import { createScheduleSync } from '../src/one-line/scheduleSync.mjs';
import { cableImpedanceIssue } from '../src/one-line/validation.js';
import { hasStoredPhases } from '../src/one-line/cableChooserModel.mjs';
import { formatCablePhases, normalizeCablePhases } from '../utils/cablePhases.js';
import { hasImpedance } from '../utils/cableImpedance.js';
import { copyComponentsWithWires } from '../src/one-line/componentCopy.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const tagOf = comp => comp?.tag || comp?.label || comp?.id || '';
const specHelpers = {
  findSourceComponent: (id, comps) => comps.find(comp => (comp.connections || []).some(wire => wire.target === id)) || null,
  hasImpedance, getComponentTag: tagOf, parseCablePhases: normalizeCablePhases,
  diagramScale: { unitPerPx: 1, unit: 'ft' } // a drawing to scale; without one a drawn cable has no length
};
const modelHelpers = {
  getCategory: comp => comp.category || comp.type, getComponentTag: tagOf,
  isConductorSegmentComponent: comp => comp.type === 'cable', isBusComponent: comp => comp.type === 'bus',
  hasStoredPhases, buildCableSpecFromComponent: (comp, all) => buildCableSpecFromComponent(comp, all, specHelpers), formatLoadFlowCurrentValue
};

/** Open the One-Line on the stored project, as the page does. */
function openOneLine() {
  const page = { sheets: store.getOneLine().sheets };
  const sync = createScheduleSync({
    getSheets: () => page.sheets,
    buildFromDiagram: () => buildScheduleDataFromComponents(page.sheets.flatMap(sheet => sheet.components), modelHelpers),
    readSchedules: () => ({ equipment: store.getEquipment(), panels: store.getPanels(), loads: store.getLoads(), cables: store.getCables() }),
    writeSchedules: store.setProjectEntityCollections,
    getScenario: store.getCurrentScenario
  });
  sync.reset();
  page.find = id => page.sheets.flatMap(sheet => sheet.components).find(comp => comp.id === id);
  page.save = () => {
    sync.unlinkRetagged();
    page.sheets.forEach(sheet => {
      sheet.connections = sheet.components.flatMap(comp => (comp.connections || []).map(wire => ({ ...wire, from: comp.id, to: wire.target })));
    });
    store.setOneLine({ activeSheet: 0, sheets: clone(page.sheets) });
    return sync.synchronize();
  };
  page.nudge = () => { page.sheets[0].components[0].x += 10; return page.save(); };
  return page;
}

const wire = (target, cable, extra = {}) => ({ target, cable: { cable_type: 'Power', conductors: '3', phases: ['A', 'B', 'C'], ...cable }, ...extra });
const drawing = () => [
  { id: 'b1', type: 'bus', tag: 'BUS-1', x: 0, connections: [wire('b2', { tag: 'C-200', conductor_size: '#1 AWG', length: '300', manual_length: true })] },
  { id: 'b2', type: 'bus', tag: 'BUS-2', x: 0, connections: [{ target: 'c3' }] },
  { id: 'c3', type: 'cable', label: 'C-300', x: 0, cable: { tag: 'C-300', conductor_size: '#1 AWG', conductors: '3' }, connections: [{ target: 'm1', length: 180 }] },
  { id: 'm1', type: 'load', tag: 'M-1', x: 0, connections: [] }
];
/** A project as main stored it: no links on the drawn cables. */
const seed = (components = drawing()) => {
  store.setCables([]); store.setEquipment([]); store.setPanels([]); store.setLoads([]);
  store.setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components, connections: [] }] });
  openOneLine().nudge();
  const strip = holder => { delete holder.circuitId; (holder.connections || []).forEach(strip); };
  const raw = clone(store.getScenarioSnapshot(store.getCurrentScenario()).oneLine);
  raw.sheets.forEach(sheet => { sheet.components.forEach(strip); sheet.connections.forEach(strip); });
  store.setOneLine(raw, undefined, { captureRevision: false });
};
const row = tag => store.getCables().find(cable => cable.tag === tag);
const editRow = (tag, fields) => store.setCables(store.getCables().map(cable => (cable.tag === tag ? { ...cable, ...fields } : cable)));
const show = tag => [row(tag)?.conductor_size, Number(row(tag)?.length)];

describe('One-Line save after Cable Schedule edits', () => {
  beforeEach(() => seed());

  it('creates the schedule rows of a new drawing', () => {
    assert.deepEqual(show('C-200'), ['#1 AWG', 300]);
    assert.deepEqual(show('C-300'), ['#1 AWG', 180]);
  });

  it('keeps a size and length edited in the schedule, and draws them', () => {
    editRow('C-200', { conductor_size: '4/0 AWG', length: 450 });
    editRow('C-300', { conductor_size: '4/0 AWG', length: 450 });
    const page = openOneLine();
    assert.equal(page.find('b1').connections[0].cable.conductor_size, '4/0 AWG');
    assert.equal(page.find('b1').connections[0].cable.length, 450);
    assert.equal(page.find('c3').cable.conductor_size, '4/0 AWG');
    const totals = page.nudge();
    assert.deepEqual([totals.creates, totals.updates], [0, 0]);
    page.find('c3').connections[0].length = 195; // the symbol was dragged
    page.save();
    openOneLine().nudge();
    assert.deepEqual(show('C-200'), ['4/0 AWG', 450]);
    assert.deepEqual(show('C-300'), ['4/0 AWG', 450]);
  });

  it('keeps a schedule edit made in another tab while the One-Line is open', () => {
    const page = openOneLine();
    editRow('C-200', { conductor_size: '4/0 AWG', length: 450 });
    editRow('C-300', { length: 450 });
    page.nudge();
    page.find('c3').connections[0].length = 195;
    page.save();
    assert.deepEqual(show('C-200'), ['4/0 AWG', 450]);
    assert.deepEqual(show('C-300'), ['#1 AWG', 450]);
    // The cable is then given another insulation on the diagram: only that field is written.
    page.find('b1').connections[0].cable.insulation_type = 'XHHW-2';
    page.save();
    assert.deepEqual([...show('C-200'), row('C-200').insulation_type], ['4/0 AWG', 450, 'XHHW-2']);
  });

  it('writes a size and a length changed on the diagram', () => {
    editRow('C-200', { length: 450, notes: 'pulled' });
    const page = openOneLine();
    Object.assign(page.find('b1').connections[0].cable, { conductor_size: '2/0 AWG' });
    Object.assign(page.find('c3').cable, { conductor_size: '2/0 AWG', length: 220, manual_length: true });
    page.save();
    assert.deepEqual([...show('C-200'), row('C-200').notes], ['2/0 AWG', 450, 'pulled']);
    assert.deepEqual(show('C-300'), ['2/0 AWG', 220]);
  });

  it('follows the drawn length while no length was typed', () => {
    const page = openOneLine();
    page.find('c3').connections[0].length = 240;
    page.save();
    assert.deepEqual(show('C-300'), ['#1 AWG', 240]);
  });

  it('undo puts back the diagram\'s own change and nothing else', () => {
    const page = openOneLine();
    const before = clone(page.sheets);
    page.find('b1').connections[0].cable.conductor_size = '2/0 AWG';
    page.save();
    assert.equal(row('C-200').conductor_size, '2/0 AWG');
    editRow('C-200', { length: 450 });
    page.sheets = before;
    page.save();
    assert.deepEqual(show('C-200'), ['#1 AWG', 450]);
  });

  it('writes a value cleared on the diagram, and never blanks one it did not show', () => {
    editRow('C-200', { insulation_type: 'THHN' });
    const page = openOneLine();
    page.find('b1').connections[0].cable.insulation_type = '';
    page.save();
    assert.equal(row('C-200').insulation_type, '');
    assert.equal(openOneLine().find('b1').connections[0].cable.insulation_type || '', '');
    editRow('C-200', { notes: 'keep' });
    page.nudge();
    assert.equal(row('C-200').notes, 'keep');
  });

  it('keeps both sides when the schedule cell is blank', () => {
    editRow('C-200', { conductor_size: '' });
    const page = openOneLine();
    assert.equal(page.find('b1').connections[0].cable.conductor_size, '#1 AWG');
    page.nudge();
    assert.equal(row('C-200').conductor_size, '');
  });

  it('keeps equipment edits as well', () => {
    // A bus is listed as equipment and as a panel; the panel's copy used to win.
    seed(drawing().map(comp => (comp.type === 'bus' ? { ...comp, manufacturer: 'Unspecified', description: comp.tag } : comp)));
    store.setEquipment(store.getEquipment().map(item => ({ ...item, manufacturer: 'ACME', description: 'Main bus' })));
    openOneLine().nudge();
    assert.deepEqual(store.getEquipment().map(item => [item.manufacturer, item.description]), [['ACME', 'Main bus'], ['ACME', 'Main bus']]);
  });
});

describe('Cables renamed or deleted in the Cable Schedule', () => {
  for (const linked of [false, true]) {
    it(`follows a new tag${linked ? ' once linked' : ' in a project saved by an earlier version'}`, () => {
      seed();
      if (linked) { const page = openOneLine(); page.nudge(); page.nudge(); }
      editRow('C-200', { tag: 'C-900' });
      editRow('C-300', { tag: 'C-901' });
      const page = openOneLine();
      assert.equal(page.find('b1').connections[0].cable.tag, 'C-900');
      assert.equal(page.find('c3').cable.tag, 'C-901');
      page.nudge();
      assert.deepEqual(store.getCables().map(cable => cable.tag).sort(), ['C-900', 'C-901']);
    });

    it(`does not bring back a deleted cable${linked ? ' once linked' : ' in a project saved by an earlier version'}`, () => {
      seed();
      if (linked) { const page = openOneLine(); page.nudge(); page.nudge(); }
      store.setCables([]);
      const page = openOneLine();
      page.nudge();
      page.find('c3').connections[0].length = 195;
      page.save();
      openOneLine().nudge();
      assert.deepEqual(store.getCables(), []);
      // Editing the drawn cable is a request to have it in the schedule.
      const again = openOneLine();
      again.find('b1').connections[0].cable.conductor_size = '2/0 AWG';
      again.save();
      assert.deepEqual(store.getCables().map(cable => [cable.tag, cable.conductor_size, Number(cable.length)]), [['C-200', '2/0 AWG', 300]]);
    });
  }

  it('does not bring back a renamed or deleted cable from a One-Line left open in another tab', () => {
    seed();
    const page = openOneLine();
    editRow('C-200', { tag: 'C-900' });
    store.setCables(store.getCables().filter(cable => cable.tag !== 'C-300'));
    page.nudge();
    page.nudge();
    openOneLine().nudge();
    assert.deepEqual(store.getCables().map(cable => cable.tag), ['C-900']);
  });

  it('exchanged tags stay with their own cables', () => {
    seed();
    editRow('C-300', { conductor_size: '4/0 AWG', length: 450 });
    store.setCables(store.getCables().map(cable => ({ ...cable, tag: cable.tag === 'C-200' ? 'C-300' : 'C-200' })));
    const page = openOneLine();
    assert.deepEqual([page.find('b1').connections[0].cable.tag, page.find('b1').connections[0].cable.conductor_size], ['C-300', '#1 AWG']);
    assert.deepEqual([page.find('c3').cable.tag, page.find('c3').cable.conductor_size], ['C-200', '4/0 AWG']);
    page.nudge();
    assert.deepEqual([show('C-300'), show('C-200')], [['#1 AWG', 300], ['4/0 AWG', 450]]);
  });

  it('deleting a cable after an exchange detaches that cable only', () => {
    seed();
    store.setCables(store.getCables().map(cable => ({ ...cable, tag: cable.tag === 'C-200' ? 'C-300' : 'C-200' })));
    store.setCables(store.getCables().filter(cable => cable.tag !== 'C-300'));
    const stored = store.getScenarioSnapshot('base').oneLine.sheets[0].components;
    assert.equal(stored[0].connections[0].orphanedCircuitId, 'c-200');
    assert.equal(stored[2].orphanedCircuitId, undefined);
    openOneLine().nudge();
    assert.deepEqual(store.getCables().map(cable => cable.tag), ['C-200']);
  });

  it('gives a cable another tag on the diagram without touching the old row', () => {
    seed();
    const page = openOneLine();
    page.nudge();
    page.find('b1').connections[0].cable.tag = 'C-201';
    page.save();
    assert.deepEqual([show('C-200'), show('C-201')], [['#1 AWG', 300], ['#1 AWG', 300]]);
    const reopened = openOneLine();
    assert.equal(reopened.find('b1').connections[0].cable.tag, 'C-201');
    reopened.find('b1').connections[0].cable.conductor_size = '2/0 AWG';
    reopened.save();
    assert.deepEqual([show('C-200'), show('C-201')], [['#1 AWG', 300], ['2/0 AWG', 300]]);
  });
});

describe('One schedule row drawn more than once', () => {
  const segments = (first, second) => [
    { id: 'b1', type: 'bus', tag: 'BUS-1', x: 0, connections: [wire('b2', { tag: 'C-1', conductor_size: '#1 AWG', length: first, manual_length: true })] },
    { id: 'b2', type: 'bus', tag: 'BUS-2', x: 0, connections: [wire('b3', { tag: 'C-1', conductor_size: '#1 AWG', length: second, manual_length: true })] },
    { id: 'b3', type: 'bus', tag: 'BUS-3', x: 0, connections: [] }
  ];

  it('gives every segment the schedule size, and each keeps its own length', () => {
    seed(segments('100', '200'));
    editRow('C-1', { conductor_size: '4/0 AWG', length: 450 });
    const page = openOneLine();
    const cables = () => [page.find('b1'), page.find('b2')].map(comp => comp.connections[0].cable);
    assert.deepEqual(cables().map(cable => [cable.conductor_size, cable.length]), [['4/0 AWG', '100'], ['4/0 AWG', '200']]);
    page.nudge();
    assert.deepEqual(show('C-1'), ['4/0 AWG', 450]);
    cables()[0].conductor_size = '2/0 AWG'; // only the first segment is edited; the unedited one must not win
    page.save();
    page.nudge();
    assert.deepEqual(show('C-1'), ['2/0 AWG', 450]);
  });

  it('gives segments that show the same length the new one', () => {
    seed(segments('300', '300'));
    editRow('C-1', { length: 450 });
    const page = openOneLine();
    assert.deepEqual(['b1', 'b2'].map(id => page.find(id).connections[0].cable.length), [450, 450]);
  });

  it('a pasted cable does not take over the row of the original', () => {
    seed();
    const page = openOneLine();
    page.nudge();
    const [copy] = copyComponentsWithWires([page.find('c3')], { makeId: () => 'c3-copy', offset: 20 });
    assert.equal(copy.circuitId, undefined);
  });

  it('a drawn cable given the tag of a listed one does not replace its length', () => {
    seed();
    store.setCables([...store.getCables(), { tag: 'C-400', conductor_size: '4/0 AWG', length: 450 }]);
    const page = openOneLine();
    page.sheets[0].components.push({ id: 'c4', type: 'cable', label: 'C-400', cable: { tag: 'C-400' }, connections: [{ target: 'm1', length: 60 }] });
    page.save();
    assert.deepEqual(show('C-400'), ['4/0 AWG', 450]);
  });
});

describe('Scenarios and impedance', () => {
  it('reads and writes each scenario\'s own schedule', () => {
    seed();
    store.cloneScenario('option2');
    editRow('C-200', { conductor_size: '4/0 AWG', length: 450 });
    store.switchScenario('option2');
    try {
      editRow('C-200', { conductor_size: '2/0 AWG', length: 350 });
      openOneLine().nudge();
      assert.deepEqual(show('C-200'), ['2/0 AWG', 350]);
      const drawn = scenario => store.getOneLine(scenario).sheets[0].components[0].connections[0].cable;
      assert.deepEqual([drawn('base').conductor_size, Number(drawn('base').length)], ['4/0 AWG', 450]);
      assert.deepEqual([drawn('option2').conductor_size, Number(drawn('option2').length)], ['2/0 AWG', 350]);
    } finally {
      store.switchScenario('base');
    }
    openOneLine().nudge();
    assert.deepEqual(show('C-200'), ['4/0 AWG', 450]);
  });

  it('recalculates impedance for a length edited in the schedule', () => {
    // 0.164 Ω/km x 300 ft x 0.0003048 km/ft = 0.01499616 Ω; at 450 ft 0.02249424 Ω
    const Z = { r: 0.01499616 };
    const components = drawing();
    Object.assign(components[0].connections[0], { impedance: { ...Z } });
    Object.assign(components[0].connections[0].cable, { resistance_per_km: 0.164, impedance: { ...Z } });
    seed(components);
    // The Cable Schedule cannot show the total impedance and saves the cell blank.
    editRow('C-200', { length: 450, impedance: '' });
    const page = openOneLine();
    const drawn = page.find('b1').connections[0];
    assert.ok(Math.abs(drawn.cable.impedance.r - 0.02249424) < 1e-9);
    assert.ok(Math.abs(drawn.impedance.r - 0.02249424) < 1e-9);
    assert.equal(cableImpedanceIssue(drawn.cable), '');
    page.nudge();
    assert.ok(Math.abs(row('C-200').impedance.r - 0.02249424) < 1e-9);
  });

  it('keeps a typed impedance and an Ω/1000 ft override, and asks for a check after a schedule change', () => {
    const components = drawing();
    Object.assign(components[0].connections[0].cable, { impedance: { r: 0.05, x: 0.01 } });
    seed(components);
    editRow('C-200', { conductor_size: '4/0 AWG', length: 450, impedance: 0.06 });
    const page = openOneLine();
    const { cable } = page.find('b1').connections[0];
    assert.deepEqual(cable.impedance, { r: 0.05, x: 0.01 });
    assert.equal(cableImpedanceIssue(cable), 'Cable C-200 impedance was entered for #1 AWG, 300 ft; the Cable Schedule now shows 4/0 AWG, 450 ft. Check it in the cable details and save.');
    page.nudge();
    assert.equal(row('C-200').impedance, 0.06);
    assert.equal('impedance_entered_for' in row('C-200'), false);
  });
});
