// Off-page links in studies: a drawing split across sheets by an off-page link pair must study exactly
// like the same drawing on one sheet without the connector.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { joinSheetLinks, joinOneLineSheetLinks, sheetLinkJoinIssues } from '../analysis/sheetLinkJoin.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { buildLoadFlowModel } from '../analysis/loadFlowModel.js';
import { runLoadFlow } from '../analysis/loadFlow.js';
import { buildSequenceOfOperation } from '../analysis/sequenceOfOperation.mjs';
import { runReliability } from '../analysis/reliability.js';
import { runTransferStudy } from '../analysis/transferStudy.mjs';
import { runNetworkHarmonics } from '../analysis/harmonicNetwork.mjs';
import { findPairedConnector, getSheetLinkBadgeText, validateSheetLinks } from '../src/one-line/sheetLinks.mjs';
import { buildPersistedSheets } from '../src/one-line/sheetPersistenceController.mjs';
import { applyLoadFlowResultsToDiagram, applyShortCircuitResultsToDiagram } from '../src/one-line/studyResultProjection.mjs';

const out = (id, linkId, connections = []) => ({ id, type: 'sheet_link', subtype: 'link_source', props: { link_id: linkId, linked_sheet: 'Sheet 2' }, connections });
const into = (id, linkId, connections = []) => ({ id, type: 'sheet_link', subtype: 'link_target', props: { link_id: linkId, linked_sheet: 'Sheet 1' }, connections });
const bus = (id, voltage, connections = []) => ({ id, type: 'bus', subtype: 'Bus', voltage, connections });
const utility = (id, voltage, target) => ({ id, type: 'utility_source', voltage, thevenin_mva: 50, xr_ratio: 10, connections: [{ target, sourcePort: 0, targetPort: 0 }] });
const transformer = (id, connections) => ({ id, type: 'transformer', subtype: 'two_winding', kva: 500, voltage_primary: 4160, voltage_secondary: 480, percent_z: 5.75, xr_ratio: 6, connections });
const load = id => ({ id, type: 'load', subtype: 'load', voltage: 480, kw: 300, kvar: 150, connections: [] });
const wire = (target, sourcePort = 0, targetPort = 0) => ({ target, sourcePort, targetPort });
const oneSheet = components => ({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components }] });
const twoSheets = (first, second) => ({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components: first }, { name: 'Sheet 2', components: second }] });
const flat = oneLine => oneLine.sheets.flatMap(sheet => sheet.components);
// The diagram as the editor saves it: each sheet also carries a record of every wire (`from`, `to`).
const editorSaved = oneLine => ({
  activeSheet: 0,
  sheets: buildPersistedSheets({ sheets: structuredClone(oneLine.sheets), activeSheet: 0, components: structuredClone(oneLine.sheets[0].components), layers: [], protectionZones: [] })
});

// Transformer secondary at the bottom of sheet 1, its 480 V bus on sheet 2.
const transformerEdge = {
  direct: oneSheet([
    utility('U', 4160, 'B0'), bus('B0', 4160, [wire('XF')]), transformer('XF', [wire('B2', 1, 0)]), bus('B2', 480, [wire('LD')]), load('LD')
  ]),
  split: twoSheets(
    [utility('U', 4160, 'B0'), bus('B0', 4160, [wire('XF')]), transformer('XF', [wire('LO', 1, 0)]), out('LO', 'L1')],
    [into('LI', 'L1', [wire('B2')]), bus('B2', 480, [wire('LD')]), load('LD')]
  )
};

// A 480 V bus continued on sheet 2 (bus-to-bus through the link).
const busEdge = {
  direct: oneSheet([
    utility('U', 4160, 'B0'), bus('B0', 4160, [wire('XF')]), transformer('XF', [wire('B1', 1, 0)]), bus('B1', 480, [wire('B2', 2, 0)]), bus('B2', 480, [wire('LD')]), load('LD')
  ]),
  split: twoSheets(
    [utility('U', 4160, 'B0'), bus('B0', 4160, [wire('XF')]), transformer('XF', [wire('B1', 1, 0)]), bus('B1', 480, [wire('LO', 2, 0)]), out('LO', 'L1')],
    [into('LI', 'L1', [wire('B2')]), bus('B2', 480, [wire('LD')]), load('LD')]
  )
};

