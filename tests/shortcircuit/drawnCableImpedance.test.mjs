import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';
import { close, place, placeBus, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

// Source: 50 MVA at 480 V, X/R 10: 0.4585 + j4.585 mohm. Fault at the load bus: 1.05 x 480 / sqrt3 = 290.98 V
// over |Zs + Zc|. Cable ohms are NEC Table 9, copper in PVC: 500 kcmil 0.027 + j0.039, #2 0.19 + j0.045 per 1000 ft at 75 °C. The
// maximum current takes R at 20 °C: over 1 + 0.004 x 55 = 1.22, so 0.02213 and 0.15574.
const kA = (r, x) => 290.98 / Math.hypot(0.4585 + r, 4.585 + x);
const row = (extra = {}) => ({
  id: 'circuit-7', tag: 'C-101', from_tag: 'A', to_tag: 'B',
  conductor_size: '#2 AWG', conductor_material: 'Copper', conduit_material: 'PVC', length: '500', parallel_count: 1, ...extra
});
const plant = (props = {}, { cable, outbound = {}, extra = {} } = {}) => {
  const segment = place('cable', 'C', props, [{ target: 'B', sourcePort: 1, targetPort: 0, ...outbound }]);
  if (cable) segment.cable = cable;
  Object.assign(segment, extra);
  return [placeUtility('U', 0.48, 50, ['A']), placeBus('A', 0.48, ['C']), segment, placeBus('B', 0.48)];
};
const study = (comps, cables = [], options = {}) => runShortCircuit(comps, { method: 'ANSI', cables, ...options });
const at = (comps, cables, options) => study(comps, cables, options).B.threePhaseKA;

describe('a drawn cable uses its size, length and parallel sets', () => {
  it('1000 ft of 500 kcmil, one set and four', () => {
    close(at(plant({ length_ft: 1000 })), 5.93, 0.011, 'one set'); // 22.59 + j43.59 = 49.09 mohm
    close(at(plant({ length_ft: 1000, parallel_sets: 4 })), 18.73, 0.011, 'four sets'); // 5.99 + j14.34 = 15.54 mohm
  });

  it('1000 ft of #2 AWG', () => {
    close(at(plant({ length_ft: 1000, size_awg_kcmil: '#2 AWG' })), 1.78, 0.011, '#2'); // 156.2 + j49.6 = 163.9 mohm
  });

  it('gives the same answer from every solver', () => {
    for (const solver of ['radial', 'network']) close(at(plant({ length_ft: 1000, parallel_sets: 4 }), [], { solver }), 18.73, 0.011, solver);
  });

  it('uses ohms per 1000 ft typed on the symbol, per set', () => {
    const typed = { length_ft: 500, r_ohm_per_kft: 0.05, x_ohm_per_kft: 0.04 };
    close(at(plant(typed)), kA(25, 20), 0.011, 'typed ohms'); // 8.22 kA
    close(at(plant({ ...typed, parallel_sets: 2 })), kA(12.5, 10), 0.011, 'typed ohms, two sets'); // 14.91 kA
  });

  it('asks for a size it has no impedance for instead of keeping the 500 kcmil ohms', () => {
    const result = study(plant({ size_awg_kcmil: '95 mm2' })).B;
    assert.equal(result.threePhaseKA, null);
    assert.ok(result.requiredInputs.some(message => message.includes('NEC Table 9')));
  });

  it('keeps the ohms of a busway, which has no conductor size', () => {
    const comps = plant();
    comps[2] = place('busway', 'C', { length_ft: 200 }, [{ target: 'B', sourcePort: 1, targetPort: 0 }]);
    close(at(comps), kA(3, 2.4), 0.011, 'busway'); // 200 ft at 0.015 + j0.012 per 1000 ft
  });
});

describe('a linked Cable Record governs', () => {
  const linked = value => ({ extra: { cableRef: value, scheduleLinks: { cable: value } } });
  it('by tag or by the row id the picker stores', () => {
    // 500 ft of #2: 78.33 + j27.09 = 82.88 mohm
    for (const value of ['C-101', 'circuit-7']) close(at(plant({}, linked(value)), [row()]), 3.51, 0.011, value);
  });

  it('withholds every downstream current when the record is missing or lacks a length', () => {
    const load = place('static_load', 'L', {}, []);
    for (const cables of [[], [row({ length: '' })]]) {
      const comps = plant({}, linked('C-101'));
      comps[3].connections = [{ target: 'L' }];
      const result = study([...comps, load], cables);
      for (const id of ['C', 'B', 'L']) {
        assert.equal(result[id].threePhaseKA, null, id);
        assert.ok(result[id].requiredInputs.some(message => message.startsWith('C-101:')), id);
      }
      assert.ok(result.A.threePhaseKA > 50, 'the bus ahead of the cable is still evaluated');
    }
  });

  it('says so in a loop too, where the solver would otherwise carry zero ohms', () => {
    const comps = plant({}, linked('C-101'));
    const second = place('cable', 'C2', { length_ft: 100 }, [{ target: 'B', sourcePort: 1, targetPort: 0 }]);
    comps[1].connections.push({ target: 'C2', sourcePort: 0, targetPort: 0 });
    const result = study([comps[0], comps[1], second, comps[2], comps[3]], [row({ length: '' })]);
    assert.equal(result.B.threePhaseKA, null);
    assert.ok(result.B.requiredInputs.some(message => message.startsWith('C-101:')));
  });
});

describe('a cable set in the cable chooser is counted once', () => {
  const cable = { tag: 'C-101', conductor_size: '#2 AWG', conductor_material: 'Copper', length: 500, manual_length: true };

  it('with its data on the symbol, on the outgoing connection and in the schedule', () => {
    for (const cables of [[], [row({ from_tag: 'C', to_tag: 'B' })]]) {
      close(at(plant({}, { cable, outbound: { cable: { ...cable } } }), cables), 3.51, 0.011, `${cables.length} rows`);
    }
  });

  it('with an entered total impedance copied to the connection', () => {
    const impedance = { r: 0.1, x: 0.02 };
    const withOhms = { ...cable, impedance };
    close(at(plant({}, { cable: withOhms, outbound: { cable: { ...withOhms }, impedance: { ...impedance } } })), kA(100, 20), 0.011, 'entered ohms');
  });

  it('recalculates a stored per-km total that no longer matches the length', () => {
    // 0.164 + j0.105 ohm/km x 300 ft (0.09144 km) = 15.00 + j9.60 mohm; the project holds it for 300 in.
    const stale = { ...cable, length: 300, resistance_per_km: 0.164, reactance_per_km: 0.105, impedance: { r: 0.0012497, x: 0.0008001 } };
    close(at(plant({}, { cable: stale, outbound: { impedance: { ...stale.impedance } } })), kA(15, 9.6), 0.011, 'per km'); // 13.87 kA
  });

  it('follows a size changed later in the Cable Schedule', () => {
    const schedule = [row({ conductor_size: '4/0 AWG', length: '450' })];
    // 4/0: 0.062 + j0.041 per 1000 ft x 450 ft
    close(at(plant({}, { cable }), schedule), kA(27.9 / 1.22, 18.45), 0.011, '4/0 AWG');
  });

  it('is not overridden by the row the One-Line writes for an unlinked symbol', () => {
    // On save the One-Line adds a row under the symbol label with the drawn line length and no size.
    const comps = plant({ length_ft: 1000, parallel_sets: 4 }, { cable: { length: '160.00' }, outbound: { length: 160 } });
    close(at(comps, [{ tag: 'C', from_tag: 'A', to_tag: 'B', length: '160.00' }]), 18.73, 0.011, 'symbol data');
  });
});

it('a Cable Schedule row on a plain connection divides ohms per km by its parallel sets', () => {
  const comps = plant();
  comps.splice(2, 1);
  comps[1].connections = [{ target: 'B' }];
  // 0.4 + j0.2 ohm/km x 304.8 m / 4 = 30.48 + j15.24 mohm
  const cables = [{ tag: 'F1', from_tag: 'A', to_tag: 'B', length_ft: 1000, r_ohm_per_km: 0.4, x_ohm_per_km: 0.2, parallel_count: 4 }];
  close(at(comps, cables), kA(30.48, 15.24), 0.011, 'four sets');
});
