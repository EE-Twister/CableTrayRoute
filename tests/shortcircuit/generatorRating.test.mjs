import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';
import { close, place, placeBus, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

// I"k = 1.05 x S / (sqrt3 x 13.8 kV x X"d), ANSI factor 1.05
const handKA = (mva, xdpp) => (1.05 * mva) / (Math.sqrt(3) * 13.8 * xdpp);
const study = (props, options = {}, subtype = 'synchronous') => runShortCircuit(
  [place(subtype, 'G', props, ['B']), placeBus('B', 13.8)], { method: 'ANSI', ...options });

describe('generator fault current follows the rating and X"d that were entered', () => {
  it('10 MVA at 0.20 pu gives 2.20 kA, whichever rating field was edited', () => {
    // 1.05 x 10 / (1.7321 x 13.8 x 0.20) = 2.196 kA; the library leaves thevenin_mva at 2.5
    for (const edited of [{ rated_mva: 10 }, { kva: 10000 }, { mva: 10 }, { rated_mva: 10, kva: 10000 }, { rated_mva: '10' }]) {
      const bus = study(edited).B;
      close(bus.threePhaseKA, 2.20, 0.006, JSON.stringify(edited));
      assert.equal(bus.warnings, undefined);
    }
  });

  it('a smaller machine gives less, the library machine is unchanged', () => {
    close(study({ rated_mva: 1 }).B.threePhaseKA, handKA(1, 0.2), 0.006, '1 MVA'); // 0.22 kA
    close(study({}).B.threePhaseKA, handKA(2.5, 0.2), 0.006, '2.5 MVA'); // 0.55 kA
  });

  it('either X"d field is read', () => {
    // 1.05 x 2.5 / (1.7321 x 13.8 x 0.10) = 1.10 kA
    close(study({ xd_double_prime_pu: 0.1 }).B.threePhaseKA, 1.10, 0.006, 'xd_double_prime_pu');
    close(study({ xdpp_pu: 0.1 }).B.threePhaseKA, 1.10, 0.006, 'xdpp_pu');
  });

  it('says so when edited ratings disagree and uses the larger', () => {
    const bus = study({ rated_mva: 10, kva: 5000 }).B;
    close(bus.threePhaseKA, 2.20, 0.006, 'larger rating');
    assert.match(bus.warnings.join(' '), /generator ratings do not agree \(rated_mva 10, kva 5, all in MVA\)/);
  });

  it('withholds the current when X"d is blank instead of assuming 1 pu', () => {
    const bus = study({ xdpp_pu: '', xd_double_prime_pu: '' }).B;
    assert.equal(bus.threePhaseKA, null);
    assert.equal(bus.calculationStatus, 'incomplete');
    assert.ok(bus.requiredInputs.some(message => message.includes('subtransient reactance')));
  });

  it('uses the same rating beside a utility and in the IEC decay factor', () => {
    const comps = [
      placeUtility('U', 13.8, 100, ['B']),
      place('synchronous', 'G', { rated_mva: 10 }, ['B']),
      placeBus('B', 13.8)
    ];
    // both sources at X/R 10, so they add: 1.05 x (100 + 10 / 0.2) MVA / (sqrt3 x 13.8) = 6.59 kA
    close(runShortCircuit(comps, { method: 'ANSI' }).B.threePhaseKA, 6.59, 0.011, 'utility and generator');
    const iec = study({ rated_mva: 10 }, { method: 'IEC' }).B;
    // The ratio I"kG / I_rG depends on X"d and K_G only: c_max / (X"d x K_G), K_G = 1.1 / (1 + 0.2 x 0.6)
    close(iec.generatorRatioIkgIrg, 1.1 / (0.2 * (1.1 / 1.12)), 0.06, 'ratio to rated current');
  });

  it('puts X"d on the rated voltage where it is off the system voltage, on an IEC run', () => {
    // 100 MVA, 10.5 kV, X"d 0.18, pf 0.85 on a 10 kV system. Z_G = 0.18 x 10.5² / 100 = 0.19845 ohm,
    // K_G = (10 / 10.5) x 1.1 / (1 + 0.18 x 0.5268) = 0.95689, I"k = 1.1 x 10 / (sqrt3 x 0.95689 x 0.19845) = 33.44 kA.
    const at = (ratedKV, options = { method: 'IEC' }) => runShortCircuit([
      place('synchronous', 'G', { rated_mva: 100, rated_kv: ratedKV, volts: 10000, baseKV: 10, kV: 10, prefault_voltage: 10, xdpp_pu: 0.18, xd_double_prime_pu: 0.18, pf: 0.85 }, ['B']),
      placeBus('B', 10)
    ], options).B.threePhaseKA;
    const expected = ur => (1.1 * 10 / Math.sqrt(3)) / ((10 / ur) * (1.1 / (1 + 0.18 * Math.sqrt(1 - 0.85 ** 2))) * 0.18 * ur ** 2 / 100);
    close(expected(10.5), 33.44, 0.01, 'by hand');
    close(at(10.5), expected(10.5), 0.011, '10.5 kV'); // 36.87 before
    close(at(9.5), expected(9.5), 0.011, '9.5 kV');
    close(at(10), expected(10), 0.011, 'on the system voltage');
    // The library's 13.8 kV left behind on a 10 kV machine is not a rating of it.
    close(at(13.8), expected(10), 0.011, 'left behind');
    assert.equal(at(10.5, { method: 'ANSI' }), at(10, { method: 'ANSI' }), 'ANSI runs are as they were');
  });
});
