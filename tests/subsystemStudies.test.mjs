// Subsystems: grouping part of a one-line into a subsystem symbol with its own sheet must leave every
// study result unchanged, and ungrouping must give the drawing back.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { joinSheetLinks, joinOneLineSheetLinks, sheetLinkJoinIssues, subsystemPart } from '../analysis/sheetLinkJoin.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { buildLoadFlowModel } from '../analysis/loadFlowModel.js';
import { runLoadFlow } from '../analysis/loadFlow.js';
import { buildSequenceOfOperation } from '../analysis/sequenceOfOperation.mjs';
import { runReliability } from '../analysis/reliability.js';
import { runTransferStudy } from '../analysis/transferStudy.mjs';
import { buildPersistedSheets } from '../src/one-line/sheetPersistenceController.mjs';
import { buildScheduleDataFromComponents } from '../src/one-line/scheduleDataModel.mjs';
import { applyLoadFlowResultsToDiagram, applyShortCircuitResultsToDiagram } from '../src/one-line/studyResultProjection.mjs';
import {
  createSubsystemSheet, findSubsystemSheet, groupIntoSubsystem, subsystemBadgeText, subsystemDestination, ungroupSubsystem
} from '../src/one-line/subsystemModel.mjs';

const place = (comp, x, y) => ({ ...comp, x, y, width: 80, height: 40 });
const bus = (id, voltage, connections = []) => ({ id, type: 'bus', subtype: 'Bus', voltage, connections });
const utility = (id, voltage, target) => ({ id, type: 'utility_source', voltage, thevenin_mva: 50, xr_ratio: 10, connections: [{ target, sourcePort: 0, targetPort: 0 }] });
const transformer = (id, connections) => ({ id, type: 'transformer', subtype: 'two_winding', kva: 500, voltage_primary: 4160, voltage_secondary: 480, percent_z: 5.75, xr_ratio: 6, connections });
const load = id => ({ id, type: 'load', subtype: 'load', voltage: 480, kw: 300, kvar: 150, connections: [] });
const breaker = (id, target) => ({ id, type: 'breaker', subtype: 'lv_cb', tag: id, connections: [{ target, sourcePort: 0, targetPort: 0 }] });
const wire = (target, sourcePort = 0, targetPort = 0, extra = {}) => ({ target, sourcePort, targetPort, ...extra });
const cable = { tag: 'C-MCC', conductor_size: '4/0', length_ft: 140 };
// The cable schedule the short-circuit study reads the wire's cable from.
const cables = [{ tag: 'C-MCC', conductor_size: '4/0', length_ft: 140, length: 140, conductor_material: 'Copper', conductors: 3, insulation_type: 'THHN' }];

/** A utility, a 4.16 kV bus, a transformer drawn from its primary, a 480 V bus with a cable to the MCC bus, a load. */
const drawing = () => ({
  activeSheet: 0,
  sheets: [{
    name: 'Sheet 1',
    components: [
      place(utility('U', 4160, 'B0'), 0, 0),
      place(bus('B0', 4160, [wire('XF', 3, 0)]), 0, 100),
      place(transformer('XF', [wire('B1', 1, 0)]), 0, 200),
      place(bus('B1', 480, [wire('MCC', 2, 0, { cable })]), 0, 300),
      place(bus('MCC', 480, [wire('LD')]), 0, 400),
      place(load('LD'), 0, 500)
    ]
  }]
});

