/**
 * Tests for analysis/bessHazard.mjs
 *
 * Covers: CHEMISTRY_PARAMS constants, separationDistance (boundary crossing,
 * all exposure types), checkSeparations (review/screening-alert statuses),
 * testedSpread (only entered test times), deflagrationVentArea (formula,
 * monotonicity, applicability warnings), hmaSummary (mandatory review routing),
 * and runBessHazardStudy (integration, validation errors).
 */
import assert from 'assert';
import {
  CHEMISTRY_PARAMS,
  SEPARATION_TABLE,
  EXPOSURE_TYPES,
  separationDistance,
  checkSeparations,
  testedSpread,
  SPREAD_BASIS,
  deflagrationVentArea,
  hmaSummary,
  runBessHazardStudy,
  withCurrentScreening,
} from '../analysis/bessHazard.mjs';
import { describeBessHazard } from '../analysis/answers/bessHazardAnswer.mjs';
import { buildBessHazardSection } from '../analysis/projectReport.mjs';

function describe(name, fn) {
  console.log(name);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log('  ✓', name);
  } catch (err) {
    console.error('  ✗', name, err.message || err);
    process.exitCode = 1;
  }
}

const approx = (a, b, tol = 0.001) => Math.abs(a - b) <= tol;

// ---------------------------------------------------------------------------
describe('CHEMISTRY_PARAMS constant', () => {
  it('contains LFP, NMC, NCA, lead-acid, NiCd', () => {
    assert.ok('LFP' in CHEMISTRY_PARAMS);
    assert.ok('NMC' in CHEMISTRY_PARAMS);
    assert.ok('NCA' in CHEMISTRY_PARAMS);
    assert.ok('lead-acid' in CHEMISTRY_PARAMS);
    assert.ok('NiCd' in CHEMISTRY_PARAMS);
  });

  it('names each one', () => {
    for (const [key, c] of Object.entries(CHEMISTRY_PARAMS)) assert.ok(c.name, key);
  });
});

// ---------------------------------------------------------------------------
describe('EXPOSURE_TYPES', () => {
  it('contains property_line, occupied_building, ignition_source', () => {
    const values = EXPOSURE_TYPES.map(t => t.value);
    assert.ok(values.includes('property_line'));
    assert.ok(values.includes('occupied_building'));
    assert.ok(values.includes('ignition_source'));
  });
});

// ---------------------------------------------------------------------------
describe('separationDistance()', () => {
  it('property_line — ≤ 50 kWh returns 0.9 m', () => {
    const { minDistM } = separationDistance('property_line', 20);
    assert.strictEqual(minDistM, 0.9);
  });

  it('property_line — exactly 50 kWh returns 0.9 m', () => {
    const { minDistM } = separationDistance('property_line', 50);
    assert.strictEqual(minDistM, 0.9);
  });

  it('property_line — 51 kWh crosses boundary to 1.5 m', () => {
    const { minDistM } = separationDistance('property_line', 51);
    assert.strictEqual(minDistM, 1.5);
  });

  it('property_line — large system returns 1.5 m', () => {
    const { minDistM } = separationDistance('property_line', 1000);
    assert.strictEqual(minDistM, 1.5);
  });

  it('occupied_building — ≤ 50 kWh returns 1.5 m', () => {
    const { minDistM } = separationDistance('occupied_building', 30);
    assert.strictEqual(minDistM, 1.5);
  });

  it('occupied_building — > 50 kWh returns 3.0 m', () => {
    const { minDistM } = separationDistance('occupied_building', 200);
    assert.strictEqual(minDistM, 3.0);
  });

  it('ignition_source — returns 0.9 m for any capacity', () => {
    assert.strictEqual(separationDistance('ignition_source', 5).minDistM, 0.9);
    assert.strictEqual(separationDistance('ignition_source', 500).minDistM, 0.9);
  });

  it('returns minDistFt as approximate ft conversion', () => {
    const { minDistM, minDistFt } = separationDistance('property_line', 20);
    assert.ok(approx(minDistFt, minDistM * 3.28084, 0.1));
  });

  it('throws for unknown exposure type', () => {
    assert.throws(() => separationDistance('roof', 50), /Unknown exposure type/);
  });

  it('labels the value as an advisory screening default', () => {
    const result = separationDistance('property_line', 20);
    assert.strictEqual(result.basis, 'advisory-screening-default');
    assert.strictEqual(result.requiresProjectSpecificBasis, true);
  });
});

