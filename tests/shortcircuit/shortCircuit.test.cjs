const assert = require('assert');

function describe(name, fn) {
  console.log(name); fn();
}
function it(name, fn) {
  try { fn(); console.log('  \u2713', name); }
  catch (err) { console.log('  \u2717', name); console.error(err); process.exitCode = 1; }
}

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};

(async () => {
  const { setOneLine, setItem } = await import('../../dataStore.mjs');
  const { runShortCircuit } = await import('../../analysis/shortCircuit.mjs');

  describe('short circuit engine', () => {
    it('handles multiple voltages with X/R and source contributions', () => {
      setOneLine({ activeSheet: 0, sheets: [{ name: 'S1', components: [
        { id: 'bus13kV', kV: 13.8, z1: { r: 0, x: 1 }, z2: { r: 0, x: 1 }, z0: { r: 0, x: 1 },
          sources: [{ z1: { r: 0, x: 0.5 }, z2: { r: 0, x: 0.5 }, z0: { r: 0, x: 1 } }] },
        { id: 'bus480V', kV: 0.48, z1: { r: 0, x: 0.05 }, z2: { r: 0, x: 0.05 }, z0: { r: 0, x: 0.05 },
          sources: [{ z1: { r: 0, x: 0.02 }, z2: { r: 0, x: 0.02 }, z0: { r: 0, x: 0.02 } }], xr_ratio: 6 }
      ] }] });
      const res = runShortCircuit();
      const a = res.bus13kV;
      assert(Math.abs(a.threePhaseKA - 26.29) < 0.1);
      assert(Math.abs(a.lineToGroundKA - 22.54) < 0.1);
      assert(Math.abs(a.lineToLineKA - 22.77) < 0.1);
      assert(Math.abs(a.doubleLineGroundKA - 24.81) < 0.1);
      assert(Math.abs(a.doubleLineGroundPhaseBKA - 24.81) < 0.1);
      assert(Math.abs(a.doubleLineGroundPhaseCKA - 24.81) < 0.1);
      assert(Math.abs(a.doubleLineGroundEarthKA - 19.72) < 0.1);
      const b = res.bus480V;
      assert(Math.abs(b.threePhaseKA - 20.37) < 0.1);
      assert(Math.abs(b.lineToGroundKA - 20.37) < 0.1);
      assert(Math.abs(b.lineToLineKA - 17.64) < 0.1);
      assert(Math.abs(b.doubleLineGroundKA - 20.37) < 0.1);
      assert(Math.abs(b.doubleLineGroundPhaseBKA - 20.37) < 0.1);
      assert(Math.abs(b.doubleLineGroundPhaseCKA - 20.37) < 0.1);
      assert(Math.abs(b.doubleLineGroundEarthKA - 20.37) < 0.1);
      assert(Math.abs(b.asymKA - 45.86) < 0.1);
    });

    it('preserves bus short-circuit results when a malformed model repeats a bus id on a later non-bus component', () => {
      const res = runShortCircuit([
        {
          id: 'BUS-1',
          type: 'bus',
          subtype: 'Bus',
          kV: 0.48,
          z1: { r: 0, x: 0.01 },
          z2: { r: 0, x: 0.01 },
          z0: { r: 0, x: 0.01 }
        },
        {
          id: 'BUS-1',
          type: 'panel',
          kV: 0.48,
          z1: { r: 1000000, x: 1000000 },
          z2: { r: 1000000, x: 1000000 },
          z0: { r: 1000000, x: 1000000 }
        }
      ]);

      const bus = res['BUS-1'];
      assert(bus, 'duplicate id should still produce the bus result');
      assert.strictEqual(Object.keys(res).length, 1, 'duplicate id should not create additional results');
      assert(bus.threePhaseKA > 25, 'later duplicate non-bus component should not overwrite bus fault current');
      assert(!bus.warnings, 'bus result should not inherit duplicate non-bus warnings');
    });

    it('propagates transformer impedance from secondary data fields', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'Impedance',
          components: [
            {
              id: 'source',
              type: 'utility_source',
              voltage: 13800,
              thevenin_mva: 500,
              connections: [{ target: 'xf1', sourcePort: 0, targetPort: 0 }]
            },
            {
              id: 'xf1',
              type: 'transformer',
              subtype: 'two_winding',
              percent_secondary: 5.75,
              kva_secondary: 1500,
              volts_primary: 13800,
              volts_secondary: 480,
              connections: [{ target: 'bus480', sourcePort: 1, targetPort: 0 }]
            },
            { id: 'bus480', type: 'bus', subtype: 'Bus' }
          ]
        }]
      });
      const res = runShortCircuit();
      const bus = res.bus480;
      assert(bus, 'bus results should exist');
      assert(bus.threePhaseKA > 0.1, 'three-phase fault current should be non-zero');
      assert(bus.lineToGroundKA > 0.1, 'line-to-ground fault current should be non-zero');
      assert(!bus.warnings, 'bus should not have impedance warnings');
    });

    it('reports protective device let-through without lowering the available fault current', () => {
      const buildModel = withTcc => {
        const fuse = {
          id: 'fuse1',
          type: 'fuse',
          connections: [{ target: 'bus480', sourcePort: 1, targetPort: 0 }]
        };
        if (withTcc) fuse.tccId = 'mersen_trs200r';
        return {
          activeSheet: 0,
          sheets: [{
            name: 'Fuse Study',
            components: [
              {
                id: 'utility',
                type: 'utility_source',
                voltage: 480,
                thevenin_mva: 500,
                connections: [{ target: 'fuse1', sourcePort: 0, targetPort: 0 }]
              },
              fuse,
              {
                id: 'bus480',
                type: 'bus',
                subtype: 'Bus',
                kV: 0.48,
                z1: { r: 0.0004, x: 0.0004 },
                z2: { r: 0.0004, x: 0.0004 },
                z0: { r: 0.0004, x: 0.0004 }
              }
            ]
          }]
        };
      };

      setItem('tccSettings', { devices: [], settings: {}, componentOverrides: {} });

      setOneLine(buildModel(false));
      const baseline = runShortCircuit();
      const base = baseline.bus480;
      assert(base, 'baseline bus should exist');
      assert(base.threePhaseKA > 5, 'baseline short-circuit current should exceed 5 kA');

      setOneLine(buildModel(true));
      const limited = runShortCircuit();
      const bus = limited.bus480;
      assert(bus, 'limited bus should exist');
      assert(bus.protectionLimit, 'protection limit metadata should be present');
      assert.strictEqual(bus.protectionLimit.deviceId, 'mersen_trs200r');
      assert.strictEqual(bus.protectionLimit.basis, 'i2t');
      assert(Math.abs(bus.threePhaseKA - base.threePhaseKA) < 0.05, 'available fault current must not be capped by the let-through');
      assert(Math.abs(bus.lineToGroundKA - base.lineToGroundKA) < 0.05, 'available line-to-ground current must not be capped');
      assert(bus.letThroughKA < base.threePhaseKA, 'let-through should be lower than the available current');
      assert(Math.abs(bus.letThroughKA - bus.protectionLimit.limitKA) < 0.05, 'let-through field should match the device limit');
    });


    it('does not cap available fault current to interrupt rating-only devices', () => {
      const buildModel = withTcc => {
        const breaker = {
          id: 'breaker1',
          type: 'breaker',
          connections: [{ target: 'bus480', sourcePort: 1, targetPort: 0 }]
        };
        if (withTcc) breaker.tccId = 'eaton_seriesC_100';
        return {
          activeSheet: 0,
          sheets: [{
            name: 'Breaker Duty',
            components: [
              {
                id: 'utility',
                type: 'utility_source',
                voltage: 480,
                thevenin_mva: 1200,
                connections: [{ target: 'breaker1', sourcePort: 0, targetPort: 0 }]
              },
              breaker,
              { id: 'bus480', type: 'bus', subtype: 'Bus' }
            ]
          }]
        };
      };

      setItem('tccSettings', { devices: [], settings: {}, componentOverrides: {} });

      setOneLine(buildModel(false));
      const baseline = runShortCircuit();
      const base = baseline.bus480;
      assert(base, 'baseline bus should exist');
      assert(base.threePhaseKA > 25, 'baseline fault should exceed interrupt rating threshold');

      setOneLine(buildModel(true));
      const withProtection = runShortCircuit();
      const bus = withProtection.bus480;
      assert(bus, 'protected bus should exist');
      assert(Math.abs(bus.threePhaseKA - base.threePhaseKA) < 0.05, 'interrupt rating must not cap available fault current');
      assert(!bus.protectionLimit, 'no protection limit metadata should be applied without let-through data');
    });

    it('derives generator source impedance from rated and subtransient fields', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'Generator Xdpp',
          components: [
            {
              id: 'gen1',
              type: 'generator',
              subtype: 'synchronous',
              rated_kv: 13.8,
              rated_mva: 2.5,
              xdpp_pu: 0.2,
              connections: [{ target: 'bus1', sourcePort: 0, targetPort: 0 }]
            },
            { id: 'bus1', type: 'bus', subtype: 'Bus' }
          ]
        }]
      });
      const res = runShortCircuit();
      const bus = res.bus1;
      assert(bus, 'bus results should exist');
      assert(Math.abs(bus.prefaultKV - 13.8) < 0.01, 'rated_kv should set prefault voltage');
      assert.strictEqual(bus.method, 'IEC', 'medium-voltage generator should use IEC method');
      assert(bus.threePhaseKA > 0.1, 'generator-based fault current should be non-zero');
      assert(bus.threePhaseKA < 1, 'xdpp should limit source current contribution');
    });


    it('normalizes IBR voltage fields expressed in volts before fault contribution math', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'IBR volts normalization',
          components: [
            {
              id: 'ibr1',
              type: 'pv_inverter',
              rated_kva: 1000,
              voltage: '480V',
              connections: [{ target: 'bus1', sourcePort: 0, targetPort: 0 }]
            },
            { id: 'bus1', type: 'bus', subtype: 'Bus' }
          ]
        }]
      });

      const res = runShortCircuit();
      const bus = res.bus1;
      assert(bus && bus.ibr, 'IBR metadata should be attached');
      assert(Math.abs(bus.ibr.vLL_kV - 0.48) < 1e-9, 'IBR voltage should be normalized to kV');
      assert(Math.abs(bus.ibr.Ifault_A - 1323.0943668928928) < 1e-6, 'Fault contribution should match 480 V base');
    });

    it('preserves explicit kV voltage units in IBR metadata', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'IBR kV voltage',
          components: [
            {
              id: 'ibr1',
              type: 'pv_inverter',
              rated_kva: 1100,
              voltage: '230kV',
              connections: [{ target: 'bus1', sourcePort: 0, targetPort: 0 }]
            },
            { id: 'bus1', type: 'bus', subtype: 'Bus' }
          ]
        }]
      });

      const res = runShortCircuit();
      const bus = res.bus1;
      assert(bus && bus.ibr, 'IBR metadata should be attached');
      assert(Math.abs(bus.ibr.vLL_kV - 230) < 1e-9, 'Explicit kV values should not be divided by 1000');
      assert(Math.abs(bus.ibr.Ifault_A - 3.0373644596497704) < 1e-9, 'Fault contribution should use 230 kV base');
    });


    it('prefers the numeric token attached to kV in mixed-unit IBR voltage labels', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'IBR mixed units',
          components: [
            {
              id: 'ibr1',
              type: 'pv_inverter',
              rated_kva: 1000,
              voltage: '480 V (0.48 kV)',
              connections: [{ target: 'bus1', sourcePort: 0, targetPort: 0 }]
            },
            { id: 'bus1', type: 'bus', subtype: 'Bus' }
          ]
        }]
      });

      const res = runShortCircuit();
      const bus = res.bus1;
      assert(bus && bus.ibr, 'IBR metadata should be attached');
      assert(Math.abs(bus.ibr.vLL_kV - 0.48) < 1e-9, 'Mixed-unit label should resolve to the kV token');
      assert(Math.abs(bus.ibr.Ifault_A - 1323.0943668928928) < 1e-6, 'Fault contribution should match 0.48 kV base');
    });

    it('falls back to rated_kv when IBR voltage parses to nonpositive values', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'IBR voltage fallback',
          components: [
            {
              id: 'ibr1',
              type: 'pv_inverter',
              rated_kva: 1000,
              rated_kv: 13.8,
              voltage: '0',
              connections: [{ target: 'bus1', sourcePort: 0, targetPort: 0 }]
            },
            { id: 'bus1', type: 'bus', subtype: 'Bus' }
          ]
        }]
      });

      const res = runShortCircuit();
      const bus = res.bus1;
      assert(bus && bus.ibr, 'IBR metadata should be attached via rated_kv fallback');
      assert(Math.abs(bus.ibr.vLL_kV - 13.8) < 1e-9, 'rated_kv should be used when voltage is nonpositive');
    });

    it('includes normalized UPS metadata in short-circuit results', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'UPS',
          components: [
            {
              id: 'ups1',
              type: 'ups',
              subtype: 'ups',
              props: {
                tag: 'UPS-1',
                topology: 'double_conversion',
                operating_mode: 'battery',
                rated_kva: 500,
                input_voltage_kv: 0.48,
                output_voltage_kv: 0.48,
                efficiency_pct: 96,
                battery_runtime_min: 15,
                battery_dc_v: 480,
                static_bypass_supported: true,
                mode_normal_enabled: true,
                mode_battery_enabled: true,
                mode_bypass_enabled: true,
                runtime_normal_min: 0,
                runtime_battery_min: 15,
                runtime_bypass_min: 60
              },
              connections: [{ target: 'bus1', sourcePort: 0, targetPort: 0 }]
            },
            { id: 'bus1', type: 'bus', subtype: 'Bus' }
          ]
        }]
      });
      const res = runShortCircuit();
      const bus = res.bus1;
      assert(bus, 'bus results should exist');
      assert(bus.ups, 'UPS metadata should be attached');
      assert.strictEqual(bus.ups.tag, 'UPS-1');
      assert.strictEqual(bus.ups.operating_mode, 'battery');
      assert.strictEqual(bus.ups.rated_kva, 500);
      assert.strictEqual(bus.ups.runtime_battery_min, 15);
    });
    it('falls back to derived method when component method is non-string', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'Method type hardening',
          components: [
            {
              id: 'busBadMethod',
              type: 'bus',
              subtype: 'Bus',
              kV: 4.16,
              method: { bad: true },
              z1: { r: 0, x: 0.15 },
              z2: { r: 0, x: 0.15 },
              z0: { r: 0, x: 0.15 }
            }
          ]
        }]
      });
      const res = runShortCircuit();
      assert(res.busBadMethod, 'bus result should be produced');
      assert.strictEqual(res.busBadMethod.method, 'IEC');
      assert(res.busBadMethod.threePhaseKA > 0, 'analysis should complete');
    });

  });
})();
