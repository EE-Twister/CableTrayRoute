/**
 * Cable resistance on an IEC 60909 run: 20 C for the maximum current, the end of the fault for the minimum
 * (https://mycableengineering.com/iec-60909-fault-calculations/), by (1 + 0.004 (T - 20)) / (1 + 0.004 (75 - 20))
 * (https://www.phasetophase.nl/help/vision/9.8.1/en/iec_60909__algemeen.htm). NEC Table 9 is at 75 C.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { runShortCircuit } = await import('../../analysis/shortCircuit.mjs');
const { DEFAULT_END_TEMPERATURE_C } = await import('../../analysis/iec60909.mjs');
const { explainFaultCurrent } = await import('../../analysis/faultCalculationExplanation.mjs');
const { QUICK_EXAMPLE, quickAssumptions } = await import('../../analysis/quickNetwork.mjs');

const close = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
const comps = (connection = {}) => [
  { id: 'Q', type: 'utility_source', label: 'SWBD', voltage: 480, thevenin_mva: 30, xr_ratio: 6, connections: [{ target: 'B', ...connection }] },
  { id: 'B', type: 'bus', subtype: 'Bus', label: 'MCC', voltage: 480, connections: [] }
];
const row = (extra = {}) => ({ tag: 'C1', from: 'SWBD', to: 'MCC', conductor_size: '#4 AWG', conductor_material: 'Copper', raceway_material: 'PVC', length_ft: 200, ...extra });
const run = (options, cable = row(), drawn = comps()) => runShortCircuit({ buses: drawn, cables: cable ? [cable] : [] }, { freqHz: 60, tccSettings: null, ...options }).B;

// Hand calculation: Zq = c x 0.48^2 / 30 at X/R 6, cable 0.31 + j0.048 ohm per 1000 ft at 75 C, 200 ft.
const hand = (c, temperatureC, cGrid = c) => {
  const rq = (cGrid * 0.48 ** 2 / 30) / Math.sqrt(37);
  const r = rq + 0.062 * (1 + 0.004 * (temperatureC - 20)) / 1.22;
  return (c * 0.48 / Math.sqrt(3)) / Math.hypot(r, 6 * rq + 0.0096);
};

describe('IEC 60909 cable resistance temperature', () => {
  it('takes 20 C for the maximum current', () => {
    const bus = run({ method: 'IEC', cMode: 'max' });
    close(bus.threePhaseKA, hand(1.1, 20), 0.006, 'I"k3'); // 5.52 kA, was 4.62 at 75 C
    assert.equal(bus.provenance.cableTemperatureC, 20);
    assert.equal(bus.impedanceProvenance.segments.find(segment => segment.tag === 'C1').conductorTemperatureC, 20);
    assert.match(explainFaultCurrent(bus).join('\n'), /C1 \(cable, nec-table-9 at 20 °C\)/);
  });

  it('takes the end temperature entered for the minimum current, else the stated default', () => {
    const entered = run({ method: 'IEC', cMode: 'min', endTemperatureC: 150 });
    close(entered.threePhaseKA, hand(0.9, 150), 0.006, 'at 150 C'); // 3.11 kA, was 3.82 at 75 C
    assert.match(entered.provenance.cableResistance, /to 150 °C, the end temperature entered/);
    for (const endTemperatureC of [undefined, null, '', 0, -5, 5000, 'hot']) {
      const blank = run({ method: 'IEC', cMode: 'min', endTemperatureC });
      close(blank.threePhaseKA, hand(0.9, 250), 0.006, `default for ${endTemperatureC}`);
      assert.equal(blank.provenance.cableTemperatureC, DEFAULT_END_TEMPERATURE_C);
      assert.match(blank.provenance.cableResistance, /250 °C.*no end temperature was entered/);
    }
  });

  it('does not use the end temperature for the maximum current', () => {
    assert.equal(run({ method: 'IEC', cMode: 'max', endTemperatureC: 150 }).threePhaseKA, run({ method: 'IEC' }).threePhaseKA);
  });

  it('leaves entered ohms as entered', () => {
    const at = (cable, drawn) => ['max', 'min'].map(cMode => run({ method: 'IEC', cMode }, cable, drawn).impedanceProvenance.segments.at(-1).rOhm);
    for (const cable of [row({ impedance: { r: 0.062, x: 0.0096 } }), row({ r_ohm_per_kft: 0.31, x_ohm_per_kft: 0.048 })]) {
      at(cable).forEach(r => close(r, 0.062, 1e-9, 'R'));
    }
    at(null, comps({ impedance: { r: 0.062, x: 0.0096 } })).forEach(r => close(r, 0.062, 1e-9, 'typed on the wire'));
  });

  it('covers a cable drawn on the One-Line, and its zero sequence', () => {
    const drawn = [
      { id: 'Q', type: 'utility_source', voltage: 480, thevenin_mva: 30, xr_ratio: 6, connections: [{ target: 'C' }] },
      { id: 'C', type: 'cable', conductor_size: '#4 AWG', conductor_material: 'Copper', length_ft: 200, connections: [{ target: 'B' }] },
      { id: 'B', type: 'bus', subtype: 'Bus', voltage: 480, connections: [] }
    ];
    const bus = run({ method: 'IEC', cMode: 'max' }, null, drawn);
    close(bus.threePhaseKA, hand(1.1, 20), 0.006, 'drawn cable');
    close(bus.lineToGroundKA, hand(1.1, 20), 0.006, 'Z0 = Z1');
  });

  it('takes 20 C for the maximum of an ANSI run too, and leaves its minimum at 75 C', () => {
    const rq = (0.48 ** 2 / 30) / Math.sqrt(37);
    close(run({ method: 'ANSI', cMode: 'min', endTemperatureC: 150 }).threePhaseKA, (1.05 * 0.48 / Math.sqrt(3)) / Math.hypot(rq + 0.062, 6 * rq + 0.0096), 0.006, 'ANSI');
    close(run({ method: 'ANSI' }).threePhaseKA, (1.05 * 0.48 / Math.sqrt(3)) / Math.hypot(rq + 0.062 / 1.22, 6 * rq + 0.0096), 0.006, 'ANSI maximum');
    assert.equal(run({ method: 'ANSI' }).impedanceProvenance.segments.at(-1).conductorTemperatureC, 20);
    assert.equal(run({ method: 'ANSI' }).provenance.cableTemperatureC, 20);
    assert.equal(run({ method: 'ANSI', cMode: 'min' }).impedanceProvenance.segments.at(-1).conductorTemperatureC, undefined);
    // Arc flash takes the current of a running plant, so its cables stay at 75 C.
    assert.equal(run({ atPrefaultVoltage: true }).impedanceProvenance.segments.at(-1).conductorTemperatureC, undefined);
  });

  it('takes the voltage before the fault that is entered, on an ANSI run only', () => {
    const at = prefaultFactor => run({ method: 'ANSI', prefaultFactor });
    close(at(1).threePhaseKA * 1.05, at(null).threePhaseKA, 0.011, 'entered 1');
    assert.equal(at(1).provenance.prefaultFactor, 1);
    for (const blank of [undefined, null, '', 0, 5, 'high']) assert.equal(at(blank).provenance.prefaultFactor, 1.05, `${blank}`);
    assert.equal(run({ method: 'IEC', prefaultFactor: 1 }).threePhaseKA, run({ method: 'IEC' }).threePhaseKA);
    assert.equal(run({ atPrefaultVoltage: true, prefaultFactor: 1.1 }).provenance.prefaultFactor, 1, 'arc flash');
  });

  it('says the temperature on the quick network too', () => {
    const words = options => quickAssumptions(QUICK_EXAMPLE, options).join(' ');
    assert.match(words({ method: 'IEC', cMode: 'max' }), /to 20 °C, for the maximum current/);
    assert.match(words({ method: 'IEC', cMode: 'min', endTemperatureC: 160 }), /to 160 °C, the end temperature entered/);
    assert.match(words({ method: 'IEC' }), /at the supply reads as entered/);
    assert.match(words({ method: 'ANSI' }), /to 20 °C, for the maximum current/);
    assert.match(words({ arc: true }), /Table 9, at 75 °C/);
  });
});
