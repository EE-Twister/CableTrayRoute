/**
 * Tests for analysis/autoSize.mjs
 *
 * Verifies NEC conductor sizing, OCPD selection, motor branch circuit sizing,
 * and transformer sizing against hand-calculated NEC values.
 */
import assert from 'assert';
import {
  nextStandardOcpd,
  smallConductorMaxOcpd,
  nextStandardXfmrKva,
  selectConductorSize,
  tableAmpacity,
  inferTerminalTempRating,
  motorFLC3Ph,
  motorFLC1Ph,
  motorFlcUnavailableReason,
  NEC_AMPACITY_TABLE,
  NEC_FREE_AIR_AMPACITY_TABLE,
  sizeFeeder,
  sizeMotorBranch,
  sizeTransformer,
  sizeFeederFromKw,
  STANDARD_OCPD_RATINGS,
  trayFillFactor,
  ambientTempFactor,
  bundlingFactor,
  conductorCostPerFt,
  meetsParallelRequirement,
  evaluateConductorOption,
  minimizeCostConductors,
  CU_COST_PER_FT,
  AL_COST_PER_FT,
} from '../analysis/autoSize.mjs';
import { describeTransformerSize } from '../analysis/answers/autoSizeAnswer.mjs';

function describe(name, fn) {
  console.log(name);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log('  \u2713', name);
  } catch (err) {
    console.error('  \u2717', name, err.message || err);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
// nextStandardOcpd
// ---------------------------------------------------------------------------
describe('nextStandardOcpd — NEC 240.6(A)', () => {
  it('returns 20 for exactly 20', () => {
    assert.strictEqual(nextStandardOcpd(20), 20);
  });

  it('rounds up to 20 for 18A', () => {
    assert.strictEqual(nextStandardOcpd(18), 20);
  });

  it('returns 100 for 100A', () => {
    assert.strictEqual(nextStandardOcpd(100), 100);
  });

  it('rounds up from 101 to 110', () => {
    assert.strictEqual(nextStandardOcpd(101), 110);
  });

  it('all standard ratings are in the table', () => {
    for (const r of STANDARD_OCPD_RATINGS) {
      assert.strictEqual(nextStandardOcpd(r), r);
    }
  });

  it('returns null above 6000A', () => {
    assert.strictEqual(nextStandardOcpd(6001), null);
  });
});

// ---------------------------------------------------------------------------
// smallConductorMaxOcpd
// ---------------------------------------------------------------------------
describe('smallConductorMaxOcpd — NEC 240.4(D)', () => {
  it('returns 20A max for #12 AWG copper', () => {
    assert.strictEqual(smallConductorMaxOcpd('#12 AWG', 'copper'), 20);
  });

  it('returns 25A max for #10 AWG aluminum', () => {
    assert.strictEqual(smallConductorMaxOcpd('#10 AWG', 'aluminum'), 25);
  });

  it('returns null for larger conductors', () => {
    assert.strictEqual(smallConductorMaxOcpd('#8 AWG', 'copper'), null);
  });
});

// ---------------------------------------------------------------------------
// nextStandardXfmrKva
// ---------------------------------------------------------------------------
describe('nextStandardXfmrKva', () => {
  it('rounds up 80 kVA to 112.5 for 3-phase NEMA series', () => {
    assert.strictEqual(nextStandardXfmrKva(80, '3ph'), 112.5);
  });

  it('returns 500 for exactly 500', () => {
    assert.strictEqual(nextStandardXfmrKva(500, '3ph'), 500);
  });

  it('rounds up 80 kVA to 100 for 1-phase NEMA series', () => {
    assert.strictEqual(nextStandardXfmrKva(80, '1ph'), 100);
  });

  it('rounds up from 1 to 15 (minimum standard NEMA size)', () => {
    assert.strictEqual(nextStandardXfmrKva(1), 15);
  });
});

// ---------------------------------------------------------------------------
// selectConductorSize — NEC Table 310.16 baseline
// ---------------------------------------------------------------------------
describe('selectConductorSize — NEC Table 310.16 baseline', () => {
  it('#12 AWG copper 75°C is 25A', () => {
    const r = selectConductorSize(25, 'copper', 75);
    assert.strictEqual(r.size, '#12 AWG');
    assert.strictEqual(r.ampacity, 25);
  });

  it('selects #10 AWG for 28A (next above 25A)', () => {
    const r = selectConductorSize(28, 'copper', 75);
    assert.strictEqual(r.size, '#10 AWG');
    assert.strictEqual(r.ampacity, 35);
  });

  it('250 kcmil copper 75°C is 255A', () => {
    const r = selectConductorSize(255, 'copper', 75);
    assert.strictEqual(r.size, '250 kcmil');
    assert.strictEqual(r.ampacity, 255);
  });

  it('returns null if load exceeds table', () => {
    const r = selectConductorSize(99999, 'copper', 75);
    assert.strictEqual(r, null);
  });

  it('aluminum conductor is larger than copper for same ampacity', () => {
    const cu = selectConductorSize(100, 'copper', 75);
    const al = selectConductorSize(100, 'aluminum', 75);
    // Aluminum conductor will need to be at least as large or larger
    assert.ok(cu && al);
  });

  it('null aluminum for #14 AWG (not listed for aluminum in table)', () => {
    // Only copper #14 is listed; aluminum starts at #12
    const r = selectConductorSize(18, 'aluminum', 75);
    // Should get #12 AWG aluminum (20A) not #14
    assert.ok(r.size !== '#14 AWG');
  });

  it('uses 60C aluminum ampacity data when requested', () => {
    assert.strictEqual(tableAmpacity('#10 AWG', 'aluminum', 60), 25);
  });

  it('uses 60C through 100 A and 75C above, from the equipment rating or else the circuit rating', () => {
    // NEC 110.14(C)(1)(b): circuits rated over 100 A use the 75 C column.
    assert.strictEqual(inferTerminalTempRating({ requiredOcpd: 125 }), 75);
    assert.strictEqual(inferTerminalTempRating({ requiredOcpd: 100 }), 60);
    assert.strictEqual(inferTerminalTempRating({ requiredOcpd: 125, equipmentRatedAmps: 100 }), 60);
    assert.strictEqual(inferTerminalTempRating(), 60);
    assert.strictEqual(inferTerminalTempRating({ equipmentRatedAmps: 90 }), 60);
    assert.strictEqual(inferTerminalTempRating({ equipmentRatedAmps: 125 }), 75);
  });

  it('applies NEC 110.14(C) terminal caps separately from insulation ampacity', () => {
    const r = selectConductorSize(25, 'copper', 90, { terminalTempRating: 60 });
    assert.strictEqual(r.size, '#10 AWG');
    assert.strictEqual(r.tableAmpacity, 40);
    assert.strictEqual(r.terminalAmpacity, 30);
    assert.strictEqual(r.terminalTempRating, 60);
  });

  it('keeps 75C terminal caps for larger equipment', () => {
    const r = selectConductorSize(150, 'copper', 90, { terminalTempRating: 75 });
    assert.strictEqual(r.size, '1/0 AWG');
    assert.strictEqual(r.terminalAmpacity, 150);
  });
});

// ---------------------------------------------------------------------------
// motorFLC3Ph — NEC Table 430.250
// ---------------------------------------------------------------------------
describe('motorFLC3Ph — NEC Table 430.250', () => {
  it('10 HP at 460V = 14A', () => {
    assert.strictEqual(motorFLC3Ph(10, 460), 14);
  });

  it('50 HP at 460V = 65A', () => {
    assert.strictEqual(motorFLC3Ph(50, 460), 65);
  });

  it('100 HP at 460V = 124A', () => {
    assert.strictEqual(motorFLC3Ph(100, 460), 124);
  });

  it('returns null for unsupported voltage key', () => {
    // v400 doesn't exist in the table
    assert.strictEqual(motorFLC3Ph(10, 400), null);
  });

  it('rounds up to next standard HP if exact not found', () => {
    // 12 HP is not in table, should round up to 15 HP
    const flc = motorFLC3Ph(12, 460);
    assert.strictEqual(flc, 21); // 15 HP at 460V
  });
});

// ---------------------------------------------------------------------------
// motorFLC1Ph — NEC Table 430.248
// ---------------------------------------------------------------------------
describe('motorFLC1Ph — NEC Table 430.248', () => {
  it('1 HP at 230V = 8A', () => {
    assert.strictEqual(motorFLC1Ph(1, 230), 8.0);
  });

  it('5 HP at 230V = 28A', () => {
    assert.strictEqual(motorFLC1Ph(5, 230), 28);
  });
});

// ---------------------------------------------------------------------------
// sizeFeeder
// ---------------------------------------------------------------------------
describe('sizeFeeder — NEC 210.20 / 215.3 / 240.4', () => {
  it('sizes a 60A continuous load correctly', () => {
    // Required = 60 × 1.25 = 75A → conductor must handle 75A
    // 75°C Cu: #4 AWG = 85A ≥ 75A ✓
    // OCPD: next standard ≥ required load ampacity 75A → 80A
    const r = sizeFeeder({ loadAmps: 60, continuous: true });
    assert.strictEqual(r.requiredAmps, 75);
    assert.strictEqual(r.conductorSize, '#3 AWG');
    assert.strictEqual(r.conductorAmpacity, 85);
    assert.strictEqual(r.terminalTempRating, 60);
    assert.strictEqual(r.ocpdRating, 80);
  });

  it('sizes a 100A non-continuous load correctly', () => {
    // Required = 100A → #3 AWG = 100A ≥ 100A ✓
    // OCPD: next standard ≥ 100A → 100A
    const r = sizeFeeder({ loadAmps: 100, continuous: false });
    assert.strictEqual(r.requiredAmps, 100);
    assert.strictEqual(r.conductorSize, '#1 AWG');
    assert.strictEqual(r.conductorAmpacity, 110);
    assert.strictEqual(r.terminalTempRating, 60);
    assert.strictEqual(r.ocpdRating, 100);
  });

  it('throws for zero load', () => {
    assert.throws(() => sizeFeeder({ loadAmps: 0 }));
  });

  it('takes 125% of the continuous part only', () => {
    // 51.6 A noncontinuous and 67.8 A continuous, 8 conductors at 35 °C, 90 °C wire on 75 °C terminals: 51.6 + 1.25 x 67.8 =
    // 136.35 A, so a 150 A breaker and 2/0. iaeimagazine.org/electrical-inspections/sizing-conductors-for-all-load-conditions/
    const asked = { loadAmps: 119.4, tempRating: 90, terminalTempRating: 75, ambientTempC: 35, bundledConductors: 8 };
    const r = sizeFeeder({ ...asked, continuousAmps: 67.8 });
    assert.deepStrictEqual([r.requiredAmps, r.ocpdRating, r.conductorSize, r.continuous], [136.35, 150, '2/0 AWG', true]);
    // Entered as 136.35 A noncontinuous it came out a size large.
    assert.strictEqual(sizeFeeder({ ...asked, loadAmps: 136.35, continuous: false }).conductorSize, '3/0 AWG');
    assert.deepStrictEqual(sizeFeeder({ ...asked, continuousAmps: 119.4 }), sizeFeeder(asked), 'all of it, as when the part is blank');
    assert.strictEqual(sizeFeeder({ ...asked, continuousAmps: 0 }).requiredAmps, 119.4);
    assert.strictEqual(sizeFeeder({ ...asked, continuous: false, continuousAmps: 67.8 }).requiredAmps, 119.4, 'an unticked box wins');
    assert.throws(() => sizeFeeder({ ...asked, continuousAmps: 120 }), /not be more than the whole load/);
    // 100 kW of which 40 kW is continuous: the current goes the same way.
    const kw = sizeFeederFromKw({ kw: 100, continuousKw: 40, pf: 1, voltage: 480 });
    assert.ok(Math.abs(kw.requiredAmps - 120.281 * 1.1) < 0.01, `${kw.requiredAmps}`);
  });

  it('returns error for oversize load', () => {
    const r = sizeFeeder({ loadAmps: 99999 });
    assert.ok('error' in r);
  });

  it('includes NEC references', () => {
    const r = sizeFeeder({ loadAmps: 30, continuous: true });
    assert.ok(r.nec && r.nec.continuousRule);
    assert.ok(r.nec.terminalRule && r.nec.terminalRule.includes('110.14'));
  });

  it('applies NEC 240.4(D) and avoids #12 copper on a 25A feeder', () => {
    const r = sizeFeeder({ loadAmps: 25, continuous: false, material: 'copper' });
    assert.strictEqual(r.ocpdRating, 25);
    assert.strictEqual(r.conductorSize, '#10 AWG');
  });
});

// ---------------------------------------------------------------------------
// sizeMotorBranch
// ---------------------------------------------------------------------------
describe('sizeMotorBranch — NEC 430', () => {
  it('sizes a 10 HP, 460V, 3-phase motor correctly', () => {
    // FLC = 14A (NEC Table 430.250)
    // Conductor: 125% × 14 = 17.5A → #14 AWG (20A at 75°C) ✓
    // OCPD: 250% × 14 = 35A → 35A standard ✓
    // Overload: SF 1.15 (the default) → 125% × 14 = 17.5A (NEC 430.32(A)(1))
    const r = sizeMotorBranch({ hp: 10, voltage: 460, phase: '3ph' });
    assert.strictEqual(r.flc, 14);
    assert.strictEqual(r.conductorRequired, 17.5);
    assert.strictEqual(r.conductorSize, '#12 AWG');
    assert.strictEqual(r.terminalTempRating, 60);
    assert.strictEqual(r.ocpdRequired, 35);
    assert.strictEqual(r.ocpdRating, 35);
    assert.strictEqual(r.overloadPercent, 125);
    assert.ok(Math.abs(r.overloadSetpoint - 17.5) < 0.1);
    assert.strictEqual(r.overloadBasis, 'table');
  });

  it('sets the overload at 115% for a motor without a 1.15 service factor (NEC 430.32(A)(1))', () => {
    // 25 HP, 460 V: FLC 34 A. No SF or 40 C rise marking → 115% × 34 = 39.1 A.
    const r = sizeMotorBranch({ hp: 25, voltage: 460, phase: '3ph', highSF: false });
    assert.strictEqual(r.flc, 34);
    assert.strictEqual(r.overloadPercent, 115);
    assert.ok(Math.abs(r.overloadSetpoint - 39.1) < 0.1);
  });

  it('bases the overload on the nameplate current when given (NEC 430.6(A)(2))', () => {
    const r = sizeMotorBranch({ hp: 25, voltage: 460, phase: '3ph', highSF: true, nameplateFla: 31 });
    assert.strictEqual(r.overloadBasis, 'nameplate');
    assert.strictEqual(r.overloadBasisAmps, 31);
    assert.ok(Math.abs(r.overloadSetpoint - 38.75) < 0.1);
    // Conductor and OCPD stay on the table FLC (NEC 430.6(A)(1)).
    assert.strictEqual(r.conductorRequired, 42.5);
  });

  it('sizes a 50 HP, 460V, 3-phase motor', () => {
    // FLC = 65A (NEC Table 430.250)
    // Conductor: 125% × 65 = 81.25A → #4 AWG (85A) ✓
    // OCPD: 250% × 65 = 162.5A → 175A standard
    const r = sizeMotorBranch({ hp: 50, voltage: 460, phase: '3ph' });
    assert.strictEqual(r.flc, 65);
    assert.strictEqual(r.conductorSize, '#3 AWG');
    assert.strictEqual(r.ocpdRating, 175);
  });

  it('sizes a 1 HP, 230V, single-phase motor', () => {
    // FLC = 8A (NEC Table 430.248)
    // Conductor: 125% × 8 = 10A → #14 AWG (20A, using 60°C? No, 75°C default)
    // At 75°C: #14 AWG = 20A ≥ 10A ✓
    const r = sizeMotorBranch({ hp: 1, voltage: 230, phase: '1ph' });
    assert.strictEqual(r.flc, 8);
    assert.ok(r.conductorSize !== null);
  });

  it('throws for zero HP', () => {
    assert.throws(() => sizeMotorBranch({ hp: 0, voltage: 460 }));
  });

  it('returns error for unsupported voltage', () => {
    const r = sizeMotorBranch({ hp: 10, voltage: 400, phase: '3ph' });
    assert.ok('error' in r);
  });

  it('includes NEC references', () => {
    const r = sizeMotorBranch({ hp: 25, voltage: 460 });
    assert.ok(r.nec && r.nec.conductorRule && r.nec.ocpdRule);
  });

  it('does not infer 75C terminals from oversized motor OCPD when equipment rating is omitted', () => {
    const r = sizeMotorBranch({ hp: 40, voltage: 460, phase: '3ph', material: 'copper' });
    assert.strictEqual(r.flc, 52);
    assert.strictEqual(r.ocpdRating, 150);
    assert.strictEqual(r.terminalTempRating, 60);
    assert.strictEqual(r.conductorSize, '#4 AWG');
  });
});

// ---------------------------------------------------------------------------
// sizeTransformer
// ---------------------------------------------------------------------------
describe('sizeTransformer — NEC 450.3(B)', () => {
  it('sizes a 75 kVA, 480V/208V, 3-phase transformer', () => {
    // Primary rated = 75000 / (√3 × 480) = 90.2A
    // Primary OCPD: 125% × 90.2 = 112.7A → 125A
    // Secondary rated = 75000 / (√3 × 208) = 208.2A
    // Secondary OCPD: 125% × 208.2 = 260.3A → 300A
    const r = sizeTransformer({
      loadKva: 75,
      primaryVoltage: 480,
      secondaryVoltage: 208,
      phase: '3ph'
    });
    assert.strictEqual(r.xfmrKva, 75);
    assert.strictEqual(r.primaryOcpdRating, 125);
    assert.strictEqual(r.secondaryOcpdRating, 300);
    assert.strictEqual(r.primaryOcpdFactor, '125%');
  });

  // This expected 167% on a 12,470 V primary, but Table 450.3(B) stops at 1000 V. The smallest three-phase unit
  // is below 9 A only close to 1000 V: 15 kVA at 1000 V is 8.66 A.
  it('uses 167% below 9 A as a hard limit, with the next lower size', () => {
    const r = sizeTransformer({ loadKva: 15, primaryVoltage: 1000, secondaryVoltage: 208, phase: '3ph' });
    assert.strictEqual(r.primaryOcpdFactor, '167%');
    assert.strictEqual(r.primaryOcpdRequired, 14.5);
    // 15 A would be 173%. EEPower's 6 kVA, 480 V example goes down in the same way: 12.06 A gives a 10 A fuse
    // (https://eepower.com/technical-articles/transformer-overcurrent-protection/).
    assert.strictEqual(r.primaryOcpdRating, 10);
  });

  // Electrical Engineering Portal, "Overcurrent Protection of Transformer (NEC 450.3)"
  // (https://electrical-engineering-portal.com/overcurrent-protection-transformer-nec-450-3): 750 kVA, 11 kV to 415 V,
  // 5%, unsupervised. Primary 39 A: fuse 118 A, so 125 A, or breaker 236 A, so 250 A. Secondary 1043 A: 1304 A, so 1600 A.
  it('sizes a primary above 1000 V by Table 450.3(A), as published', () => {
    const r = sizeTransformer({ loadKva: 750, primaryVoltage: 11000, secondaryVoltage: 415, impedancePct: 5 });
    assert.strictEqual(r.protectionTable, '450.3(A)');
    assert.deepStrictEqual([r.primaryOcpdFactor, r.primaryOcpdRating], ['600%', 250]);
    assert.deepStrictEqual([r.primaryFuseFactor, r.primaryFuseRating], ['300%', 125]);
    assert.deepStrictEqual([r.secondaryOcpdFactor, r.secondaryOcpdRating], ['125%', 1600]);
    assert.match(r.nec.primaryRule, /Table 450\.3\(A\), any location/);
  });

  // Same page: 10 MVA, 8%, unsupervised is 400% on the primary breaker, and 250% on a secondary above 1000 V.
  it('takes 400% at more than 6%, and where no impedance is entered', () => {
    // 1500 kVA at 13.8 kV is 62.8 A: 4 x 62.8 = 251 A, so 300 A. It used to be 80 A by the table for 1000 V or less.
    const base = { loadKva: 1500, primaryVoltage: 13800, secondaryVoltage: 480 };
    const at8 = sizeTransformer({ ...base, impedancePct: 8 });
    assert.deepStrictEqual([at8.primaryOcpdFactor, at8.primaryOcpdRating, at8.impedanceAssumed], ['400%', 300, false]);
    const blank = sizeTransformer(base);
    assert.deepStrictEqual([blank.primaryOcpdFactor, blank.primaryOcpdRating, blank.impedanceAssumed], ['400%', 300, true]);
    assert.match(blank.nec.primaryRule, /because none is entered/);
    assert.match(describeTransformerSize(blank).meaning, /Enter the impedance: at 6% or less the breaker may be up to 600%/);
    assert.strictEqual(sizeTransformer({ ...base, impedancePct: 5.75 }).primaryOcpdRating, 400);
  });

  it('gives no device above 10%, and no 2000 V cable on a medium-voltage secondary', () => {
    const beyond = sizeTransformer({ loadKva: 1500, primaryVoltage: 13800, secondaryVoltage: 480, impedancePct: 12 });
    assert.deepStrictEqual([beyond.primaryOcpdRating, beyond.secondaryOcpdRating, beyond.secondaryConductorSize], [null, null, null]);
    assert.match(describeTransformerSize(beyond).headline, /^Use a 1,?500 kVA transformer\.$/);
    assert.match(describeTransformerSize(beyond).meaning, /stops at an impedance of 10%/);
    const medium = sizeTransformer({ loadKva: 2500, primaryVoltage: 13800, secondaryVoltage: 4160, impedancePct: 8 });
    assert.deepStrictEqual([medium.secondaryOcpdFactor, medium.secondaryOcpdRating, medium.secondaryConductorSize], ['250%', 1000, null]);
    assert.match(medium.nec.conductorRule, /medium-voltage cable/);
  });

  it('rounds up to next standard kVA', () => {
    const r = sizeTransformer({
      loadKva: 60,
      primaryVoltage: 480,
      secondaryVoltage: 208,
      phase: '3ph'
    });
    assert.strictEqual(r.xfmrKva, 75); // 60 → 75 kVA
  });

  it('throws for zero load', () => {
    assert.throws(() => sizeTransformer({ loadKva: 0, primaryVoltage: 480, secondaryVoltage: 208 }));
  });
  // It used to return 0 A rated current, a 15 A OCPD and #14 AWG secondary conductors.
  it('rejects a load above the largest standard transformer instead of sizing a zero-amp one', () => {
    assert.throws(
      () => sizeTransformer({ loadKva: 3000, primaryVoltage: 13800, secondaryVoltage: 480 }),
      /exceeds the largest standard three-phase transformer \(2500 kVA\)/
    );
    assert.throws(
      () => sizeTransformer({ loadKva: 600, primaryVoltage: 480, secondaryVoltage: 240, phase: '1ph' }),
      /largest standard single-phase transformer \(500 kVA\)/
    );
    assert.strictEqual(sizeTransformer({ loadKva: 2500, primaryVoltage: 13800, secondaryVoltage: 480 }).xfmrKva, 2500);
  });

  it('includes NEC references', () => {
    const r = sizeTransformer({ loadKva: 100, primaryVoltage: 480, secondaryVoltage: 208 });
    assert.ok(r.nec && r.nec.primaryRule);
  });
});

// ---------------------------------------------------------------------------
// sizeFeederFromKw
// ---------------------------------------------------------------------------
describe('sizeFeederFromKw — convenience wrapper', () => {
  it('correctly computes load amps from kW and PF', () => {
    // 50 kW, 3-phase, 480V, PF=0.85 → I = 50000 / (√3 × 480 × 0.85) = 70.8A
    const r = sizeFeederFromKw({ kw: 50, pf: 0.85, voltage: 480, phase: '3ph' });
    assert.ok(Math.abs(r.loadAmps - 70.8) < 0.5, `Expected ~70.8A, got ${r.loadAmps}`);
    assert.ok(r.conductorSize !== null);
  });

  it('throws for PF > 1', () => {
    assert.throws(() => sizeFeederFromKw({ kw: 50, pf: 1.1, voltage: 480 }));
  });

  it('throws for zero kW', () => {
    assert.throws(() => sizeFeederFromKw({ kw: 0, pf: 0.9, voltage: 480 }));
  });
});

// ---------------------------------------------------------------------------
// trayFillFactor — NEC 392.80(A)
// ---------------------------------------------------------------------------
describe('trayFillFactor — NEC 392.80(A)', () => {
  it('conduit returns 1.00', () => {
    assert.strictEqual(trayFillFactor('conduit'), 1.00);
  });

  it('tray_spaced returns 1.00', () => {
    assert.strictEqual(trayFillFactor('tray_spaced'), 1.00);
  });

  it('tray_touching returns 0.65', () => {
    assert.strictEqual(trayFillFactor('tray_touching'), 0.65);
  });

  it('unknown type falls back to 1.00', () => {
    assert.strictEqual(trayFillFactor('unknown_type'), 1.00);
  });

  it('defaults to 1.00 when no argument provided', () => {
    assert.strictEqual(trayFillFactor(), 1.00);
  });
});

// ---------------------------------------------------------------------------
// selectConductorSize — tray installation (NEC 392.80(A))
// ---------------------------------------------------------------------------
describe('selectConductorSize — tray installation', () => {
  it('tray_spaced uses 100% of Table 310.17 but never a conductor below 1/0 AWG', () => {
    // #3 (100 A) would do in conduit; NEC 392.10(B)(1) needs 1/0 AWG for single conductors in tray.
    const conduit = selectConductorSize(100, 'copper', 75, { installationType: 'conduit' });
    const traySpaced = selectConductorSize(100, 'copper', 75, { installationType: 'tray_spaced' });
    assert.strictEqual(conduit.size, '#3 AWG');
    assert.strictEqual(traySpaced.size, '1/0 AWG');
    assert.strictEqual(traySpaced.tableAmpacity, 230);
    assert.strictEqual(traySpaced.deratingFactor, 1);
  });

  it('a multiconductor cable in tray sizes from Table 310.16 like conduit', () => {
    const tray = selectConductorSize(100, 'copper', 75, { installationType: 'tray_multiconductor', bundledConductors: 6 });
    const conduit = selectConductorSize(100, 'copper', 75, { installationType: 'conduit', bundledConductors: 6 });
    assert.deepStrictEqual(tray, conduit);
    assert.strictEqual(tray.ampacityTable, '310.16');
  });

  it('tray_touching requires a larger conductor than conduit for 100A', () => {
    // tray_touching factor = 0.65 → adjusted required = 100 / 0.65 ≈ 153.8A
    // conduit for 100A → #3 AWG (100A)
    // tray_touching for 100A → must select conductor whose table ampacity ≥ 153.8A
    const conduit = selectConductorSize(100, 'copper', 75, { installationType: 'conduit' });
    const trayTouching = selectConductorSize(100, 'copper', 75, { installationType: 'tray_touching' });
    assert.ok(conduit && trayTouching);
    assert.ok(trayTouching.ampacity > conduit.ampacity,
      `Expected tray_touching (${trayTouching.ampacity}A) > conduit (${conduit.ampacity}A)`);
  });

  it('tray_touching deratingFactor is 0.65', () => {
    const r = selectConductorSize(100, 'copper', 75, { installationType: 'tray_touching' });
    assert.ok(r);
    assert.ok(Math.abs(r.deratingFactor - 0.65) < 0.001);
  });

  it('tray_touching installed ampacity meets load', () => {
    const r = selectConductorSize(100, 'copper', 75, { installationType: 'tray_touching' });
    assert.ok(r);
    const installedAmpacity = r.ampacity * r.deratingFactor;
    assert.ok(installedAmpacity >= 100,
      `Installed ampacity ${installedAmpacity.toFixed(1)}A must be ≥ 100A`);
  });
});

// ---------------------------------------------------------------------------
// sizeFeeder — installation conditions (ambient + bundling + tray)
// ---------------------------------------------------------------------------
describe('sizeFeeder — installation conditions', () => {
  it('default conditions (30°C, 3 conductors, conduit) give derating factor 1.0', () => {
    const r = sizeFeeder({ loadAmps: 60, continuous: true, ambientTempC: 30, bundledConductors: 3, installationType: 'conduit' });
    assert.strictEqual(r.deratingFactor, 1.00);
  });

  it('40°C ambient with copper 75°C insulation gives correct derating', () => {
    // NEC Table 310.15(B)(1)(a): 40°C ambient, 75°C insulation → 0.88
    const expectedTempFactor = ambientTempFactor(40, 75);
    assert.ok(Math.abs(expectedTempFactor - 0.88) < 0.001);
    const r = sizeFeeder({ loadAmps: 60, continuous: false, ambientTempC: 40, bundledConductors: 1, installationType: 'conduit' });
    assert.ok(Math.abs(r.deratingFactor - 0.88) < 0.001);
  });

  it('6 bundled conductors gives 0.80 bundling factor', () => {
    // NEC 310.15(C)(1): 4-6 conductors → 0.80
    assert.strictEqual(bundlingFactor(6), 0.80);
    const r = sizeFeeder({ loadAmps: 60, continuous: false, ambientTempC: 30, bundledConductors: 6, installationType: 'conduit' });
    assert.strictEqual(r.deratingFactor, 0.80);
  });

  it('tray_touching gives 0.65 combined derating at default temp/bundling', () => {
    const r = sizeFeeder({ loadAmps: 60, continuous: false, ambientTempC: 30, bundledConductors: 1, installationType: 'tray_touching' });
    assert.ok(Math.abs(r.deratingFactor - 0.65) < 0.001);
  });

  it('combined conditions upsize conductor vs defaults', () => {
    // 40°C ambient (0.88) × 6 conductors (0.80) × tray_touching (0.65) ≈ 0.457
    const baseline = sizeFeeder({ loadAmps: 100, continuous: false });
    const derated = sizeFeeder({ loadAmps: 100, continuous: false, ambientTempC: 40, bundledConductors: 6, installationType: 'tray_touching' });
    assert.ok(derated.conductorAmpacity >= baseline.conductorAmpacity,
      `Derated conductor (${derated.conductorAmpacity}A) should be ≥ baseline (${baseline.conductorAmpacity}A)`);
    assert.ok(derated.deratingFactor < 1);
  });

  it('includes trayRule NEC reference when tray_touching', () => {
    const r = sizeFeeder({ loadAmps: 50, installationType: 'tray_touching' });
    assert.ok(r.nec.trayRule && r.nec.trayRule.includes('392.80'));
  });

  it('trayRule is null for conduit installation', () => {
    const r = sizeFeeder({ loadAmps: 50, installationType: 'conduit' });
    assert.strictEqual(r.nec.trayRule, null);
  });

  it('installedAmpacity meets load requirement after derating', () => {
    const r = sizeFeeder({ loadAmps: 100, continuous: false, ambientTempC: 40, bundledConductors: 6, installationType: 'tray_touching' });
    assert.ok(r.installedAmpacity >= 100,
      `Installed ampacity ${r.installedAmpacity}A must be ≥ 100A`);
  });
});

// ---------------------------------------------------------------------------
// sizeMotorBranch — installation conditions
// ---------------------------------------------------------------------------
// Electrical Contractor, "Sizing Conductors, Part XLIV"
// (https://www.ecmag.com/magazine/articles/article-detail/codes-standards-sizing-conductors-part-xliv): a 20 hp, 230 V motor
// with THHN and 75 °C terminals takes 4 AWG at 30 °C and at 48 °C, and 3 AWG at 45 °C with 6 conductors.
describe('sizeMotorBranch — insulation temperature rating', () => {
  const size = more => sizeMotorBranch({ hp: 20, voltage: 230, terminalTempRating: 75, ...more }).conductorSize;
  it('corrects from the column of the insulation, as published', () => {
    assert.strictEqual(size({ tempRating: 90 }), '#4 AWG');
    assert.strictEqual(size({ tempRating: 90, ambientTempC: 48 }), '#4 AWG');
    assert.strictEqual(size({ tempRating: 90, ambientTempC: 45, bundledConductors: 6 }), '#3 AWG');
  });
  it('keeps 75 °C where none is given', () => {
    assert.strictEqual(size({ ambientTempC: 48 }), '#3 AWG');
    assert.strictEqual(size({ ambientTempC: 45, bundledConductors: 6 }), '#2 AWG');
    assert.strictEqual(sizeMotorBranch({ hp: 20, voltage: 230 }).insulationTempRating, 75);
  });
});

describe('sizeMotorBranch — installation conditions', () => {
  it('tray_touching upsizes motor branch conductor', () => {
    const baseline = sizeMotorBranch({ hp: 25, voltage: 460 });
    const tray = sizeMotorBranch({ hp: 25, voltage: 460, installationType: 'tray_touching' });
    assert.ok(tray.conductorAmpacity >= baseline.conductorAmpacity,
      `Tray conductor (${tray.conductorAmpacity}A) should be ≥ baseline (${baseline.conductorAmpacity}A)`);
  });

  it('includes trayRule NEC reference when tray_touching', () => {
    const r = sizeMotorBranch({ hp: 25, voltage: 460, installationType: 'tray_touching' });
    assert.ok(r.nec.trayRule && r.nec.trayRule.includes('392.80'));
  });

  it('default installationType is conduit', () => {
    const r = sizeMotorBranch({ hp: 10, voltage: 460 });
    assert.strictEqual(r.installationType, 'conduit');
  });
});

// ---------------------------------------------------------------------------
// conductorCostPerFt
// ---------------------------------------------------------------------------
describe('conductorCostPerFt', () => {
  it('returns copper cost for a known Cu size', () => {
    const cost = conductorCostPerFt('1/0 AWG', 'copper');
    assert.strictEqual(cost, CU_COST_PER_FT['1/0 AWG']);
    assert.ok(cost > 0);
  });

  it('returns aluminum cost for a known Al size', () => {
    const cost = conductorCostPerFt('4/0 AWG', 'aluminum');
    assert.strictEqual(cost, AL_COST_PER_FT['4/0 AWG']);
    assert.ok(cost > 0);
  });

  it('returns null for a size absent from the Cu table', () => {
    assert.strictEqual(conductorCostPerFt('9999 kcmil', 'copper'), null);
  });

  it('returns null for #14 AWG aluminum (not in Al table)', () => {
    assert.strictEqual(conductorCostPerFt('#14 AWG', 'aluminum'), null);
  });

  it('aluminum cost is less than copper cost for the same size', () => {
    // Al should be cheaper than Cu for large conductors (key design premise)
    const cuCost = conductorCostPerFt('350 kcmil', 'copper');
    const alCost = conductorCostPerFt('350 kcmil', 'aluminum');
    assert.ok(cuCost !== null && alCost !== null);
    assert.ok(alCost < cuCost,
      `Al 350 kcmil ($${alCost}/ft) should be cheaper than Cu 350 kcmil ($${cuCost}/ft)`);
  });
});

// ---------------------------------------------------------------------------
// meetsParallelRequirement — NEC 310.10(H)
// ---------------------------------------------------------------------------
describe('meetsParallelRequirement — NEC 310.10(H)', () => {
  it('returns false for #4 AWG (below 1/0)', () => {
    assert.strictEqual(meetsParallelRequirement('#4 AWG'), false);
  });

  it('returns false for #1 AWG (just below 1/0)', () => {
    assert.strictEqual(meetsParallelRequirement('#1 AWG'), false);
  });

  it('returns true for 1/0 AWG (minimum allowed)', () => {
    assert.strictEqual(meetsParallelRequirement('1/0 AWG'), true);
  });

  it('returns true for 4/0 AWG', () => {
    assert.strictEqual(meetsParallelRequirement('4/0 AWG'), true);
  });

  it('returns true for 500 kcmil', () => {
    assert.strictEqual(meetsParallelRequirement('500 kcmil'), true);
  });

  it('returns false for unknown size', () => {
    assert.strictEqual(meetsParallelRequirement('9999 kcmil'), false);
  });
});

// ---------------------------------------------------------------------------
// evaluateConductorOption
// ---------------------------------------------------------------------------
describe('evaluateConductorOption', () => {
  it('single Cu conductor returns correct shape', () => {
    const opt = evaluateConductorOption(100, 'copper', 75, 1);
    assert.ok(opt, 'Should return a result');
    assert.strictEqual(opt.nParallel, 1);
    assert.strictEqual(opt.material, 'copper');
    assert.ok(opt.installedAmpacity >= 100, 'Installed ampacity must meet load');
    assert.ok(opt.costPerFtPerPhase > 0);
    assert.strictEqual(opt.violatesParallelRule, false);
  });

  it('single Al conductor returns correct shape', () => {
    const opt = evaluateConductorOption(100, 'aluminum', 75, 1);
    assert.ok(opt);
    assert.strictEqual(opt.material, 'aluminum');
    assert.ok(opt.installedAmpacity >= 100);
    assert.ok(opt.notes.some(n => n.includes('NEC 110.14')),
      'Al option should include terminal warning note');
  });

  it('2-parallel Cu/0 returns violatesParallelRule=false for large load', () => {
    // 300A load: 150A per conductor → likely 3/0 or 4/0 Cu → ≥ 1/0 so no violation
    const opt = evaluateConductorOption(300, 'copper', 75, 2);
    assert.ok(opt);
    assert.strictEqual(opt.nParallel, 2);
    assert.strictEqual(opt.violatesParallelRule, false);
    assert.ok(opt.notes.some(n => n.includes('310.10(H)')),
      'Parallel option should cite NEC 310.10(H)');
  });

  it('2-parallel on tiny load violates parallel rule', () => {
    // 20A load: 10A per conductor → will select a small conductor (< 1/0)
    const opt = evaluateConductorOption(20, 'copper', 75, 2);
    assert.ok(opt);
    assert.strictEqual(opt.violatesParallelRule, true);
    assert.ok(opt.notes.some(n => n.includes('⚠')));
  });

  it('installed ampacity equals nParallel × per-conductor installed ampacity', () => {
    const singleOpt = evaluateConductorOption(200, 'copper', 75, 1);
    const doubleOpt = evaluateConductorOption(200, 'copper', 75, 2);
    assert.ok(singleOpt && doubleOpt);
    // Double-parallel should carry at least as much total current
    assert.ok(doubleOpt.installedAmpacity >= 200);
  });

  it('costPerFtPerPhase equals nParallel × costPerFtEach', () => {
    const opt = evaluateConductorOption(300, 'copper', 75, 2);
    assert.ok(opt && opt.costPerFtEach !== null);
    const expected = Math.round(opt.costPerFtEach * 2 * 100) / 100;
    assert.strictEqual(opt.costPerFtPerPhase, expected);
  });

  it('returns null for impossible ampacity (aluminum, tiny rating)', () => {
    // Aluminum has no table entry below #8 AWG for most cases
    // But more reliably: ask for more amps than any single conductor can supply after derating
    const opt = evaluateConductorOption(99999, 'copper', 75, 1);
    assert.strictEqual(opt, null);
  });
});

// ---------------------------------------------------------------------------
// minimizeCostConductors
// ---------------------------------------------------------------------------
describe('minimizeCostConductors', () => {
  it('returns non-empty array for a standard feeder load', () => {
    const opts = minimizeCostConductors(125, 75); // 100A continuous → 125A required
    assert.ok(Array.isArray(opts) && opts.length > 0);
  });

  it('results are sorted cheapest first', () => {
    const opts = minimizeCostConductors(125, 75);
    for (let i = 1; i < opts.length; i++) {
      const a = opts[i - 1].costPerFtPerPhase;
      const b = opts[i].costPerFtPerPhase;
      if (a !== null && b !== null) {
        assert.ok(a <= b, `Option ${i - 1} ($${a}/ft) should be ≤ option ${i} ($${b}/ft)`);
      }
    }
  });

  it('all returned options are code-compliant (no parallel violations)', () => {
    const opts = minimizeCostConductors(250, 75);
    opts.forEach(opt => {
      assert.strictEqual(opt.violatesParallelRule, false,
        `Option ${opt.nParallel}×${opt.size} ${opt.material} violates parallel rule`);
    });
  });

  it('aluminum beats copper on cost for large feeders', () => {
    // For a 400A required ampacity, Al should be cheaper per ft than Cu
    const opts = minimizeCostConductors(400, 75, { allowAluminum: true });
    const cheapest = opts[0];
    assert.ok(cheapest, 'Should have at least one option');
    // The cheapest should be aluminum (it always is for large conductors)
    assert.strictEqual(cheapest.material, 'aluminum',
      `Expected cheapest option to be aluminum, got ${cheapest.material} ${cheapest.size}`);
  });

  it('respects allowAluminum=false — returns only copper options', () => {
    const opts = minimizeCostConductors(150, 75, { allowAluminum: false });
    assert.ok(opts.length > 0);
    opts.forEach(opt => {
      assert.strictEqual(opt.material, 'copper',
        `Expected copper only, got ${opt.material}`);
    });
  });

  it('respects maxParallel=1 — returns only single-conductor options', () => {
    const opts = minimizeCostConductors(200, 75, { maxParallel: 1 });
    assert.ok(opts.length > 0);
    opts.forEach(opt => {
      assert.strictEqual(opt.nParallel, 1,
        `Expected nParallel=1, got ${opt.nParallel}`);
    });
  });


  it('enforces NEC 240.4(D) in cost optimization for small conductors', () => {
    const opts = minimizeCostConductors(25, 75, { allowAluminum: false, maxParallel: 1 });
    assert.ok(opts.length > 0);
    assert.strictEqual(opts[0].size, '#10 AWG');
    assert.ok(!opts.some(opt => opt.size === '#12 AWG'));
  });

  it('all installed ampacities satisfy the required load', () => {
    const required = 200;
    const opts = minimizeCostConductors(required, 75);
    opts.forEach(opt => {
      assert.ok(opt.installedAmpacity >= required,
        `${opt.nParallel}×${opt.size} ${opt.material} installed ampacity ` +
        `${opt.installedAmpacity}A must be ≥ ${required}A`);
    });
  });
});

describe('terminal temperature inference for feeders and transformers', () => {
  it('feeder above 100 A OCPD uses the 75C column when no equipment rating is entered', () => {
    const r = sizeFeeder({ loadAmps: 200, continuous: false, material: 'copper', tempRating: 75 });
    assert.strictEqual(r.terminalTempRating, 75);
    assert.strictEqual(r.conductorSize, '3/0 AWG');
  });
  it('feeder at or below 100 A OCPD stays on the 60C column', () => {
    assert.strictEqual(sizeFeeder({ loadAmps: 60, continuous: false }).terminalTempRating, 60);
  });
  it('an explicit equipment rating still wins over the OCPD', () => {
    assert.strictEqual(sizeFeeder({ loadAmps: 200, continuous: false, equipmentRatedAmps: 90 }).terminalTempRating, 60);
  });
  it('transformer secondary above 100 A uses the 75C column by default', () => {
    assert.strictEqual(sizeTransformer({ loadKva: 75, primaryVoltage: 480, secondaryVoltage: 208 }).secondaryTerminalTempRating, 75);
  });
});

describe('blank and non-numeric form input is rejected, not propagated as NaN', () => {
  it('sizeFeeder rejects NaN load current', () => {
    assert.throws(() => sizeFeeder({ loadAmps: NaN }), /Load current must be a number greater than zero/);
  });
  it('sizeFeederFromKw rejects NaN kW, power factor and voltage', () => {
    assert.throws(() => sizeFeederFromKw({ kw: NaN, pf: 0.9, voltage: 480 }), /Load kW/);
    assert.throws(() => sizeFeederFromKw({ kw: 50, pf: NaN, voltage: 480 }), /Power factor/);
    assert.throws(() => sizeFeederFromKw({ kw: 50, pf: 0.9, voltage: NaN }), /Voltage/);
  });
  it('sizeMotorBranch rejects NaN HP', () => {
    assert.throws(() => sizeMotorBranch({ hp: NaN, voltage: 460 }), /Motor HP/);
  });
  it('sizeTransformer rejects NaN kVA and voltages', () => {
    assert.throws(() => sizeTransformer({ loadKva: NaN, primaryVoltage: 480, secondaryVoltage: 208 }), /Load kVA/);
    assert.throws(() => sizeTransformer({ loadKva: 75, primaryVoltage: NaN, secondaryVoltage: 208 }), /Primary voltage/);
    assert.throws(() => sizeTransformer({ loadKva: 75, primaryVoltage: 480, secondaryVoltage: NaN }), /Secondary voltage/);
  });
});

describe('review regressions', () => {
  it('NEC 310.16 spot values (#3 AWG Cu 90C = 115, 600 kcmil Cu 60C = 350, #6 Al 90C = 55, 300 kcmil Al 90C = 260)', () => {
    assert.strictEqual(tableAmpacity('#3 AWG', 'copper', 90), 115);
    assert.strictEqual(tableAmpacity('600 kcmil', 'copper', 60), 350);
    assert.strictEqual(tableAmpacity('#6 AWG', 'aluminum', 90), 55);
    assert.strictEqual(tableAmpacity('300 kcmil', 'aluminum', 90), 260);
  });
  it('480 V and 208/220-240 V motors use the 460 V / 230 V table columns', () => {
    assert.strictEqual(motorFLC3Ph(50, 480), 65);
    assert.strictEqual(motorFLC3Ph(10, 240), 28);
    assert.strictEqual(motorFLC3Ph(25, 600), 27);
    assert.strictEqual(motorFLC1Ph(1, 120), 16);
    assert.strictEqual(motorFLC1Ph(1, 240), 8);
  });
  it('above 800 A the conductor must carry the OCPD rating (NEC 240.4(C))', () => {
    // 700 A continuous -> 875 A required -> 1000 A OCPD; 2 x 750 kcmil (950 A) is not enough
    const r = sizeFeeder({ loadAmps: 700, continuous: true });
    assert.ok(r.error);
    assert.ok(r.parallelSuggestion.installedAmpacity >= 1000, `suggestion ${r.parallelSuggestion.note}`);
  });
  it('at or below 800 A the next-size-up OCPD rule is unchanged', () => {
    // 400 A continuous -> 500 A required -> 500 A OCPD (not above 800)
    const r = sizeFeeder({ loadAmps: 400, continuous: true });
    assert.strictEqual(r.ocpdRating, 500);
  });
});

// ---------------------------------------------------------------------------
// Close-out of the sizing findings (reviews 2 and 3)
// ---------------------------------------------------------------------------
describe('motor full-load current outside the NEC tables (C12)', () => {
  it('returns no value above the last row instead of the largest motor listed', () => {
    // It used to return 590 A (the 500 hp row) for 600 hp and 50 A (10 hp) for 15 hp single-phase.
    assert.strictEqual(motorFLC3Ph(500, 460), 590);
    assert.strictEqual(motorFLC3Ph(600, 460), null);
    assert.strictEqual(motorFLC3Ph(250, 208), null, 'the 208 V column stops at 200 hp');
    assert.strictEqual(motorFLC1Ph(15, 230), null);
    assert.match(sizeMotorBranch({ hp: 600, voltage: 460 }).error, /430\.250 .* stops at 500 HP/);
    assert.match(sizeMotorBranch({ hp: 15, voltage: 230, phase: '1ph' }).error, /430\.248 .* stops at 10 HP/);
    assert.match(motorFlcUnavailableReason(10, 400), /no 400 V column/);
    assert.strictEqual(motorFlcUnavailableReason(10, 460), '');
  });

  it('has the 200 V and 208 V single-phase columns of Table 430.248', () => {
    assert.strictEqual(motorFLC1Ph(5, 200), 32.2);
    assert.strictEqual(motorFLC1Ph(5, 208), 30.8);
    assert.strictEqual(motorFLC1Ph(10, 208), 55);
    // 7.5 hp at 208 V: 44 A x 1.25 = 55 A, 60 C terminals: #6 is exactly 55 A.
    assert.strictEqual(sizeMotorBranch({ hp: 7.5, voltage: 208, phase: '1ph' }).conductorSize, '#6 AWG');
  });
});

describe('motor conductors above 100 A use 75 C terminals (C13)', () => {
  it('sizes 100 hp and 200 hp in the 75 C column', () => {
    // 100 hp, 460 V: 124 A x 1.25 = 155 A. 75 C: 2/0 is 175 A (1/0 is 150 A). The 60 C column gave 3/0.
    const r100 = sizeMotorBranch({ hp: 100, voltage: 460 });
    assert.strictEqual(r100.terminalTempRating, 75);
    assert.strictEqual(r100.conductorSize, '2/0 AWG');
    // 200 hp: 240 A x 1.25 = 300 A. 75 C: 350 kcmil is 310 A (300 kcmil is 285 A). It gave 500 kcmil.
    assert.strictEqual(sizeMotorBranch({ hp: 200, voltage: 460 }).conductorSize, '350 kcmil');
  });

  it('keeps 60 C for a motor of 100 A or less with a larger breaker', () => {
    // 75 hp: 96 A x 1.25 = 120 A is a circuit over 100 A; 60 hp: 77 A x 1.25 = 96.25 A is not.
    assert.strictEqual(sizeMotorBranch({ hp: 75, voltage: 460 }).terminalTempRating, 75);
    const r60 = sizeMotorBranch({ hp: 60, voltage: 460 });
    assert.strictEqual(r60.ocpdRating, 200);
    assert.strictEqual(r60.terminalTempRating, 60);
    assert.strictEqual(r60.conductorSize, '#1 AWG'); // 110 A at 60 C; #2 is 95 A
  });
});

describe('transformer secondary conductors (NEC 240.21(C), item 48)', () => {
  it('reach the secondary breaker rating, with no next-size-up', () => {
    // 75 kVA, 208 V: 208.2 A x 1.25 = 260 A -> 300 A breaker. 300 kcmil is only 285 A;
    // 350 kcmil is 310 A. In parallel: 300 / 2 = 150 A per set = 1/0 AWG.
    const r = sizeTransformer({ loadKva: 75, primaryVoltage: 480, secondaryVoltage: 208 });
    assert.strictEqual(r.secondaryOcpdRating, 300);
    assert.strictEqual(r.secondaryConductorSize, '350 kcmil');
    assert.strictEqual(r.secondaryConductorAmpacity, 310);
    assert.strictEqual(r.secondaryConductorSets, 1);
    assert.deepStrictEqual(r.secondaryConductorOptions[1], { sets: 2, size: '1/0 AWG', ampacity: 150, totalAmpacity: 300 });
    assert.match(r.nec.conductorRule, /240\.21\(C\)/);
  });

  it('offers parallel sets when one conductor cannot reach the breaker rating', () => {
    // 225 kVA, 208 V: 624.5 A x 1.25 = 780.7 A -> 800 A; 400 A per set of two = 600 kcmil (420 A).
    const r = sizeTransformer({ loadKva: 225, primaryVoltage: 480, secondaryVoltage: 208 });
    assert.strictEqual(r.secondaryOcpdRating, 800);
    assert.strictEqual(r.secondaryConductorSets, 2);
    assert.strictEqual(r.secondaryConductorSize, '600 kcmil');
    r.secondaryConductorOptions.forEach(option => assert.ok(option.totalAmpacity >= 800, JSON.stringify(option)));
  });

  it('says so when the secondary is above the largest standard device', () => {
    // 2500 kVA at 208 V is 6939 A.
    const r = sizeTransformer({ loadKva: 2500, primaryVoltage: 13800, secondaryVoltage: 208 });
    assert.strictEqual(r.secondaryOcpdRating, null);
    assert.strictEqual(r.secondaryConductorSize, null);
    assert.match(r.nec.conductorRule, /not sized/);
  });
});

describe('single conductors in cable tray (NEC 392.80(A)(2), C20)', () => {
  const base = { continuous: false, material: 'copper', tempRating: 75 };

  it('300 A without spacing needs 350 kcmil, not 750 kcmil', () => {
    // Table 310.17: 350 kcmil Cu 75 C is 505 A x 0.65 = 328 A; 300 kcmil is 445 x 0.65 = 289 A.
    // The 75 C terminal column of Table 310.16 gives 350 kcmil 310 A, so 310 A governs.
    const r = sizeFeeder({ ...base, loadAmps: 300, installationType: 'tray_touching' });
    assert.strictEqual(r.conductorSize, '350 kcmil');
    assert.strictEqual(r.tableAmpacity, 505);
    assert.strictEqual(r.installedAmpacity, 310);
    assert.match(r.nec.trayRule, /392\.80\(A\)\(2\).*65% of Table 310\.17/);
    assert.match(r.nec.trayRule, /industrial/);
  });

  it('uses 75% from 600 kcmil and 60/70% under solid covers', () => {
    assert.strictEqual(trayFillFactor('tray_touching', '500 kcmil'), 0.65);
    assert.strictEqual(trayFillFactor('tray_touching', '600 kcmil'), 0.75);
    assert.strictEqual(trayFillFactor('tray_covered', '500 kcmil'), 0.60);
    assert.strictEqual(trayFillFactor('tray_covered', '750 kcmil'), 0.70);
  });

  it('never goes below 1/0 AWG (NEC 392.10(B)(1))', () => {
    // A 60 A feeder used to get single #1 conductors.
    assert.strictEqual(sizeFeeder({ ...base, loadAmps: 60, installationType: 'tray_touching' }).conductorSize, '1/0 AWG');
    assert.strictEqual(sizeMotorBranch({ hp: 25, voltage: 460, installationType: 'tray_spaced' }).conductorSize, '1/0 AWG');
  });

  it('does not add the conductor-count adjustment, but does correct for ambient', () => {
    const plain = sizeFeeder({ ...base, loadAmps: 300, installationType: 'tray_touching' });
    const counted = sizeFeeder({ ...base, loadAmps: 300, installationType: 'tray_touching', bundledConductors: 9 });
    assert.strictEqual(counted.conductorSize, plain.conductorSize);
    assert.strictEqual(counted.nec.bundlingRule, null);
    // 40 C: 0.88. 350 kcmil: 328 x 0.88 = 289 A < 300; 400 kcmil: 545 x 0.65 x 0.88 = 311.7 A.
    assert.strictEqual(sizeFeeder({ ...base, loadAmps: 300, installationType: 'tray_touching', ambientTempC: 40 }).conductorSize, '400 kcmil');
  });

  it('lists the free-air table from 1/0 AWG, every value above Table 310.16', () => {
    assert.strictEqual(NEC_FREE_AIR_AMPACITY_TABLE[0].size, '1/0 AWG');
    NEC_FREE_AIR_AMPACITY_TABLE.forEach(row => {
      const conduit = NEC_AMPACITY_TABLE.find(entry => entry.size === row.size);
      ['cu60', 'cu75', 'cu90', 'al60', 'al75', 'al90'].forEach(col => assert.ok(row[col] > conduit[col], `${row.size} ${col}`));
    });
  });
});

describe('125% for continuous load and derating (NEC 210.19(A)(1), 215.2(A)(1))', () => {
  it('applies the 125% before the ambient factor, the load after it', () => {
    // 100 A continuous at 40 C (0.88), 75 C conductor and terminals:
    // before: 125 A -> #1 (130 A). after: 130 x 0.88 = 114.4 A >= 100 A load.
    // 240.4(B): next standard above 114.4 A is 125 A, the OCPD. It used to need 125 / 0.88 = 142 A -> 1/0.
    const r = sizeFeeder({ loadAmps: 100, ambientTempC: 40 });
    assert.strictEqual(r.conductorSize, '#1 AWG');
    assert.strictEqual(r.installedAmpacity, 114.4);
    assert.strictEqual(r.ocpdRating, 125);
    assert.match(r.nec.adjustmentRule, /210\.19\(A\)\(1\)/);
  });

  it('upsizes when the derated conductor would lose its overcurrent protection', () => {
    // Six conductors (0.80): #1 is 104 A >= 100 A, but its next standard device is 110 A, not 125 A.
    // 1/0: 150 x 0.80 = 120 A -> 125 A.
    const r = sizeFeeder({ loadAmps: 100, bundledConductors: 6 });
    assert.strictEqual(r.conductorSize, '1/0 AWG');
  });

  it('keeps the 125% after derating for motors (NEC 430.22 asks for that ampacity)', () => {
    // 100 hp at 40 C: 155 / 0.88 = 176.1 A -> 3/0 (200 A); 2/0 is 175 A.
    assert.strictEqual(sizeMotorBranch({ hp: 100, voltage: 460, ambientTempC: 40 }).conductorSize, '3/0 AWG');
  });

  it('does not let a rounding trace earn the next OCPD rating', () => {
    // 14 A continuous at 50 C with 6 conductors: #12 is 25 x 0.75 x 0.8 = 15 A, a 15 A device at most, but the OCPD is 20 A.
    // #10: 35 x 0.6 = 21 A.
    assert.strictEqual(sizeFeeder({ loadAmps: 14, ambientTempC: 50, bundledConductors: 6 }).conductorSize, '#10 AWG');
  });

  it('every feeder result meets the rules checked separately', () => {
    const column = (table, size, material, rating) => table.find(row => row.size === size)?.[`${material === 'copper' ? 'cu' : 'al'}${rating}`];
    for (const material of ['copper', 'aluminum']) {
      for (const tempRating of [60, 75, 90]) {
        for (const ambientTempC of [20, 30, 40, 50]) {
          for (const bundledConductors of [3, 6, 12]) {
            for (const installationType of ['conduit', 'tray_touching', 'tray_spaced', 'tray_covered']) {
              for (let loadAmps = 5; loadAmps < 420; loadAmps += 9) {
                const r = sizeFeeder({ loadAmps, material, tempRating, ambientTempC, bundledConductors, installationType });
                if (r.error) continue;
                const label = JSON.stringify({ loadAmps, material, tempRating, ambientTempC, bundledConductors, installationType, size: r.conductorSize });
                const single = installationType !== 'conduit';
                const terminal = column(NEC_AMPACITY_TABLE, r.conductorSize, material, Math.min(r.terminalTempRating, 90));
                const own = column(single ? NEC_FREE_AIR_AMPACITY_TABLE : NEC_AMPACITY_TABLE, r.conductorSize, material, tempRating)
                  * trayFillFactor(installationType, r.conductorSize);
                const derated = own * ambientTempFactor(ambientTempC, tempRating) * (single ? 1 : bundlingFactor(bundledConductors));
                assert.ok(terminal >= loadAmps * 1.25 - 1e-6 && own >= loadAmps * 1.25 - 1e-6, `125% ${label}`);
                assert.ok(derated >= loadAmps - 1e-6, `load ${label}`);
                const installed = Math.min(terminal, derated);
                assert.ok(nextStandardOcpd(installed - 1e-6) >= r.ocpdRating, `240.4 ${label}`);
              }
            }
          }
        }
      }
    }
  });

  it('cost options are protected by the feeder OCPD, 240.4(C) above 800 A included', () => {
    // 720 A continuous = 900 A -> 1000 A device: the sets together must reach 1000 A.
    const options = minimizeCostConductors(900, 75, { loadAmps: 720 });
    assert.ok(options.length > 0);
    options.forEach(option => assert.ok(option.installedAmpacity >= 1000, `${option.nParallel} x ${option.size}`));
  });
});