// The transformer is on sheet 2, fed from a 4.16 kV bus on sheet 1.
const transformerInSide = {
  direct: oneSheet([
    utility('U', 4160, 'B0'), bus('B0', 4160, [wire('XF', 3, 0)]), transformer('XF', [wire('B2', 1, 0)]), bus('B2', 480, [wire('LD')]), load('LD')
  ]),
  split: twoSheets(
    [utility('U', 4160, 'B0'), bus('B0', 4160, [wire('LO', 3, 0)]), out('LO', 'L1')],
    [into('LI', 'L1', [wire('XF', 0, 0)]), transformer('XF', [wire('B2', 1, 0)]), bus('B2', 480, [wire('LD')]), load('LD')]
  )
};

const CASES = { 'transformer then link': transformerEdge, 'bus then link': busEdge, 'link then transformer': transformerInSide };

describe('joinSheetLinks', () => {
  it('returns the same arrays when there is nothing to join', () => {
    const plain = flat(transformerEdge.direct);
    assert.equal(joinSheetLinks(plain).components, plain);
    const unpaired = [bus('B', 480, [wire('LO')]), out('LO', 'L1')];
    assert.equal(joinSheetLinks(unpaired).components, unpaired);
    assert.equal(joinOneLineSheetLinks(transformerEdge.direct), transformerEdge.direct);
  });

  it('joins the two wires, keeps the ports and owner, and leaves the drawing untouched', () => {
    const before = JSON.stringify(transformerEdge.split);
    const { components, joined, issues } = joinSheetLinks(flat(transformerEdge.split));
    assert.equal(JSON.stringify(transformerEdge.split), before, 'the drawing is not modified');
    assert.deepEqual(joined, ['L1']);
    assert.deepEqual(issues, []);
    assert.deepEqual(components.map(comp => comp.id), ['U', 'B0', 'XF', 'B2', 'LD']);
    assert.deepEqual(components.find(comp => comp.id === 'XF').connections, [wire('B2', 1, 0)], 'the transformer still owns its secondary wire, on port 1');
    const untouched = flat(transformerEdge.split).find(comp => comp.id === 'B0');
    assert.equal(components.find(comp => comp.id === 'B0'), untouched, 'components that do not change are the same objects');
  });

  it('follows the drawn direction when both wires were drawn towards the Out side', () => {
    const { components } = joinSheetLinks([
      bus('X', 480), out('LO', 'L1', [wire('X', 0, 4)]),
      into('LI', 'L1'), bus('Y', 480, [wire('LI', 5, 0)])
    ]);
    assert.deepEqual(components.find(comp => comp.id === 'Y').connections, [wire('X', 5, 4)], 'drawn Y to In and Out to X, so Y feeds X');
    assert.deepEqual(components.find(comp => comp.id === 'X').connections, []);
  });

  it('runs from the Out side when the wires point both into the connectors', () => {
    const { components } = joinSheetLinks([
      bus('X', 480, [wire('LO', 2, 0)]), out('LO', 'L1'),
      into('LI', 'L1'), bus('Y', 480, [wire('LI', 6, 0)])
    ]);
    assert.deepEqual(components.find(comp => comp.id === 'X').connections, [wire('Y', 2, 6)]);
    assert.deepEqual(components.find(comp => comp.id === 'Y').connections, []);
  });

  it('keeps a cable drawn on either side', () => {
    const cable = { tag: 'C-1', conductor_size: '4/0', length_ft: 120 };
    const { components } = joinSheetLinks([
      bus('X', 480, [{ ...wire('LO'), cable: null, impedance: { r: 0, x: 0 }, phases: [], mid: 12 }]), out('LO', 'L1'),
      into('LI', 'L1', [{ ...wire('Y'), cable, cableRef: 'C-1', phases: ['A', 'B', 'C'] }]), bus('Y', 480)
    ]);
    const joinedWire = components.find(comp => comp.id === 'X').connections[0];
    assert.deepEqual(joinedWire.cable, cable);
    assert.equal(joinedWire.cableRef, 'C-1');
    assert.deepEqual(joinedWire.phases, ['A', 'B', 'C']);
    assert.equal(joinedWire.target, 'Y');
    assert.equal('mid' in joinedWire, false, 'drawing-only fields are dropped');
  });

  it('refuses, and reports, when both wires carry different circuit data', () => {
    const drawn = [
      bus('X', 480, [{ ...wire('LO'), cable: { tag: 'C-1' } }]), out('LO', 'L1'),
      into('LI', 'L1', [{ ...wire('Y'), cable: { tag: 'C-2' } }]), bus('Y', 480)
    ];
    const { components, issues } = joinSheetLinks(drawn);
    assert.equal(components, drawn, 'left as drawn');
    assert.equal(issues.length, 1);
    assert.match(issues[0].message, /different cable/);
  });

  it('refuses ambiguous links and says why', () => {
    const duplicate = joinSheetLinks([bus('X', 480, [wire('A')]), out('A', 'L1'), out('B', 'L1'), into('C', 'L1', [wire('Y')]), bus('Y', 480)]);
    assert.equal(duplicate.joined.length, 0);
    assert.match(duplicate.issues[0].message, /2 Out and 1 In/);
    const fanOut = joinSheetLinks([bus('X', 480, [wire('LO')]), out('LO', 'L1'), into('LI', 'L1', [wire('Y'), wire('Z')]), bus('Y', 480), bus('Z', 480)]);
    assert.equal(fanOut.joined.length, 0);
    assert.match(fanOut.issues[0].message, /more than one wire/);
    const shorted = joinSheetLinks([bus('X', 480, [wire('LO')]), out('LO', 'L1', [wire('LI')]), into('LI', 'L1', [wire('Y')]), bus('Y', 480)]);
    assert.equal(shorted.joined.length, 0);
    assert.match(shorted.issues[0].message, /wired to each other/);
  });

  it('reads the subtype the editor saves (sheet_link_link_source), for the studies, the partner lookup and the badge', () => {
    const editorOut = { ...out('LO', 'L1', []), subtype: 'sheet_link_link_source' };
    const editorIn = { ...into('LI', 'L1', [wire('Y')]), subtype: 'sheet_link_link_target' };
    const { joined } = joinSheetLinks([bus('X', 480, [wire('LO')]), editorOut, editorIn, bus('Y', 480)]);
    assert.deepEqual(joined, ['L1']);
    const sheets = [{ name: 'Sheet 1', components: [editorOut] }, { name: 'Sheet 2', components: [editorIn] }];
    assert.equal(findPairedConnector('L1', editorOut.subtype, sheets)?.component.id, 'LI');
    assert.equal(findPairedConnector('L1', editorIn.subtype, sheets)?.component.id, 'LO');
    assert.deepEqual(validateSheetLinks(sheets), [], 'a matched pair drawn in the editor is not flagged');
    assert.equal(getSheetLinkBadgeText(editorOut), '→ Sheet 2');
    assert.equal(getSheetLinkBadgeText(editorIn), '← Sheet 1');
  });

  it('pairs link ids the way the editor shows them (trimmed text)', () => {
    const { joined } = joinSheetLinks([bus('X', 480, [wire('LO')]), out('LO', ' 7 '), into('LI', 7, [wire('Y')]), bus('Y', 480)]);
    assert.deepEqual(joined, ['7']);
  });

  it('follows a run across three sheets', () => {
    const { components } = joinSheetLinks([
      bus('X', 480, [wire('O1')]), out('O1', 'L1'),
      into('I1', 'L1', [wire('O2')]), out('O2', 'L2'),
      into('I2', 'L2', [wire('Y')]), bus('Y', 480)
    ]);
    assert.deepEqual(components.map(comp => comp.id), ['X', 'Y']);
    assert.deepEqual(components[0].connections, [wire('Y')]);
  });

  it('keeps every sheet and its other fields in the study view of the one-line', () => {
    const joined = joinOneLineSheetLinks(transformerEdge.split);
    assert.deepEqual(joined.sheets.map(sheet => sheet.name), ['Sheet 1', 'Sheet 2']);
    assert.deepEqual(joined.sheets.map(sheet => sheet.components.map(comp => comp.id)), [['U', 'B0', 'XF'], ['B2', 'LD']]);
    assert.equal(joined.activeSheet, 0);
  });

  it('replaces the editor\'s mirror records of the two wires with one record of the joined wire', () => {
    const saved = editorSaved(transformerEdge.split);
    const joined = joinOneLineSheetLinks(saved);
    assert.deepEqual(joined.sheets.map(sheet => sheet.connections.map(record => `${record.from}>${record.to}`)), [['U>B0', 'B0>XF', 'XF>B2'], ['B2>LD']]);
    const record = joined.sheets[0].connections[2];
    assert.deepEqual([record.sourcePort, record.targetPort], [1, 0]);
    const flatJoin = joinSheetLinks(flat(saved), saved.sheets.flatMap(sheet => sheet.connections));
    assert.deepEqual(flatJoin.connections.map(item => `${item.from}>${item.to}`), ['U>B0', 'B0>XF', 'B2>LD', 'XF>B2']);
  });

  it('reports ambiguous links in the diagram validation', () => {
    const sheets = [
      { name: 'Sheet 1', components: [out('A', 'L1'), out('B', 'L1')] },
      { name: 'Sheet 2', components: [into('C', 'L1')] }
    ];
    assert.deepEqual(sheetLinkJoinIssues(sheets).map(issue => issue.component), ['A', 'B', 'C']);
    assert.deepEqual(sheetLinkJoinIssues([{ name: 'Sheet 1', components: [bus('X', 480)] }]), []);
    const flagged = validateSheetLinks(sheets).filter(issue => /studies do not connect/.test(issue.message));
    assert.deepEqual(flagged.map(issue => [issue.component, issue.sheetIndex]), [['A', 0], ['B', 0], ['C', 1]]);
  });
});

