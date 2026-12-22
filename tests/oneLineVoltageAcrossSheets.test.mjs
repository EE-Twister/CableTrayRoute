// Item 51: a circuit that continues on another sheet through an off-page link keeps its voltage there.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createVoltagePropagation } from '../src/one-line/voltagePropagation.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { place, placeBus, placeTransformer, placeUtility } from './helpers/oneLinePlacementFixture.mjs';

const link = (id, half, connections = []) => ({ id, type: 'sheet_link', subtype: `sheet_link_link_${half}`, props: { link_id: 'L1' }, connections });
const wire = (target, extra = {}) => ({ target, sourcePort: 0, targetPort: 0, ...extra });
const setup = sheets => {
  let changes = 0;
  const api = createVoltagePropagation({
    getComponentMeta: () => ({}),
    getSheets: () => sheets,
    isSourceComponent: comp => comp.type === 'utility_source',
    isBusComponent: comp => comp.type === 'bus',
    scheduleImplicitHistoryUpdate: () => { changes += 1; }
  });
  return { render() { changes = 0; api.applyTransformerVoltages(); api.propagateSourceVoltagesToBuses(); return changes; } };
};
const drawing = (secondaryKV = 0.48) => [
  { name: 'Main', components: [
    placeUtility('U', 13.8, 500, ['T']),
    placeTransformer('T', { kva: 1500, z: 5.75, xr: 6, primaryKV: 13.8, secondaryKV }, 'OUT'),
    link('OUT', 'source')
  ] },
  { name: 'Feeder', components: [link('IN', 'target', [wire('B2')]), placeBus('B2', 13.8, [wire('B3')]), placeBus('B3', 13.8)] }
];
const at = (sheets, id) => sheets.flatMap(sheet => sheet.components).find(comp => comp.id === id);

describe('voltage on a linked sheet', () => {
  it('follows the transformer secondary through the off-page link', () => {
    const sheets = drawing();
    const page = setup(sheets);
    page.render();
    for (const id of ['B2', 'B3', 'OUT', 'IN']) {
      assert.equal(at(sheets, id).voltage, '480', id);
      assert.equal(at(sheets, id).baseKV, 0.48, id);
    }
    assert.equal(at(sheets, 'B2').prefault_voltage, 0.48);
    // the wires on both sides of the link are labelled too, and a second pass finds nothing to change
    assert.equal(at(sheets, 'T').connections[0].voltage, '480');
    assert.equal(at(sheets, 'IN').connections[0].voltage, '480');
    assert.equal(page.render(), 0);
    at(sheets, 'T').volts_secondary = 415;
    page.render();
    assert.equal(at(sheets, 'B3').voltage, '415');
    assert.equal(page.render(), 0);
  });

  it('follows a utility through the link, whichever sheet is open', () => {
    const sheets = [
      { components: [placeUtility('U', 0.48, 20, ['OUT']), link('OUT', 'source')] },
      { components: [link('IN', 'target', [wire('B2')]), placeBus('B2', 13.8)] }
    ];
    setup(sheets).render();
    assert.equal(at(sheets, 'B2').baseKV, 0.48);
  });

  it('gives a fault current at 480 V, not at the 13.8 kV of a new bus', () => {
    // Utility 13.8^2/500 = 0.381 ohm at 13.8 kV, x (0.48/13.8)^2 = 0.461 mohm; transformer
    // 0.48^2/1.5 x 5.75% = 8.832 mohm. X/R 10 and 6 make the sum 9.29 mohm, so
    // I = 1.05 x 480 / (1.732 x 9.29 mohm) = 31.3 kA.
    const sheets = drawing();
    const run = () => runShortCircuit({ oneLine: { sheets }, cables: [], tccSettings: null, method: 'ANSI' }).B2;
    const stale = run();
    assert.equal(stale.threePhaseKA, null, 'a 13.8 kV bus on a 480 V feeder is not evaluated');
    assert.match(stale.requiredInputs.join(' '), /B2 is set to 13\.8 kV, but what feeds it is at 0\.48 kV/);
    setup(sheets).render();
    assert.ok(Math.abs(run().threePhaseKA - 31.3) < 0.1, `${run().threePhaseKA}`);
  });

  it('joins wires that carry different voltage labels, and still refuses different cables', () => {
    const sheets = drawing();
    at(sheets, 'T').connections[0].voltage = '480';
    at(sheets, 'IN').connections[0].voltage = '13800';
    setup(sheets).render();
    assert.equal(at(sheets, 'B2').voltage, '480');
    const other = drawing();
    at(other, 'T').connections[0].cable = { tag: 'A' };
    at(other, 'IN').connections[0].cable = { tag: 'B' };
    setup(other).render();
    assert.equal(at(other, 'B2').baseKV, 13.8);
  });

  it('gives each port of a subsystem its own voltage', () => {
    const sheets = [
      { components: [
        placeUtility('U', 13.8, 500, ['SUB']),
        { id: 'SUB', type: 'subsystem', subtype: 'subsystem_block', ports: [{ x: 0, y: 0 }, { x: 0, y: 9 }], props: {}, connections: [wire('B2', { sourcePort: 1 })] },
        placeBus('B2', 13.8)
      ] },
      { components: [
        { id: 'P1', type: 'subsystem', subtype: 'subsystem_pin', props: { subsystem_id: 'SUB', pin: 1 }, connections: [wire('T')] },
        placeTransformer('T', { kva: 1500, z: 5.75, xr: 6, primaryKV: 13.8, secondaryKV: 0.48 }, 'P2'),
        { id: 'P2', type: 'subsystem', subtype: 'subsystem_pin', props: { subsystem_id: 'SUB', pin: 2 }, connections: [] }
      ] }
    ];
    setup(sheets).render();
    assert.equal(at(sheets, 'B2').baseKV, 0.48);
  });

  it('leaves a drawing with no links as before', () => {
    const sheets = [{ components: [placeUtility('U', 4.16, 100, ['B']), placeBus('B', 13.8, ['P']), place('panel', 'P')] }];
    setup(sheets).render();
    assert.equal(at(sheets, 'B').voltage, '4160');
  });
});
