import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';

// A 1000 MVA utility on one bus. Fields named kV hold kilovolts at any voltage, so a
// 138 kV bus must not be read as 138 V (before the fix anything above 100 was divided
// by 1000 and these buses showed 0 kA).
const singleBus = kv => [
  { id: 'U', type: 'utility_source', subtype: 'utility', kV: kv, baseKV: kv, prefault_voltage: kv, thevenin_mva: 1000, xr_ratio: 10, connections: [{ target: 'B' }] },
  { id: 'B', type: 'bus', subtype: 'Bus', kV: kv, baseKV: kv, prefault_voltage: kv, connections: [] }
];

const expectedANSI = kv => 1.05 * 1000 / (Math.sqrt(3) * kv);

describe('short circuit at transmission voltages', () => {
  for (const kv of [69, 100, 115, 138, 230, 345]) {
    it(`reads a ${kv} kV bus from its kV fields`, () => {
      const bus = runShortCircuit(singleBus(kv), { method: 'ANSI' }).B;
      assert.ok(Math.abs(bus.prefaultKV - kv) < 1e-9, `prefaultKV ${bus.prefaultKV}`);
      assert.ok(Math.abs(bus.threePhaseKA - expectedANSI(kv)) < 0.02, `I3 ${bus.threePhaseKA} vs ${expectedANSI(kv)}`);
    });
  }

  it('refers a 138 kV source through a transformer when only kV fields are set', () => {
    // 138 kV, 1000 MVA source -> 20 MVA 8% transformer -> 13.8 kV bus.
    const model = [
      { id: 'U', type: 'utility_source', subtype: 'utility', kV: 138, baseKV: 138, prefault_voltage: 138, thevenin_mva: 1000, xr_ratio: 15, connections: [{ target: 'HV' }] },
      { id: 'HV', type: 'bus', subtype: 'Bus', kV: 138, baseKV: 138, prefault_voltage: 138, connections: [{ target: 'T1', targetPort: 0 }] },
      {
        id: 'T1', type: 'transformer', subtype: 'two_winding', kva: 20000, percent_z: 8, kv_primary: 138, kv_secondary: 13.8, xr_ratio: 20,
        primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', connections: [{ target: 'LV', sourcePort: 1 }]
      },
      { id: 'LV', type: 'bus', subtype: 'Bus', kV: 13.8, baseKV: 13.8, prefault_voltage: 13.8, connections: [] }
    ];
    const res = runShortCircuit(model, { method: 'ANSI' });
    assert.ok(Math.abs(res.HV.threePhaseKA - expectedANSI(138)) < 0.05, `HV ${res.HV.threePhaseKA}`);
    // Hand calc on a 100 MVA base: source 0.1 pu, transformer 0.4 pu -> 0.5 pu.
    const lvExpected = 1.05 * (100 / 0.5) / (Math.sqrt(3) * 13.8);
    assert.ok(Math.abs(res.LV.threePhaseKA - lvExpected) / lvExpected < 0.02, `LV ${res.LV.threePhaseKA} vs ${lvExpected}`);
  });

  it('still reads volts fields in volts and small legacy values in kV', () => {
    const volts = runShortCircuit([
      { id: 'U', type: 'utility_source', volts: 138000, thevenin_mva: 1000, xr_ratio: 10, connections: [{ target: 'B' }] },
      { id: 'B', type: 'bus', subtype: 'Bus', voltage: 138000, connections: [] }
    ], { method: 'ANSI' }).B;
    assert.ok(Math.abs(volts.threePhaseKA - expectedANSI(138)) < 0.02, `volts ${volts.threePhaseKA}`);
    const legacy = runShortCircuit([
      { id: 'U', type: 'utility_source', voltage: 13.8, thevenin_mva: 1000, xr_ratio: 10, connections: [{ target: 'B' }] },
      { id: 'B', type: 'bus', subtype: 'Bus', voltage: 13.8, connections: [] }
    ], { method: 'ANSI' }).B;
    assert.ok(Math.abs(legacy.threePhaseKA - expectedANSI(13.8)) < 0.05, `legacy ${legacy.threePhaseKA}`);
  });
});