// ---------------------------------------------------------------------------
describe('checkSeparations()', () => {
  it('returns review, not pass, when actual exceeds the screening reference', () => {
    const results = checkSeparations(100, [
      { label: 'Building A', type: 'occupied_building', actualDistM: 5.0 },
    ]);
    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0].pass, null);
    assert.strictEqual(results[0].meetsScreeningDistance, true);
    assert.strictEqual(results[0].status, 'review');
  });

  it('returns a screening alert, not fail, when actual is below the reference', () => {
    const results = checkSeparations(100, [
      { label: 'Building A', type: 'occupied_building', actualDistM: 2.0 },
    ]);
    assert.strictEqual(results[0].pass, null);
    assert.strictEqual(results[0].meetsScreeningDistance, false);
    assert.strictEqual(results[0].status, 'screening-alert');
  });

  it('does not convert a small positive screening margin into a compliance result', () => {
    const results = checkSeparations(100, [
      { label: 'Boundary', type: 'property_line', actualDistM: 1.5 + 0.1 },
    ]);
    assert.strictEqual(results[0].status, 'review');
    assert.strictEqual(results[0].pass, null);
  });

  it('handles multiple exposures independently', () => {
    const results = checkSeparations(100, [
      { label: 'Pass', type: 'ignition_source', actualDistM: 2.0 },
      { label: 'Fail', type: 'occupied_building', actualDistM: 1.0 },
    ]);
    assert.strictEqual(results[0].meetsScreeningDistance, true);
    assert.strictEqual(results[1].meetsScreeningDistance, false);
  });

  it('returns empty array for no exposures', () => {
    const results = checkSeparations(200, []);
    assert.deepStrictEqual(results, []);
  });
});

// ---------------------------------------------------------------------------
describe('testedSpread()', () => {
  it('has no built-in time for any chemistry', () => {
    // It was 8 min per NMC cell. Sandia lost 7 touching NMC pouch cells in 64 to 198 s, 11 to 33 s for each of the
    // 6 steps, and 10 LFP 26650 cells did not spread it at all: https://www.osti.gov/servlets/purl/1605985
    Object.values(CHEMISTRY_PARAMS).forEach(params => assert.deepStrictEqual(Object.keys(params), ['name']));
    const result = testedSpread({ ambientC: 25 });
    assert.deepStrictEqual([result.cellToCell_min, result.cellToModule_min, result.moduleToRack_min, result.stoppedIn], [null, null, null, null]);
    assert.ok(result.warnings.some(w => /Spread not checked: enter how the failure spread from the UL 9540A report/.test(w)));
  });

  it('gives the entered test times back unchanged, whatever the ambient', () => {
    // Sandia, thermal ramp at full charge: 65 s for the pack, 65 / 6 = 10.8 s = 0.18 min per step.
    const entered = { cellSpreadMin: 0.18, moduleSpreadMin: 1.08, rackSpreadMin: 12 };
    for (const ambientC of [10, 25, 45]) {
      const result = testedSpread({ ...entered, ambientC });
      assert.deepStrictEqual([result.cellToCell_min, result.cellToModule_min, result.moduleToRack_min], [0.18, 1.08, 12]);
      assert.strictEqual(result.basis, SPREAD_BASIS);
    }
  });

  it('keeps where the failure stopped in the test', () => {
    const result = testedSpread({ spreadStop: 'module', cellSpreadMin: 2 });
    assert.strictEqual(result.stoppedIn, 'module');
    assert.ok(result.warnings.some(w => /stayed in the first module\. It holds only for/.test(w)));
  });

  it('warns when ambient > 40°C', () => {
    assert.ok(testedSpread({ ambientC: 45 }).warnings.some(w => /above 40/.test(w)));
  });
});