describe('studies across an off-page link match the same drawing on one sheet', () => {
  for (const [label, { direct, split }] of Object.entries(CASES)) {
    it(`short circuit: ${label}`, () => {
      const expected = runShortCircuit({ oneLine: structuredClone(direct), cables: [] });
      const actual = runShortCircuit({ oneLine: structuredClone(split), cables: [] });
      assert.ok(expected.B2.threePhaseKA > 0, 'the one-sheet drawing has fault current at B2');
      assert.deepEqual(actual, expected);
      // The same flat list the one-line page hands to the solver.
      assert.deepEqual(runShortCircuit(flat(structuredClone(split)), { cables: [] }), expected);
    });

    it(`load flow: ${label}`, () => {
      const expectedModel = buildLoadFlowModel(structuredClone(direct));
      const actualModel = buildLoadFlowModel(structuredClone(split));
      assert.deepEqual(actualModel.branches, expectedModel.branches);
      const expected = runLoadFlow(expectedModel, { baseMVA: 1, balanced: true });
      const actual = runLoadFlow(actualModel, { baseMVA: 1, balanced: true });
      const vm = result => Object.fromEntries(result.buses.map(entry => [entry.id, Number(entry.Vm.toFixed(6))]));
      assert.ok(vm(expected).B2 < 0.999, 'the load on B2 sags the voltage, so connectivity is tested');
      assert.deepEqual(vm(actual), vm(expected));
    });

    it(`load flow and short circuit on the diagram as the editor saves it: ${label}`, () => {
      const expectedModel = buildLoadFlowModel(editorSaved(direct));
      const actualModel = buildLoadFlowModel(editorSaved(split));
      assert.deepEqual(actualModel.branches, expectedModel.branches);
      const vm = model => Object.fromEntries(runLoadFlow(model, { baseMVA: 1, balanced: true }).buses.map(entry => [entry.id, Number(entry.Vm.toFixed(6))]));
      assert.deepEqual(vm(actualModel), vm(expectedModel));
      assert.deepEqual(runShortCircuit({ oneLine: editorSaved(split), cables: [] }), runShortCircuit({ oneLine: editorSaved(direct), cables: [] }));
    });
  }

  it('a second run, after the results are written onto the drawing, still joins the pair', () => {
    // Both wires drawn out from the connectors, so each carries the saved fault current of a different component.
    const direct = transformerEdge.direct;
    const split = twoSheets(
      [utility('U', 4160, 'B0'), bus('B0', 4160, [wire('XF')]), transformer('XF', []), out('LO', 'L1', [wire('XF', 0, 1)])],
      [into('LI', 'L1', [wire('B2')]), bus('B2', 480, [wire('LD')]), load('LD')]
    );
    const runTwice = oneLine => {
      const drawn = editorSaved(oneLine);
      const first = runShortCircuit({ oneLine: drawn, cables: [] });
      applyShortCircuitResultsToDiagram(drawn, first);
      // Both wires meet the same 480 V point, so a new run gives them the same current. A project saved before the
      // transformer was reported per side holds another value on the wire that lands on its secondary.
      flat(drawn).filter(comp => comp.id === 'LO').forEach(comp => { comp.connections[0].faultKA = 0.8; });
      const model = buildLoadFlowModel(drawn);
      applyLoadFlowResultsToDiagram(drawn, runLoadFlow(model, { baseMVA: 1, balanced: true }));
      return { drawn, first, second: runShortCircuit({ oneLine: drawn, cables: [] }), branches: buildLoadFlowModel(drawn).branches };
    };
    const expected = runTwice(direct);
    const actual = runTwice(split);
    const faultOn = id => flat(actual.drawn).find(comp => comp.id === id).connections[0].faultKA;
    assert.ok(faultOn('LO') > 0 && faultOn('LI') > 0 && faultOn('LO') !== faultOn('LI'), 'the two wires carry different saved fault currents');
    assert.deepEqual(actual.first, expected.first);
    assert.deepEqual(actual.second, expected.second);
    assert.deepEqual(actual.branches, expected.branches);
    assert.deepEqual(joinSheetLinks(flat(actual.drawn)).issues, []);
  });

  it('the harmonic network places a source on the other sheet at its bus', () => {
    const hbus = (id, busType, connections = []) => ({ id, type: 'bus', subtype: 'Bus', busType, baseKV: 0.48, connections });
    const utilityBus = () => ({ ...hbus('UTILITY', 'slack', [{ target: 'BUS-1', impedance: { r: 0.01, x: 0.02 } }]), z1: { r: 0.01, x: 0.02 } });
    const vfd = { id: 'VFD', type: 'load', subtype: 'VFD', harmonicSource: true, amps: 100, baseKV: 0.48, harmonics: { 5: 20 }, connections: [] };
    const expected = runNetworkHarmonics({ oneLine: oneSheet([utilityBus(), hbus('BUS-1', 'PQ', [wire('VFD')]), vfd]) });
    assert.equal(expected.sources.VFD.busId, 'BUS-1');
    const actual = runNetworkHarmonics({ oneLine: twoSheets([utilityBus(), hbus('BUS-1', 'PQ', [wire('LO')]), out('LO', 'L1')], [into('LI', 'L1', [wire('VFD')]), vfd]) });
    assert.deepEqual(actual, expected);
  });

  it('sequence of operation finds the breaker on the other sheet', () => {
    const device = { id: 'dev', name: 'Test breaker', curve: [{ current: 100, time: 100 }, { current: 10000, time: 0.05 }] };
    const breaker = (id, target) => ({ id, type: 'breaker', subtype: 'lv_cb', tag: id, connections: [wire(target)] });
    const direct = [utility('U', 480, 'CB'), breaker('CB', 'B1'), bus('B1', 480, [wire('B2')]), bus('B2', 480)];
    const split = [utility('U', 480, 'CB'), breaker('CB', 'B1'), bus('B1', 480, [wire('LO')]), out('LO', 'L1'), into('LI', 'L1', [wire('B2')]), bus('B2', 480)];
    const run = components => buildSequenceOfOperation({
      components, faultId: 'B2', faultCurrentA: 5000,
      isSource: comp => comp.type === 'utility_source', isProtective: comp => comp.type === 'breaker', resolveDevice: () => device
    });
    const expected = run(direct);
    assert.equal(expected.rows.length, 1);
    assert.deepEqual(run(split), expected);
  });

  it('reliability keeps the sheet-2 load connected to its source', () => {
    const withData = components => components.map(comp => (comp.type === 'sheet_link' ? comp : { ...comp, mtbf: 50000, mttr: 8 }));
    const expected = runReliability(withData(flat(structuredClone(busEdge.direct))));
    const actual = runReliability(withData(flat(structuredClone(busEdge.split))));
    assert.deepEqual(actual, expected);
  });

  it('the transfer study keeps the sheet-2 bus energized', () => {
    const expected = runTransferStudy({ components: flat(structuredClone(busEdge.direct)), steps: [] });
    const actual = runTransferStudy({ components: flat(structuredClone(busEdge.split)), steps: [] });
    assert.deepEqual(expected.steps?.[0]?.deEnergized ?? expected.results?.[0]?.deEnergized, []);
    assert.deepEqual(actual.steps?.[0]?.deEnergized ?? actual.results?.[0]?.deEnergized, []);
    const kA = result => (result.steps || result.results)[0].buses.B2.kA;
    assert.equal(kA(actual), kA(expected));
  });
});