let nextId = 0;
const makeId = () => `n${(nextId += 1)}`;
/** @returns {{ activeSheet: number, sheets: any[] }} */
function grouped(oneLine, ids, name = 'MCC-1', sheetIndex = 0) {
  const result = groupIntoSubsystem({ sheets: oneLine.sheets, sheetIndex, componentIds: ids, name, makeId });
  assert.ok(!('error' in result), 'error' in result ? result.error : '');
  return { activeSheet: 0, sheets: result.sheets };
}
const flat = oneLine => oneLine.sheets.flatMap(sheet => sheet.components);
const editorSaved = oneLine => ({
  activeSheet: 0,
  sheets: buildPersistedSheets({ sheets: structuredClone(oneLine.sheets), activeSheet: 0, components: structuredClone(oneLine.sheets[0].components), layers: [], protectionZones: [] })
});
const vm = model => Object.fromEntries(runLoadFlow(model, { baseMVA: 1, balanced: true }).buses.map(entry => [entry.id, Number(entry.Vm.toFixed(6))]));

const GROUPINGS = {
  'the MCC and its load (one wire in, drawn from outside)': ['MCC', 'LD'],
  'the transformer and everything below it (wire drawn from outside on port 3)': ['XF', 'B1', 'MCC', 'LD'],
  'the 4.16 kV bus and transformer (one wire in, one wire out drawn from inside)': ['B0', 'XF'],
  'the 480 V bus alone (a cable on the wire out)': ['B1']
};

describe('grouping into a subsystem', () => {
  it('moves the selection to a new sheet and splits each crossing wire at a numbered port and pin', () => {
    const before = JSON.stringify(drawing());
    const oneLine = grouped(drawing(), ['B0', 'XF']);
    assert.equal(JSON.stringify(drawing()), before);
    const [parent, child] = oneLine.sheets;
    assert.equal(child.name, 'MCC-1');
    const block = parent.components.find(comp => subsystemPart(comp) === 'block');
    assert.deepEqual(parent.components.map(comp => comp.id).sort(), ['B1', 'LD', 'MCC', 'U', block.id].sort());
    assert.equal(block.ports.length, 2);
    const pins = child.components.filter(comp => subsystemPart(comp) === 'pin');
    assert.deepEqual(pins.map(pin => pin.props.pin), [1, 2]);
    assert.ok(pins.every(pin => pin.props.subsystem_id === block.id));
    // U was drawn to B0: it now runs to the symbol's port, and pin 1 runs on to B0.
    assert.deepEqual(parent.components.find(comp => comp.id === 'U').connections, [wire(block.id, 0, 0)]);
    assert.deepEqual(pins[0].connections, [wire('B0', 0, 0)]);
    // XF drew its secondary to B1: inside it runs to pin 2, outside the symbol's port 2 runs to B1 on port 0.
    assert.deepEqual(child.components.find(comp => comp.id === 'XF').connections, [wire(pins[1].id, 1, 0)]);
    assert.deepEqual(block.connections, [wire('B1', 1, 0)]);
    assert.equal(findSubsystemSheet(block, oneLine.sheets), 1);
  });

  it('keeps a cable on the part of the wire outside the subsystem', () => {
    const oneLine = grouped(drawing(), ['B1']);
    const block = oneLine.sheets[0].components.find(comp => subsystemPart(comp) === 'block');
    const out = block.connections.find(conn => conn.target === 'MCC');
    assert.deepEqual(out.cable, cable);
    const inner = oneLine.sheets[1].components.find(comp => comp.id === 'B1').connections[0];
    assert.equal('cable' in inner, false, 'the inside part carries no copy of the cable');
  });

  it('refuses without a selection, a name, or with a name another sheet has', () => {
    const sheets = drawing().sheets;
    assert.match(groupIntoSubsystem({ sheets, sheetIndex: 0, componentIds: [], name: 'X', makeId }).error, /Select/);
    assert.match(groupIntoSubsystem({ sheets, sheetIndex: 0, componentIds: ['LD'], name: ' ', makeId }).error, /name/);
    assert.match(groupIntoSubsystem({ sheets, sheetIndex: 0, componentIds: ['LD'], name: 'Sheet 1', makeId }).error, /already exists/);
  });

  it('opens the subsystem from its symbol and goes back up from a pin', () => {
    const oneLine = grouped(drawing(), ['MCC', 'LD']);
    const block = oneLine.sheets[0].components.find(comp => subsystemPart(comp) === 'block');
    const pin = oneLine.sheets[1].components.find(comp => subsystemPart(comp) === 'pin');
    assert.deepEqual(subsystemDestination(block, oneLine.sheets), { sheetIndex: 1, componentId: pin.id });
    assert.deepEqual(subsystemDestination(pin, oneLine.sheets), { sheetIndex: 0, componentId: block.id });
    assert.equal(subsystemBadgeText(block, oneLine.sheets), '▼ MCC-1');
    assert.equal(subsystemBadgeText(pin, oneLine.sheets), '', "a pin's label names it, so it has no note");
    assert.equal(pin.label, 'MCC-1 pin 1');
    // Renaming or moving the sheet does not lose it: the sheet is the one holding the pins.
    const renamed = { ...oneLine, sheets: [{ name: 'Other', components: [] }, { ...oneLine.sheets[1], name: 'Renamed' }, oneLine.sheets[0]] };
    assert.equal(findSubsystemSheet(block, renamed.sheets), 1);
  });

  it('gives a symbol placed from the palette a sheet with one pin per port', () => {
    const block = { id: 'S', type: 'subsystem', subtype: 'subsystem_block', label: 'Skid', x: 0, y: 0, width: 120, height: 60, ports: [{ x: 60, y: 0 }, { x: 60, y: 60 }], props: { sheet: '', notes: '' }, connections: [] };
    const sheets = [{ name: 'Sheet 1', components: [block] }, { name: 'Skid', components: [] }];
    const result = createSubsystemSheet({ sheets, blockId: 'S', makeId });
    assert.ok(!('error' in result));
    assert.equal(result.sheets[2].name, 'Skid (2)', 'a name another sheet has gets a number');
    const pins = result.sheets[2].components;
    assert.deepEqual(pins.map(pin => [pin.props.subsystem_id, pin.props.pin]), [['S', 1], ['S', 2]]);
    assert.equal(findSubsystemSheet(result.sheets[0].components[0], result.sheets), 2);
    assert.match(createSubsystemSheet({ sheets: result.sheets, blockId: 'S', makeId }).error, /already has a sheet/);
  });

  it('ungroups back to the drawing it came from', () => {
    for (const ids of Object.values(GROUPINGS)) {
      const original = drawing();
      const oneLine = grouped(original, ids);
      const block = oneLine.sheets[0].components.find(comp => subsystemPart(comp) === 'block');
      const result = ungroupSubsystem({ sheets: oneLine.sheets, blockId: block.id });
      assert.ok(!('error' in result), 'error' in result ? result.error : '');
      assert.equal(result.sheets.length, 1);
      const wiring = components => Object.fromEntries(components.map(comp => [comp.id, comp.connections]).sort());
      assert.deepEqual(wiring(result.sheets[0].components), wiring(original.sheets[0].components), ids.join(', '));
    }
  });
});