// ---------------------------------------------------------------------------
describe('deflagrationVentArea()', () => {
  const room = { volumeM3: 100, pstatKpa: 5, predKpa: 20, kgBarMs: 100 };

  it('matches a hand calculation with vents that open below 0.1 bar', () => {
    // 0.1265 x log10(100) - 0.0567 = 0.1963; 0.2^-0.5817 = 2.5503; 100^(2/3) = 21.544
    // P_stat 0.05 bar is sized as 0.1 bar, so the second term is 0.
    // 0.1963 x 2.5503 x 21.544 = 10.786 m2 (116.1 ft2)
    const r = deflagrationVentArea(room);
    assert.ok(approx(r.ventAreaM2, 10.786, 0.005), String(r.ventAreaM2));
    assert.ok(approx(r.ventAreaFt2, 116.1, 0.05), String(r.ventAreaFt2));
    assert.strictEqual(r.pRed_bar, 0.2);
    assert.strictEqual(r.pStat_bar, 0.05);
    assert.strictEqual(r.requiresGasTestData, true);
  });

  it('adds the opening-pressure term above 0.1 bar', () => {
    // 0.3^-0.5817 = 2.0145 -> 0.1963 x 2.0145 = 0.39544
    // 0.1754 x 0.3^-0.5722 (1.9916) x (0.2 - 0.1) = 0.03493
    // (0.39544 + 0.03493) x 21.544 = 9.272 m2
    const r = deflagrationVentArea({ ...room, pstatKpa: 20, predKpa: 30 });
    assert.ok(approx(r.ventAreaM2, 9.272, 0.005), String(r.ventAreaM2));
  });

  it('a weaker room, a stronger gas or a larger room needs more vent', () => {
    const base = deflagrationVentArea(room).ventAreaM2;
    assert.ok(deflagrationVentArea({ ...room, predKpa: 10 }).ventAreaM2 > base);
    assert.ok(deflagrationVentArea({ ...room, kgBarMs: 200 }).ventAreaM2 > base);
    assert.ok(deflagrationVentArea({ ...room, volumeM3: 200 }).ventAreaM2 > base);
  });

  it('is withheld, with the reason, when P_red or K_G is missing', () => {
    // main returned 0.93 m2 for this LFP room without asking for either
    const r = deflagrationVentArea({ volumeM3: 100, pstatKpa: 5 });
    assert.strictEqual(r.ventAreaM2, null);
    assert.strictEqual(r.ventAreaFt2, null);
    assert.match(r.warnings[0], /P_red/);
    assert.match(r.warnings[0], /K_G/);
    assert.match(r.warnings[0], /qualified NFPA 68 calculation needs/);
    assert.strictEqual(deflagrationVentArea({ ...room, predKpa: undefined }).ventAreaM2, null);
    assert.strictEqual(deflagrationVentArea({ ...room, kgBarMs: undefined }).ventAreaM2, null);
  });

  it('is withheld outside the limits of the correlation', () => {
    const outside = [
      [{ kgBarMs: 40 }, /K_G/], [{ kgBarMs: 600 }, /K_G/], [{ volumeM3: 1200 }, /room volume/],
      [{ pstatKpa: 60, predKpa: 80 }, /P_stat/], [{ predKpa: 250 }, /P_red/], [{ predKpa: 9 }, /at least 5 kPa above/],
    ];
    for (const [change, reason] of outside) {
      const r = deflagrationVentArea({ ...room, ...change });
      assert.strictEqual(r.ventAreaM2, null, JSON.stringify(change));
      assert.match(r.warnings[0], reason);
    }
  });
});

