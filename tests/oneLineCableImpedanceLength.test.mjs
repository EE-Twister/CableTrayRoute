// The One-Line cable length is in feet. Earlier versions multiplied the Ω/km
// values by the length in inches (the drawing scale's default label), and kept
// that value when the length changed.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCableResult, connectionFormState } from '../src/one-line/cableChooserModel.mjs';
import { buildCableSpecFromComponent } from '../src/one-line/scheduleDataModel.mjs';
import { cableImpedanceIssue } from '../src/one-line/validation.js';
import { buildOneLineProjectView, normalizeProjectEntities } from '../analysis/projectIntegration.mjs';
import { hasImpedance } from '../utils/cableImpedance.js';

// The form reads every value back from an input, as text.
const asText = values => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)]));
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} != ${expected}`);
const context = { source: { tag: 'A' }, target: { tag: 'B' }, diagramScale: { unitPerPx: 1, unit: 'in' }, getComponentTag: comp => comp.tag };
const form = { tag: 'C-1', conductor_size: '4/0 AWG', resistance_per_km: '0.164', reactance_per_km: '0.105', length: '300', phases: 'A,B,C', conductors: '3' };

// 300 ft = 0.09144 km: R = 0.164 x 0.09144 = 0.01499616, X = 0.105 x 0.09144 = 0.0096012
const Z300 = { r: 0.01499616, x: 0.0096012 };
// 450 ft = 0.13716 km: R = 0.02249424, X = 0.0144018
const Z450 = { r: 0.02249424, x: 0.0144018 };
// What earlier versions stored for "300": 300 in = 0.00762 km
const INCHES = { r: 0.164 * 0.00762, x: 0.105 * 0.00762 };

describe('One-Line cable impedance from Ω/km values', () => {
  it('reads the typed length as feet', () => {
    const { cable, impedance } = buildCableResult(form, {}, context);
    near(impedance.r, Z300.r, 'R');
    near(impedance.x, Z300.x, 'X');
    near(cable.impedance.r, Z300.r, 'stored R');
  });

  it('reads a drawn length only on a drawing to scale', () => {
    const existingConn = { length: 300 };
    assert.equal(buildCableResult({ ...form, length: '' }, {}, { ...context, existingConn }).impedance, undefined);
    const { impedance } = buildCableResult({ ...form, length: '' }, {}, { ...context, existingConn, diagramScale: { unitPerPx: 1, unit: 'ft' } });
    near(impedance.r, Z300.r, 'R');
  });

  it('recalculates when the dialog is reopened and the length changes', () => {
    const saved = buildCableResult(form, {}, context);
    const { values } = connectionFormState(saved, context.diagramScale);
    assert.equal(values.impedance_r, '', 'a calculated value is not offered as typed');
    const edited = buildCableResult({ ...asText(values), length: '450' }, {}, { ...context, existingConn: saved });
    near(edited.impedance.r, Z450.r, 'R at 450 ft');
    near(edited.impedance.x, Z450.x, 'X at 450 ft');
  });

  it('keeps a typed impedance when the length changes', () => {
    const saved = buildCableResult({ ...form, impedance_r: '0.02', impedance_x: '0.01' }, {}, context);
    const { values } = connectionFormState(saved, context.diagramScale);
    assert.equal(values.impedance_r, 0.02);
    const edited = buildCableResult({ ...asText(values), length: '450' }, {}, { ...context, existingConn: saved });
    assert.deepEqual(edited.impedance, { r: 0.02, x: 0.01 });
  });

  it('follows the drawn length of a cable symbol', () => {
    const comps = [
      { id: 'a', type: 'bus', connections: [{ target: 'c' }] },
      { id: 'c', type: 'cable', cable: { tag: 'C-1', resistance_per_km: 0.164, reactance_per_km: 0.105, length: '300.00', impedance: { ...Z300 } }, connections: [{ target: 'b', length: 450, impedance: { ...Z300 } }] },
      { id: 'b', type: 'bus', connections: [] }
    ];
    const spec = buildCableSpecFromComponent(comps[1], comps, {
      findSourceComponent: () => comps[0], diagramScale: { unitPerPx: 1, unit: 'ft' }, hasImpedance, getComponentTag: comp => comp?.id || '', parseCablePhases: () => []
    });
    assert.equal(spec.length, '450.00');
    near(spec.impedance.r, Z450.r, 'schedule R');
    near(comps[1].cable.impedance.x, Z450.x, 'drawn X');
    near(comps[1].connections[0].impedance.r, Z450.r, 'wire R');
  });
});

describe('Projects saved with the impedance calculated in inches', () => {
  const cable = impedance => ({ tag: 'C-1', resistance_per_km: 0.164, reactance_per_km: 0.105, length: 300, manual_length: true, impedance });
  const drawing = impedance => ({
    sheets: [{
      components: [
        { id: 'a', type: 'bus', connections: [{ target: 'b', cable: cable({ ...impedance }), impedance: { ...impedance } }] },
        { id: 'c', type: 'cable', cable: cable({ ...impedance }), connections: [{ target: 'b', impedance: { ...impedance }, cable: cable({ ...impedance }) }] }
      ],
      connections: [{ from: 'a', to: 'b', cable: cable({ ...impedance }), impedance: { ...impedance } }]
    }]
  });

  it('corrects the drawing, its wires and the Cable Schedule row when they are read', () => {
    const [sheet] = buildOneLineProjectView(drawing(INCHES), {}).sheets;
    const [bus, symbol] = sheet.components;
    [bus.connections[0], bus.connections[0].cable, symbol.cable, symbol.connections[0].cable, sheet.connections[0], sheet.connections[0].cable]
      .forEach((holder, index) => {
        near(holder.impedance.r, Z300.r, `R in place ${index}`);
        near(holder.impedance.x, Z300.x, `X in place ${index}`);
      });
    near(normalizeProjectEntities({ cables: [cable(INCHES)] }).cables[0].impedance.r, Z300.r, 'schedule R');
  });

  it('leaves a typed impedance alone, and says so when it does not fit the cable', () => {
    const typed = { r: 0.02, x: 0.01 };
    assert.deepEqual(buildOneLineProjectView(drawing(typed), {}).sheets, drawing(typed).sheets);
    assert.equal(cableImpedanceIssue(cable(typed)), '');
    // Calculated in inches for 300, then the length was changed to 600: cannot be told from a typed value.
    const later = { ...cable(INCHES), length: 600 };
    assert.deepEqual(normalizeProjectEntities({ cables: [later] }).cables[0].impedance, INCHES);
    assert.match(cableImpedanceIssue(later), /^Cable C-1 impedance R is 0\.00124968 Ω and its Ω\/km value over 600 ft gives 0\.03 Ω/);
  });
});