describe('studies of a grouped drawing match the drawing before grouping', () => {
  for (const [label, ids] of Object.entries(GROUPINGS)) {
    it(`short circuit and load flow: ${label}`, () => {
      const direct = drawing();
      const split = grouped(drawing(), ids);
      const expected = runShortCircuit({ oneLine: structuredClone(direct), cables });
      assert.ok(expected.LD.threePhaseKA > 0, 'the load is reached from the source');
      assert.deepEqual(runShortCircuit({ oneLine: structuredClone(split), cables }), expected);
      assert.deepEqual(runShortCircuit(flat(structuredClone(split)), { cables }), expected);
      const expectedModel = buildLoadFlowModel(structuredClone(direct));
      const actualModel = buildLoadFlowModel(structuredClone(split));
      assert.deepEqual(actualModel.branches, expectedModel.branches);
      assert.ok(vm(expectedModel).MCC < 0.999, 'the load sags the MCC bus, so connectivity is tested');
      assert.deepEqual(vm(actualModel), vm(expectedModel));
      // As the editor saves it, with a record of every wire on each sheet.
      assert.deepEqual(runShortCircuit({ oneLine: editorSaved(split), cables }), runShortCircuit({ oneLine: editorSaved(direct), cables }));
      assert.deepEqual(vm(buildLoadFlowModel(editorSaved(split))), vm(buildLoadFlowModel(editorSaved(direct))));
    });
  }

  it('a subsystem inside a subsystem unfolds the same way', () => {
    const outer = grouped(drawing(), ['XF', 'B1', 'MCC', 'LD'], 'Substation');
    const nested = groupIntoSubsystem({ sheets: outer.sheets, sheetIndex: 1, componentIds: ['MCC', 'LD'], name: 'MCC-1', makeId });
    assert.ok(!('error' in nested));
    const split = { activeSheet: 0, sheets: nested.sheets };
    assert.equal(split.sheets.length, 3);
    assert.deepEqual(runShortCircuit({ oneLine: split, cables }), runShortCircuit({ oneLine: drawing(), cables }));
    assert.deepEqual(vm(buildLoadFlowModel(editorSaved(split))), vm(buildLoadFlowModel(editorSaved(drawing()))));
    const studied = joinOneLineSheetLinks(split);
    assert.deepEqual(studied.sheets.flatMap(sheet => sheet.components).map(comp => comp.id).sort(), ['B0', 'B1', 'LD', 'MCC', 'U', 'XF']);
  });

  it('a second run, after the results are written onto the drawing, still joins every port', () => {
    const runTwice = oneLine => {
      const drawn = editorSaved(oneLine);
      const first = runShortCircuit({ oneLine: drawn, cables });
      applyShortCircuitResultsToDiagram(drawn, first);
      applyLoadFlowResultsToDiagram(drawn, runLoadFlow(buildLoadFlowModel(drawn), { baseMVA: 1, balanced: true }));
      return { drawn, first, second: runShortCircuit({ oneLine: drawn, cables }) };
    };
    const expected = runTwice(drawing());
    const actual = runTwice(grouped(drawing(), ['B0', 'XF']));
    assert.deepEqual(actual.first, expected.first);
    assert.deepEqual(actual.second, expected.second);
    assert.deepEqual(joinSheetLinks(flat(actual.drawn)).issues, []);
  });

  it('sequence of operation, reliability and the transfer study see through the subsystem', () => {
    const device = { id: 'dev', name: 'Test breaker', curve: [{ current: 100, time: 100 }, { current: 10000, time: 0.05 }] };
    const plain = { activeSheet: 0, sheets: [{ name: 'Sheet 1', components: [
      place(utility('U', 480, 'CB'), 0, 0), place(breaker('CB', 'B1'), 0, 100), place(bus('B1', 480, [wire('B2')]), 0, 200), place(bus('B2', 480), 0, 300)
    ] }] };
    const split = grouped(plain, ['B2']);
    const run = components => buildSequenceOfOperation({
      components, faultId: 'B2', faultCurrentA: 5000,
      isSource: comp => comp.type === 'utility_source', isProtective: comp => comp.type === 'breaker', resolveDevice: () => device
    });
    assert.equal(run(flat(plain)).rows.length, 1);
    assert.deepEqual(run(flat(split)), run(flat(plain)));
    const withData = components => components.map(comp => (subsystemPart(comp) ? comp : { ...comp, mtbf: 50000, mttr: 8 }));
    assert.deepEqual(runReliability(withData(flat(split))), runReliability(withData(flat(plain))));
    const kA = result => (result.steps || result.results)[0].buses.B2.kA;
    assert.equal(kA(runTransferStudy({ components: flat(split), steps: [] })), kA(runTransferStudy({ components: flat(plain), steps: [] })));
  });
});