// ---------------------------------------------------------------------------
describe('hmaSummary()', () => {
  const goodSep = [{ label: 'Bldg', type: 'occupied_building', actualDistM: 5, minDistM: 3.0, status: 'review', margin: 2.0, pass: null, meetsScreeningDistance: true }];
  const badSep  = [{ label: 'Bldg', type: 'occupied_building', actualDistM: 1, minDistM: 3.0, status: 'screening-alert', margin: -2.0, pass: null, meetsScreeningDistance: false }];
  const goodProp = { cellToCell_min: 20, cellToModule_min: 224, moduleToRack_min: 896, warnings: [] };
  const fastProp = { cellToCell_min: 2,  cellToModule_min: 22,  moduleToRack_min: 20, warnings: [] };
  const goodVent = { ventAreaM2: 1.0, ventAreaFt2: 10.76, kG_barMs: 50, pRed_bar: 0.2, pStat_bar: 0.05, warnings: [] };

  it('requires engineering review even when all screening comparisons are met', () => {
    const result = hmaSummary({
      separationChecks: goodSep,
      propagation: goodProp,
      ventArea: goodVent,
      providedVentAreaM2: 2.0,
      ratedKwh: 200,
      chemistry: 'LFP',
    });
    assert.strictEqual(result.status, 'review');
    assert.strictEqual(result.requiresEngineeringReview, true);
    assert.strictEqual(result.separationOk, null);
    assert.strictEqual(result.ventOk, null);
    assert.strictEqual(result.propagationOk, null);
    assert.strictEqual(result.meetsScreeningSeparation, true);
    assert.strictEqual(result.meetsScreeningVentArea, true);
    assert.strictEqual(result.meetsScreeningPropagationThreshold, true);
  });

  it('flags separation below the screening distance without issuing a compliance fail', () => {
    const result = hmaSummary({
      separationChecks: badSep,
      propagation: goodProp,
      ventArea: goodVent,
      providedVentAreaM2: 2.0,
      ratedKwh: 200,
      chemistry: 'LFP',
    });
    assert.strictEqual(result.status, 'review');
    assert.strictEqual(result.separationOk, null);
    assert.strictEqual(result.meetsScreeningSeparation, false);
    assert.ok(result.issues.some(i => /Bldg/i.test(i)));
  });

  it('flags installed vent area below the preliminary equation result', () => {
    const result = hmaSummary({
      separationChecks: goodSep,
      propagation: goodProp,
      ventArea: goodVent,
      providedVentAreaM2: 0.5, // less than 1.0 required
      ratedKwh: 200,
      chemistry: 'LFP',
    });
    assert.strictEqual(result.status, 'review');
    assert.strictEqual(result.ventOk, null);
    assert.strictEqual(result.meetsScreeningVentArea, false);
  });

  it('flags propagation below the screening threshold without issuing a compliance fail', () => {
    const result = hmaSummary({
      separationChecks: goodSep,
      propagation: fastProp,
      ventArea: goodVent,
      providedVentAreaM2: 2.0,
      ratedKwh: 200,
      chemistry: 'NCA',
    });
    assert.strictEqual(result.status, 'review');
    assert.strictEqual(result.propagationOk, null);
    assert.strictEqual(result.meetsScreeningPropagationThreshold, false);
    assert.ok(result.issues.some(i => /30 min/i.test(i)));
  });

  it('skips vent check when providedVentAreaM2 is undefined', () => {
    const result = hmaSummary({
      separationChecks: goodSep,
      propagation: goodProp,
      ventArea: goodVent,
      providedVentAreaM2: undefined,
      ratedKwh: 200,
      chemistry: 'LFP',
    });
    assert.strictEqual(result.meetsScreeningVentArea, null, 'vent comparison should be skipped when area is not provided');
  });
});

