/** The utility's Sequence Impedances and Source Impedance boxes on the One-Line, which no study used to read. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};
const { runShortCircuit } = await import('../../analysis/shortCircuit.mjs');
const { parseSequenceImpedances, parseTypedImpedance } = await import('../../utils/sourceImpedanceText.mjs');
const { attachSourceImpedanceEntry } = await import('../../src/one-line/sourceImpedanceEntry.mjs');
const { buildShortCircuitExportTable, shortCircuitInputQuality } = await import('../../studies/shortCircuitExportTable.mjs');

const bus = (id, voltage, connections = []) => ({ id, type: 'bus', subtype: 'Bus', voltage, connections });
const plant = (props = {}) => [
  { id: 'U', label: 'UTIL', type: 'utility_source', subtype: 'utility', connections: [{ target: 'MV' }],
    props: { volts: 13800, baseKV: 13.8, thevenin_mva: 500, xr_ratio: 10, grounding: 'solid', source_impedance: '', sequence_impedances: '', ...props } },
  bus('MV', 13800, [{ target: 'T', targetPort: 0 }]),
  { id: 'T', type: 'transformer', subtype: 'two_winding', kva: 1500, percent_z: 5.75, xr_ratio: 6, volts_primary: 13800, volts_secondary: 480,
    primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', connections: [{ target: 'LV', sourcePort: 1 }] },
  bus('LV', 480)
];
const run = (props, options = {}) => runShortCircuit(plant(props), { method: 'IEC', tccSettings: null, ...options });

describe('Zero-sequence impedance of the utility', () => {
  // I"k1 = 3 c U / (sqrt(3) |2 Z1 + Z0|). With Z0 = 3 Z1 that is 3/5 of the three-phase 500 / (sqrt(3) x 13.8) = 20.92 kA.
  // The IEC TR 60909-4 grids are given the same way, X0/X 3 and 3.3:
  // https://raw.githubusercontent.com/e2nIEE/pandapower/master/pandapower/test/shortcircuit/test_iec60909_4.py
  it('uses Z0 as a multiple of Z1, whatever unit both are typed in', () => {
    for (const text of ['Z1=0.1+j1, Z2=0.1+j1, Z0=0.3+j3', 'z0: 0.3 + 3j; z1: 0.1 + 1j', '0.0379+j0.379 ohm, 0.0379+j0.379 ohm, 0.1137+j1.137 ohm', 'Z1=0.2 pu, Z0=0.6 pu']) {
      const result = run({ sequence_impedances: text });
      assert.equal(result.MV.threePhaseKA, 20.92, text);
      assert.ok(Math.abs(result.MV.lineToGroundKA - 12.55) < 0.011, `${text}: ${result.MV.lineToGroundKA}`); // was 20.92
      assert.equal(result.MV.lineToGroundNote, undefined);
    }
    // Its own R/X: Z1 = 0.0995 + j0.995, Z0 = 0.2985 + j2.985 with R0/X0 0.1, against R0 = X0: |2 Z1 + Z0| by hand.
    const z1 = 0.38088;
    const unit = { r: z1 / Math.hypot(1, 10), x: (10 * z1) / Math.hypot(1, 10) };
    const expected = (3 * 1.1 * 13.8) / Math.sqrt(3) / Math.hypot(2.2 * unit.r + 2.2 * unit.x, 2.2 * unit.x + 2.2 * unit.x);
    const resistive = run({ sequence_impedances: `Z1=${unit.r}+j${unit.x}, Z0=${2 * unit.x}+j${2 * unit.x}` });
    assert.ok(Math.abs(resistive.MV.lineToGroundKA - expected) < 0.011, `${resistive.MV.lineToGroundKA} vs ${expected}`);
  });

  it('works on a drawing with no transformer, and with a resistive neutral once Z0 is known', () => {
    const comps = plant({ sequence_impedances: 'Z1=1, Z0=3', grounding: 'resistive' }).slice(0, 2);
    comps[1].connections = [];
    assert.ok(Math.abs(runShortCircuit(comps, { method: 'IEC', tccSettings: null }).MV.lineToGroundKA - 12.55) < 0.011);
  });

  it('says on the line-to-ground result that Z0 = Z1 was assumed, only where the source feeds that fault', () => {
    for (const text of ['', 'Z1=, Z2=, Z0=']) {
      const result = run({ sequence_impedances: text });
      assert.equal(result.MV.lineToGroundKA, 20.92);
      assert.match(result.MV.lineToGroundNote, /^No zero-sequence impedance is given for UTIL, so it is taken equal to positive-sequence\. The real line-to-ground current can be lower or higher\. Ask the utility/);
      assert.equal(result.MV.warnings, undefined, 'not a warning, which would replace the duty verdict');
      assert.equal(result.LV.lineToGroundNote, undefined, 'behind a delta-wye unit the source plays no part');
      const sides = Object.fromEntries(result.T.windings.map(winding => [winding.side, winding.lineToGroundNote]));
      assert.ok(sides.primary && !sides.secondary);
    }
    assert.match(run({ sequence_impedances: '0.3' }).MV.lineToGroundNote, /UTIL \(its Sequence Impedances box could not be read\)/);
    assert.match(run({ grounding: 'resistive' }).MV.lineToGroundNote, /has no ohm value/);
    const alone = plant().slice(0, 2);
    assert.match(runShortCircuit(alone, { method: 'ANSI', tccSettings: null }).MV.lineToGroundNote, /given for UTIL/);
    const [row] = buildShortCircuitExportTable([['MV', run().MV]]).rows;
    assert.match(row.warnings, /given for UTIL/);
    assert.equal(shortCircuitInputQuality(run().MV), 'Complete');
  });

  it('reads one impedance or one pair, and refuses anything unclear', () => {
    assert.deepEqual(parseTypedImpedance('0.04 + j0.38 ohm'), { r: 0.04, x: 0.38, unit: 'ohm', angle: true });
    for (const text of ['', '0', '-1+j2', '0,1+j1', '5 MVA', 'x', '0.1+j', null]) assert.equal(parseTypedImpedance(text), null, `${text}`);
    assert.equal(parseSequenceImpedances(undefined), null);
    for (const text of ['Z1=0.1+j1', 'Z0=0.3+j3', 'Z1=1 ohm, Z0=3 pu', 'Z1=0.1+j1, Z0=3', '1, 3', 'Z1=0, Z0=3']) assert.equal(parseSequenceImpedances(text), 'unreadable', text);
  });
});

describe('Source Impedance box', () => {
  const fakeInput = value => {
    const listeners = [];
    return { value, addEventListener: (type, fn) => { if (type === 'change') listeners.push(fn); }, type(next) { this.value = next; listeners.forEach(fn => fn()); } };
  };

  it('fills in the short-circuit capacity and X/R when ohms are typed', () => {
    const inputs = new Map(Object.entries({ source_impedance: fakeInput(''), short_circuit_capacity: fakeInput('500'), xr_ratio: fakeInput('10') }));
    let updates = 0;
    attachSourceImpedanceEntry(inputs, { getKV: () => 13.8, formatNumber: (value, digits) => String(Number(value.toFixed(digits))), onChange: () => { updates += 1; } });
    inputs.get('source_impedance').type('0.0758 + j0.7580'); // |Z| 0.7618 ohm: 13.8^2 / 0.7618 = 250 MVA
    assert.ok(Math.abs(Number(inputs.get('short_circuit_capacity').value) - 250) < 0.05);
    assert.equal(inputs.get('xr_ratio').value, '10');
    for (const text of ['0.1 + j1 pu', '0.5', 'unknown']) inputs.get('source_impedance').type(text);
    assert.equal(updates, 1, 'a value with no clear meaning changes nothing');
  });

  it('is named on the result when a project saved one that differs from what the study used', () => {
    const saved = run({ source_impedance: '0.01 + j0.08' }).MV; // 500 MVA at 13.8 kV is 0.038 + j0.379 ohm
    assert.equal(saved.threePhaseKA, 20.92);
    assert.match(saved.warnings.join(' '), /UTIL: the Source Impedance box holds 0\.01 \+ j0\.08, which the study does not use\. .* 0\.0379 \+ j0\.379 ohm/);
    assert.equal(run({ source_impedance: '0.038 + j0.379' }).MV.warnings, undefined);
    assert.equal(run({ source_impedance: '' }).MV.warnings, undefined);
  });
});
