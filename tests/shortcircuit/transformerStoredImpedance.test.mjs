import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';
import { close, placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

const plant = (primaryKV, secondaryKV, kva, z, change = () => {}) => {
  const comps = [
    placeUtility('U', primaryKV, 50, ['P']),
    placeBus('P', primaryKV, ['T']),
    placeTransformer('T', { kva, z, xr: 3, primaryKV, secondaryKV }, 'S'),
    placeBus('S', secondaryKV)
  ];
  change(comps[2]);
  return comps;
};

describe('a transformer is counted once in a short-circuit study', () => {
  // Secondary fault, everything at the secondary voltage, ANSI factor 1.05:
  //   Zs = kV^2 / 50 MVA at X/R 10; Zt = kV^2 / MVA x %Z at X/R 3; I = 1.05 kV / sqrt3 / |Zs + Zt|
  // 480/480 V, 225 kVA, 4%: Zs = 4.608 mohm, Zt = 40.96 mohm; R = 0.459 + 12.953 = 13.411 mohm,
  //   X = 4.585 + 38.858 = 43.443 mohm, |Z| = 45.466 mohm; I = 290.98 V / 45.466 mohm = 6.40 kA
  // 480/208 V, 75 kVA, 2.5%: Zs = 0.865 mohm, Zt = 14.421 mohm; R = 4.647, X = 14.542, |Z| = 15.266 mohm;
  //   I = 126.09 V / 15.266 mohm = 8.26 kA
  for (const [primaryKV, secondaryKV, kva, z, expected] of [[0.48, 0.48, 225, 4, 6.40], [0.48, 0.208, 75, 2.5, 8.26]]) {
    for (const solver of [undefined, 'network', 'radial']) {
      it(`${primaryKV}/${secondaryKV} kV ${kva} kVA as placed on the One-Line, ${solver || 'default'} solver`, () => {
        const comps = plant(primaryKV, secondaryKV, kva, z);
        assert.ok(comps[2].impedance.x > 0, 'the One-Line stores the impedance');
        close(runShortCircuit(comps, { method: 'ANSI', solver }).S.threePhaseKA, expected, 0.011, 'secondary fault');
      });
    }
  }

  it('does not add the stored ohms to the ground fault or to an IEC run either', () => {
    const cleared = xfmr => { xfmr.impedance = { r: 0, x: 0 }; };
    for (const method of ['ANSI', 'IEC']) {
      const stored = runShortCircuit(plant(0.48, 0.48, 225, 4), { method }).S;
      const none = runShortCircuit(plant(0.48, 0.48, 225, 4, cleared), { method }).S;
      assert.equal(stored.threePhaseKA, none.threePhaseKA);
      assert.equal(stored.lineToGroundKA, none.lineToGroundKA);
    }
  });

  it('uses the stored ohms, at the secondary voltage, when no %Z was entered', () => {
    const noPercent = xfmr => { delete xfmr.percent_z; delete xfmr.props.percent_z; };
    // the stored value is the same 14.42 mohm at 208 V, so the answer is the same 8.26 kA
    close(runShortCircuit(plant(0.48, 0.208, 75, 2.5, noPercent), { method: 'ANSI' }).S.threePhaseKA, 8.26, 0.011, 'secondary fault');
  });
});