// ---------------------------------------------------------------------------
describe('runBessHazardStudy() integration', () => {
  const baseInputs = {
    ratedKwh: 200,
    chemistry: 'LFP',
    cellsPerModule: 16,
    modulesPerRack: 8,
    ambientC: 25,
    volumeM3: 50,
    pstatKpa: 5,
    providedVentAreaM2: 2.0,
    exposures: [
      { label: 'Occupied building', type: 'occupied_building', actualDistM: 5.0 },
    ],
  };

  it('does not compare installed vents until P_red and K_G are entered', () => {
    const without = runBessHazardStudy(baseInputs);
    assert.strictEqual(without.valid, true);
    assert.strictEqual(without.ventArea.ventAreaM2, null);
    assert.strictEqual(without.summary.meetsScreeningVentArea, null); // was true for these 2 m2 vents
    assert.ok(without.summary.issues.some(issue => /installed vents were not compared/.test(issue)));

    // 50 m3, K_G 100, P_red 0.2 bar: 0.1963 x 2.5503 x 50^(2/3) (13.572) = 6.79 m2, above the 2 m2 installed
    const complete = runBessHazardStudy({ ...baseInputs, predKpa: 20, kgBarMs: 100 });
    assert.ok(approx(complete.ventArea.ventAreaM2, 6.795, 0.01), String(complete.ventArea.ventAreaM2));
    assert.strictEqual(complete.summary.meetsScreeningVentArea, false);
    assert.strictEqual(complete.summary.ventOk, null);
  });

  it('rejects a zero or invalid P_red or K_G', () => {
    for (const change of [{ predKpa: 0 }, { predKpa: NaN }, { kgBarMs: -1 }]) {
      assert.strictEqual(runBessHazardStudy({ ...baseInputs, ...change }).valid, false, JSON.stringify(change));
    }
  });

  it('a study saved with the old equation no longer shows its area or comparison', () => {
    const current = runBessHazardStudy(baseInputs);
    const saved = JSON.parse(JSON.stringify({
      ...current,
      ventArea: { ventAreaM2: 0.585, ventAreaFt2: 6.3, kG_barMs: 50, pMax_bar: 4, pStat_bar: 0.05, basis: 'generic-screening-estimate', warnings: [] },
      summary: { ...current.summary, meetsScreeningVentArea: true },
    }));
    const shown = withCurrentScreening(saved);
    assert.strictEqual(shown.ventArea.ventAreaM2, null);
    assert.strictEqual(shown.summary.meetsScreeningVentArea, null);
    assert.deepStrictEqual(shown.separationChecks, saved.separationChecks);
    assert.strictEqual(saved.ventArea.ventAreaM2, 0.585, 'the stored record is left alone');

    const section = buildBessHazardSection({ bessHazard: saved });
    assert.strictEqual(section.summary.screeningVentAreaM2, null);
    assert.strictEqual(section.summary.meetsScreeningVentArea, null);

    assert.strictEqual(withCurrentScreening(current), current, 'a current result is returned as is');
    assert.strictEqual(withCurrentScreening(null), null);
    assert.strictEqual(withCurrentScreening(undefined), undefined);
  });

  it('returns valid result for well-formed inputs', () => {
    const result = runBessHazardStudy(baseInputs);
    assert.strictEqual(result.valid, true);
    assert.deepStrictEqual(result.errors, []);
  });

  it('a rack is never past the 30 min screening time without a test result', () => {
    // An NMC module of 16 cells and a rack of 8: was 8 x 16 x 0.7 = 90 min for a module and 358 min for the rack, a pass.
    const nmc = { ...baseInputs, chemistry: 'NMC' };
    const blank = runBessHazardStudy(nmc);
    assert.strictEqual(blank.summary.meetsScreeningPropagationThreshold, null);
    assert.match(describeBessHazard(blank).headline, /are left out/);
    assert.ok(describeBessHazard(blank).coverage.missed.some(item => item.label === 'Spread of a cell failure' && /UL 9540A/.test(item.reason)));
    const fast = runBessHazardStudy({ ...nmc, rackSpreadMin: 12 });
    assert.strictEqual(fast.summary.meetsScreeningPropagationThreshold, false);
    assert.match(describeBessHazard(fast).headline, /In the test a whole rack burned 12 min after one module, under the 30 min screening time/);
    const slow = runBessHazardStudy({ ...nmc, rackSpreadMin: 45 });
    assert.strictEqual(slow.summary.meetsScreeningPropagationThreshold, true);
    assert.strictEqual(slow.summary.propagationOk, null);
    const stopped = runBessHazardStudy({ ...nmc, spreadStop: 'module' });
    assert.strictEqual(stopped.summary.meetsScreeningPropagationThreshold, null);
    assert.ok(!describeBessHazard(stopped).coverage.missed.some(item => item.label === 'Spread of a cell failure'));
    assert.match(describeBessHazard(stopped).meaning, /stayed in the first module/);
  });

  it('refuses test times that contradict each other, and blank counts are no obstacle', () => {
    for (const change of [{ rackSpreadMin: 0 }, { cellSpreadMin: -1 }, { cellSpreadMin: 5, moduleSpreadMin: 2 }, { spreadStop: 'cell', cellSpreadMin: 1 }, { spreadStop: 'module', rackSpreadMin: 9 }, { cellsPerModule: 0 }]) {
      assert.strictEqual(runBessHazardStudy({ ...baseInputs, ...change }).valid, false, JSON.stringify(change));
    }
    assert.strictEqual(runBessHazardStudy({ ...baseInputs, cellsPerModule: null, modulesPerRack: null }).valid, true);
  });

  it('a study saved with built-in spread times no longer shows them', () => {
    const current = runBessHazardStudy({ ...baseInputs, predKpa: 20, kgBarMs: 100 });
    const saved = JSON.parse(JSON.stringify({
      ...current,
      propagation: { cellToCell_min: 20, cellToModule_min: 224, moduleToRack_min: 896, basis: 'generic-screening-estimate', warnings: [] },
      summary: { ...current.summary, meetsScreeningPropagationThreshold: true },
    }));
    assert.strictEqual(describeBessHazard(saved).measures.at(-1).value, null, 'also where the saved record is read as it is');
    const shown = withCurrentScreening(saved);
    assert.strictEqual(shown.propagation.moduleToRack_min, null);
    assert.strictEqual(shown.summary.meetsScreeningPropagationThreshold, null);
    assert.strictEqual(shown.ventArea, saved.ventArea, 'the vent area was right already');
    assert.strictEqual(saved.propagation.moduleToRack_min, 896, 'the stored record is left alone');
    const section = buildBessHazardSection({ bessHazard: saved });
    assert.strictEqual(section.summary.moduleToRack_min, null);
    assert.match(section.summary.spreadCheck, /^Incomplete/);
  });

  it('result contains required top-level keys', () => {
    const result = runBessHazardStudy(baseInputs);
    assert.ok('separationChecks' in result);
    assert.ok('propagation' in result);
    assert.ok('ventArea' in result);
    assert.ok('summary' in result);
    assert.ok('chemistryName' in result);
  });

  it('separation check above the advisory reference still requires review', () => {
    const result = runBessHazardStudy(baseInputs);
    assert.strictEqual(result.separationChecks[0].pass, null);
    assert.strictEqual(result.separationChecks[0].status, 'review');
  });

  it('separation check below the advisory reference returns a screening alert', () => {
    const result = runBessHazardStudy({
      ...baseInputs,
      exposures: [{ label: 'Building', type: 'occupied_building', actualDistM: 2.0 }],
    });
    assert.strictEqual(result.separationChecks[0].pass, null);
    assert.strictEqual(result.separationChecks[0].status, 'screening-alert');
  });

  it('validates missing ratedKwh', () => {
    const result = runBessHazardStudy({ ...baseInputs, ratedKwh: 0 });
    assert.strictEqual(result.valid, false);
    assert.ok(result.errors.some(e => /rated energy/i.test(e)));
  });

  it('validates unknown chemistry', () => {
    const result = runBessHazardStudy({ ...baseInputs, chemistry: 'unobtanium' });
    assert.strictEqual(result.valid, false);
    assert.ok(result.errors.some(e => /Unknown chemistry/i.test(e)));
  });

  it('validates zero room volume', () => {
    const result = runBessHazardStudy({ ...baseInputs, volumeM3: 0 });
    assert.strictEqual(result.valid, false);
    assert.ok(result.errors.some(e => /volume/i.test(e)));
  });

  it('validates ambient out of range', () => {
    const result = runBessHazardStudy({ ...baseInputs, ambientC: 70 });
    assert.strictEqual(result.valid, false);
    assert.ok(result.errors.some(e => /ambient/i.test(e)));
  });

  it('null inputs return invalid result', () => {
    const result = runBessHazardStudy(null);
    assert.strictEqual(result.valid, false);
  });

  it('summary remains review for insufficient screening separation', () => {
    const result = runBessHazardStudy({
      ...baseInputs,
      exposures: [{ label: 'Building', type: 'occupied_building', actualDistM: 1.0 }],
    });
    assert.strictEqual(result.summary.status, 'review');
    assert.strictEqual(result.summary.meetsScreeningSeparation, false);
  });
});