describe('the cable schedule of a grouped drawing', () => {
  it('names the equipment at the cable\'s real ends, not the subsystem symbol', () => {
    const helpers = {
      getCategory: comp => (comp.type === 'load' ? 'load' : comp.type === 'bus' ? 'bus' : 'equipment'),
      getComponentTag: comp => comp?.tag || comp?.label || comp?.id || '',
      isConductorSegmentComponent: () => false,
      isBusComponent: comp => comp.type === 'bus',
      hasStoredPhases: () => false,
      buildCableSpecFromComponent: () => null,
      formatLoadFlowCurrentValue: value => value
    };
    const ends = components => {
      const row = buildScheduleDataFromComponents(components, helpers).cables.find(item => item.tag === 'C-MCC');
      return [row?.from_tag, row?.to_tag];
    };
    assert.deepEqual(ends(flat(drawing())), ['B1', 'MCC']);
    const split = flat(grouped(drawing(), ['B1'], 'Switchgear'));
    assert.notDeepEqual(ends(split), ['B1', 'MCC'], 'read as drawn, the cable runs from the symbol');
    assert.deepEqual(ends(joinSheetLinks(split).components), ['B1', 'MCC']);
  });
});

describe('subsystem problems the studies report instead of guessing', () => {
  const parts = () => {
    const oneLine = grouped(drawing(), ['MCC', 'LD']);
    const [parent, child] = oneLine.sheets;
    const block = parent.components.find(comp => subsystemPart(comp) === 'block');
    const pin = child.components.find(comp => subsystemPart(comp) === 'pin');
    return { oneLine, parent, child, block, pin };
  };

  it('two pins with one number', () => {
    const { oneLine, child, pin, block } = parts();
    child.components.push({ ...pin, id: 'dup', connections: [] });
    const issues = sheetLinkJoinIssues(oneLine.sheets);
    assert.ok(issues.some(issue => issue.component === 'dup' && /has 2 pins numbered 1/.test(issue.message)));
    assert.equal(runShortCircuit({ oneLine, cables }).LD?.threePhaseKA ?? 0, 0, 'not joined, so the load is cut off as drawn');
    assert.ok(block);
  });

  it('a pin for no symbol, a pin beyond the symbol\'s ports, and a wired port with no pin', () => {
    const { oneLine, child, pin, block } = parts();
    child.components.push({ ...pin, id: 'stray', props: { ...pin.props, subsystem_id: 'gone' }, connections: [] });
    child.components.push({ ...pin, id: 'extra', props: { ...pin.props, pin: 4 }, connections: [] });
    block.ports.push({ x: 0, y: 60 });
    oneLine.sheets[0].components.find(comp => comp.id === 'B1').connections.push(wire(block.id, 4, 1));
    const messages = sheetLinkJoinIssues(oneLine.sheets).map(issue => `${issue.component}: ${issue.message}`);
    assert.ok(messages.some(text => /^stray: .*belongs to no subsystem symbol/.test(text)), messages.join('\n'));
    assert.ok(messages.some(text => /^extra: .*has no port 4/.test(text)), messages.join('\n'));
    assert.ok(messages.some(text => new RegExp(`^${block.id}: .*wire on port 2 but no pin 2`).test(text)), messages.join('\n'));
  });

  it('two wires on one port, named by the subsystem and pin', () => {
    const { oneLine, block } = parts();
    oneLine.sheets[0].components.find(comp => comp.id === 'B0').connections.push(wire(block.id, 5, 0));
    const issues = sheetLinkJoinIssues(oneLine.sheets);
    assert.ok(issues.some(issue => /^Subsystem "MCC-1" pin 1 has more than one wire/.test(issue.message)), issues.map(issue => issue.message).join('\n'));
    const result = ungroupSubsystem({ sheets: oneLine.sheets, blockId: block.id });
    assert.match(result.error, /more than one wire/);
  });

  it('a drawing without subsystems or links is returned as it is', () => {
    const components = flat(drawing());
    assert.equal(joinSheetLinks(components).components, components);
  });
});
