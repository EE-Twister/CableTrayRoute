/**
 * Tests for analysis/lighting.mjs
 *
 * Covers: IES LM-63 parser, roomCavityRatio, coefficientOfUtilization,
 * averageIlluminance, candelaLookup, pointIlluminanceGrid,
 * egressComplianceCheck, runLightingStudy integration, and input validation.
 */
import assert from 'assert';
import {
  GENERIC_CU_TABLE,
  NFPA_EGRESS_AVG_FC,
  NFPA_EGRESS_MIN_FC,
  parseIES,
  roomCavityRatio,
  cuReflectanceColumn,
  coefficientOfUtilization,
  averageIlluminance,
  generateDefaultFixtureLayout,
  MAX_LIGHTING_FIXTURE_LAYOUT_COUNT,
  candelaLookup,
  egressStatus,
  floorPhotometry,
  horizontalSpan,
  lightDependsOnDirection,
  sidesDiffer,
  pointIlluminanceGrid,
  egressComplianceCheck,
  indexedToArray,
  runLightingStudy,
} from '../analysis/lighting.mjs';
import { lightMapNode } from '../src/safety/lightLevels.mjs';
import { describeLighting } from '../analysis/answers/lightingAnswer.mjs';

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log('  ✓', name); }
  catch (err) { console.error('  ✗', name, err.message || err); process.exitCode = 1; }
}

const approx = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;
const approxPct = (a, b, pct = 1) => Math.abs(a - b) <= Math.abs(b) * pct / 100;

// ---------------------------------------------------------------------------
// Minimal valid IES LM-63 fixture string for parser tests
// ---------------------------------------------------------------------------
const MINIMAL_IES = `IESNA:LM-63-2002
[TEST] GENERIC-LED-TEST
[MANUFAC] Generic
[LUMCAT] GEN-LED-3000
[LUMINAIRE] Generic LED Panel 3000 lm
[LAMPCAT] LED
[LAMP] Integral LED
[BALLASTCAT] N/A
[BALLAST] N/A
[MAINTCAT] 1
[OTHER] Representative photometric test data
[ENDLIST]
TILT=NONE
1 3000.0 1.0 10 1 1 1 0.0 0.0 0.0
1.0 1.0 50.0
0.0 10.0 20.0 30.0 40.0 50.0 60.0 70.0 80.0 90.0
0.0
2520 2500 2450 2380 2280 2100 1800 1400 900 200
`;

// ---------------------------------------------------------------------------
describe('GENERIC_CU_TABLE constants', () => {
  it('has 11 rows (RCR 0–10)', () => {
    assert.strictEqual(GENERIC_CU_TABLE.length, 11);
  });
  it('each row has 3 columns (High/Med/Low reflectance)', () => {
    for (const row of GENERIC_CU_TABLE) assert.strictEqual(row.length, 3);
  });
  it('CU decreases monotonically with RCR for each column', () => {
    for (let col = 0; col < 3; col++) {
      for (let r = 1; r < GENERIC_CU_TABLE.length; r++) {
        assert.ok(
          GENERIC_CU_TABLE[r][col] < GENERIC_CU_TABLE[r - 1][col],
          `CU[${r}][${col}] should be < CU[${r-1}][${col}]`,
        );
      }
    }
  });
  it('High reflectance CU > Low reflectance CU at every RCR', () => {
    for (const row of GENERIC_CU_TABLE) {
      assert.ok(row[0] > row[2], 'High CU must exceed Low CU');
    }
  });
  it('NFPA egress thresholds are correct', () => {
    assert.strictEqual(NFPA_EGRESS_AVG_FC, 1.0);
    assert.strictEqual(NFPA_EGRESS_MIN_FC, 0.1);
  });
});

// ---------------------------------------------------------------------------
describe('parseIES', () => {
  it('reads the lamp data — 1 lamp × 3000 lm × BF 1.0 = 3000 lm', () => {
    const result = parseIES(MINIMAL_IES);
    assert.strictEqual(result.lampLumens, 3000);
    assert.strictEqual(result.numLamps, 1);
    assert.strictEqual(result.lumensPerLamp, 3000);
    assert.strictEqual(result.ballastFactor, 1.0);
    assert.strictEqual(result.inputWatts, 50);
  });
  it('extracts correct number of vertical and horizontal angles', () => {
    const result = parseIES(MINIMAL_IES);
    assert.strictEqual(result.vertAngles.length, 10);
    assert.strictEqual(result.horizAngles.length, 1);
  });
  it('first vertical angle is 0°, last is 90°', () => {
    const { vertAngles } = parseIES(MINIMAL_IES);
    assert.strictEqual(vertAngles[0], 0);
    assert.strictEqual(vertAngles[9], 90);
  });
  it('nadir candela (0°) is 2520 cd', () => {
    const { candelaSets } = parseIES(MINIMAL_IES);
    assert.strictEqual(candelaSets[0][0], 2520);
  });
  it('90° candela is 200 cd', () => {
    const { candelaSets } = parseIES(MINIMAL_IES);
    assert.strictEqual(candelaSets[0][9], 200);
  });
  it('throws on missing TILT= line', () => {
    assert.throws(() => parseIES('IESNA:LM-63-2002\n[TEST] broken\n'), /TILT=/);
  });
  it('throws on unsupported TILT value', () => {
    const ies = MINIMAL_IES.replace('TILT=NONE', 'TILT=90');
    assert.throws(() => parseIES(ies), /TILT=90/);
  });
  it('photType is 1 (type C)', () => {
    assert.strictEqual(parseIES(MINIMAL_IES).photType, 1);
  });
});

// ---------------------------------------------------------------------------
describe('roomCavityRatio', () => {
  it('20×30 ft room, 7 ft cavity (mounting=9.5, workplane=2.5) → RCR ≈ 2.917', () => {
    const rcr = roomCavityRatio(20, 30, 9.5, 2.5); // 9.5 - 2.5 = 7 ft cavity
    assert.ok(approx(rcr, 2.917, 0.005), `RCR=${rcr} expected ≈ 2.917`);
  });
  it('square room — RCR formula reduces to 10H/L for square plan', () => {
    // 10×10 room, 5 ft cavity: RCR = 5×5×20/100 = 5
    const rcr = roomCavityRatio(10, 10, 7.5, 2.5);
    assert.ok(approx(rcr, 5, 0.001), `RCR=${rcr} expected 5`);
  });
  it('RCR = 0 when mounting height equals workplane height → throws', () => {
    assert.throws(() => roomCavityRatio(20, 20, 2.5, 2.5), /mounting height/i);
  });
  it('throws on non-positive room dimensions', () => {
    assert.throws(() => roomCavityRatio(0, 20, 8, 2.5), /length/i);
    assert.throws(() => roomCavityRatio(20, 0, 8, 2.5), /width/i);
  });
});

// ---------------------------------------------------------------------------
describe('cuReflectanceColumn', () => {
  it('80/70 → column 0 (High)', () => assert.strictEqual(cuReflectanceColumn(80, 70), 0));
  it('70/50 → column 1 (Medium)', () => assert.strictEqual(cuReflectanceColumn(70, 50), 1));
  it('50/30 → column 2 (Low)', () => assert.strictEqual(cuReflectanceColumn(50, 30), 2));
  it('75/60 maps to High (boundary)', () => assert.strictEqual(cuReflectanceColumn(75, 60), 0));
  it('60/40 maps to Medium (boundary)', () => assert.strictEqual(cuReflectanceColumn(60, 40), 1));
  it('40/20 maps to Low', () => assert.strictEqual(cuReflectanceColumn(40, 20), 2));
});

// ---------------------------------------------------------------------------
describe('coefficientOfUtilization', () => {
  it('RCR=0, 80/70 reflectance → CU = 1.19 (table row 0)', () => {
    assert.ok(approx(coefficientOfUtilization(0, 80, 70), 1.19));
  });
  it('RCR=5, 80/70 → CU = 0.59', () => {
    assert.ok(approx(coefficientOfUtilization(5, 80, 70), 0.59));
  });
  it('RCR=10, 50/30 → CU = 0.30', () => {
    assert.ok(approx(coefficientOfUtilization(10, 50, 30), 0.30));
  });
  it('fractional RCR 2.5 interpolates between rows 2 and 3 (80/70)', () => {
    const cu = coefficientOfUtilization(2.5, 80, 70);
    // should be midpoint of 0.87 and 0.76 = 0.815
    assert.ok(approx(cu, 0.815, 0.005));
  });
  it('RCR > 10 clamps to row 10', () => {
    const cu1 = coefficientOfUtilization(10, 80, 70);
    const cu2 = coefficientOfUtilization(15, 80, 70);
    assert.strictEqual(cu1, cu2);
  });
});

// ---------------------------------------------------------------------------
describe('averageIlluminance', () => {
  it('100 fixtures × 3000 lm, CU=0.70, LLF=0.80, 600 ft² → 280 fc', () => {
    const fc = averageIlluminance(100, 3000, 0.70, 0.80, 600);
    assert.ok(approx(fc, 280, 0.1), `E=${fc} expected 280 fc`);
  });
  it('doubles with 2× fixtures', () => {
    const fc1 = averageIlluminance(50, 3000, 0.70, 0.80, 600);
    const fc2 = averageIlluminance(100, 3000, 0.70, 0.80, 600);
    assert.ok(approx(fc2, fc1 * 2, 0.01));
  });
  it('throws on zero fixtures', () => {
    assert.throws(() => averageIlluminance(0, 3000, 0.70, 0.80, 600), /fixtures/i);
  });
  it('throws on zero lumens', () => {
    assert.throws(() => averageIlluminance(10, 0, 0.70, 0.80, 600), /lumens/i);
  });
  it('throws on LLF > 1', () => {
    assert.throws(() => averageIlluminance(10, 3000, 0.70, 1.1, 600), /LLF/i);
  });
});

// ---------------------------------------------------------------------------
describe('generateDefaultFixtureLayout', () => {
  it('60x10 ft corridor with 6 fixtures uses one centered row', () => {
    const layout = generateDefaultFixtureLayout(60, 10, 6);
    assert.strictEqual(layout.rows, 1);
    assert.strictEqual(layout.cols, 6);
    assert.strictEqual(layout.positions.length, 6);
    assert.ok(approx(layout.positions[0].x, 8.571, 0.001));
    assert.ok(approx(layout.positions[0].y, 5, 0.001));
    assert.ok(approx(layout.positions[5].x, 51.429, 0.001));
  });
  it('20x30 ft room with 6 fixtures balances into multiple rows', () => {
    const layout = generateDefaultFixtureLayout(20, 30, 6);
    assert.strictEqual(layout.rows, 3);
    assert.strictEqual(layout.cols, 2);
    assert.strictEqual(layout.positions.length, 6);
    assert.ok(layout.positions.every(p => p.x > 0 && p.x < 20 && p.y > 0 && p.y < 30));
  });
  it('keeps every fixture inside the room for uneven counts', () => {
    const layout = generateDefaultFixtureLayout(42, 18, 5);
    assert.strictEqual(layout.positions.length, 5);
    assert.ok(layout.positions.every(p => p.x > 0 && p.x < 42 && p.y > 0 && p.y < 18));
  });
  it('throws on invalid dimensions or fixture count', () => {
    assert.throws(() => generateDefaultFixtureLayout(0, 10, 2), /length/i);
    assert.throws(() => generateDefaultFixtureLayout(10, 0, 2), /width/i);
    assert.throws(() => generateDefaultFixtureLayout(10, 10, 0), /fixtures/i);
  });
  it('caps fixture count to prevent unbounded preview generation', () => {
    const layout = generateDefaultFixtureLayout(60, 10, MAX_LIGHTING_FIXTURE_LAYOUT_COUNT * 10);
    assert.strictEqual(layout.positions.length, MAX_LIGHTING_FIXTURE_LAYOUT_COUNT);
  });
});

// ---------------------------------------------------------------------------
describe('candelaLookup', () => {
  const vertAngles = [0, 30, 60, 90];
  const round = candelaLookup({ vertAngles, horizAngles: [0], candelaSets: [[1000, 800, 500, 100]] });

  it('takes the measured value at a measured angle, all round for one plane', () => {
    assert.strictEqual(round(0, 0), 1000);
    assert.strictEqual(round(90, 123), 100);
  });
  it('goes straight between two vertical angles: 15° gives 900, 45° gives 650', () => {
    assert.ok(approx(round(15, 0), 900));
    assert.ok(approx(round(45, 77), 650));
  });
  it('gives no light outside the vertical angles of the file', () => {
    assert.strictEqual(round(120, 0), 0);
    // A file for uplight only starts at 90 degrees. It puts nothing on the floor.
    assert.strictEqual(candelaLookup({ vertAngles: [90, 180], horizAngles: [0], candelaSets: [[1000, 1000]] })(30, 0), 0);
  });
  it('mirrors the planes that a symmetric file leaves out, and goes straight between two of them', () => {
    // One candela value a plane. The symmetry follows from the last horizontal angle:
    // https://help.autodesk.com/cloudhelp/2023/ENU/AutoCAD-Core/files/GUID-45CAAF1C-7C9D-49A7-B18D-00CA5E2ED380.htm
    // and from 90 to 270 about the 90 degree plane: https://docs.agi32.com/AGi32/Content/defining_luminaires/Photometric_File_Type_C-Concepts.htm
    const around = (horizAngles, values) => {
      const at = candelaLookup({ vertAngles: [0, 90], horizAngles, candelaSets: values.map(value => [value, value]) });
      return [0, 45, 90, 135, 180, 225, 270, 315, -45].map(phi => Math.round(at(30, phi)));
    };
    assert.deepStrictEqual(around([0, 90], [100, 200]), [100, 150, 200, 150, 100, 150, 200, 150, 150]);
    assert.deepStrictEqual(around([0, 90, 180], [100, 200, 400]), [100, 150, 200, 300, 400, 300, 200, 150, 150]);
    assert.deepStrictEqual(around([90, 180, 270], [100, 200, 400]), [200, 150, 100, 150, 200, 300, 400, 300, 300]);
    assert.deepStrictEqual(around([0, 90, 180, 270, 360], [100, 200, 300, 400, 100]), [100, 150, 200, 250, 300, 350, 400, 250, 250]);
    // Some files leave the plane at 360 degrees out. It is the one at 0.
    assert.deepStrictEqual(around([0, 90, 180, 270], [100, 200, 300, 400]), [100, 150, 200, 250, 300, 350, 400, 250, 250]);
  });
});

// ---------------------------------------------------------------------------
describe('pointIlluminanceGrid', () => {
  // Isotropic fixture (I = 1000 cd at all angles) centered in 10×10 ft room
  const vertAngles = [0, 30, 60, 90];
  const candelas   = [1000, 1000, 1000, 1000];
  const fixtures   = [{ x: 5, y: 5 }];

  it('returns correct grid dimensions', () => {
    const result = pointIlluminanceGrid(fixtures, 8, vertAngles, candelas, 10, 10);
    assert.strictEqual(result.rows, 10);
    assert.strictEqual(result.cols, 10);
    assert.strictEqual(result.grid.length, 100);
  });
  it('center cell illuminance is greater than corner cell (symmetric fixture)', () => {
    const result = pointIlluminanceGrid(fixtures, 8, vertAngles, candelas, 10, 10);
    // Center cell row 4, col 4 (point at 4.5, 4.5)
    const eCentre = result.grid[4 * 10 + 4];
    // Corner cell row 0, col 0 (point at 0.5, 0.5)
    const eCorner = result.grid[0];
    assert.ok(eCentre > eCorner, `Center ${eCentre.toFixed(3)} should exceed corner ${eCorner.toFixed(3)}`);
  });
  it('maxFc ≥ avgFc ≥ minFc', () => {
    const r = pointIlluminanceGrid(fixtures, 8, vertAngles, candelas, 10, 10);
    assert.ok(r.maxFc >= r.avgFc && r.avgFc >= r.minFc);
  });
  it('minFc > 0 (all points receive some light from the single fixture)', () => {
    const r = pointIlluminanceGrid(fixtures, 8, vertAngles, candelas, 10, 10);
    assert.ok(r.minFc > 0, `minFc=${r.minFc} should be > 0`);
  });
  it('doubling fixture count approximately doubles illuminance', () => {
    const r1 = pointIlluminanceGrid([{ x: 5, y: 5 }], 8, vertAngles, candelas, 10, 10);
    const r2 = pointIlluminanceGrid([{ x: 5, y: 5 }, { x: 5, y: 5 }], 8, vertAngles, candelas, 10, 10);
    assert.ok(approxPct(r2.avgFc, r1.avgFc * 2, 0.1), `Expected ~2× avgFc, got ${r2.avgFc} vs ${r1.avgFc * 2}`);
  });
  it('throws when no fixtures provided', () => {
    assert.throws(() => pointIlluminanceGrid([], 8, vertAngles, candelas, 10, 10), /fixture/i);
  });
});

// ---------------------------------------------------------------------------
describe('egressComplianceCheck', () => {
  it('avgFc=0.8 → fail (below 1.0 fc threshold)', () => {
    const r = egressComplianceCheck({ avgFc: 0.8 });
    assert.strictEqual(r.pass, false);
    assert.ok(r.violations.length > 0);
  });
  it('avgFc=1.2, minFc=0.12 → pass', () => {
    const r = egressComplianceCheck({ avgFc: 1.2, minFc: 0.12 });
    assert.strictEqual(r.pass, true);
    assert.strictEqual(r.violations.length, 0);
  });
  it('avgFc=1.5, minFc=0.05 → fail (min below 0.1 fc)', () => {
    const r = egressComplianceCheck({ avgFc: 1.5, minFc: 0.05 });
    assert.strictEqual(r.pass, false);
    assert.ok(r.violations.some(v => /minimum/i.test(v)));
  });
  it('avgFc=1.0 and minFc=0.1 exactly → pass (boundary meets threshold)', () => {
    assert.strictEqual(egressComplianceCheck({ avgFc: 1.0, minFc: 0.1 }).pass, true);
  });
  it('no minimum → incomplete, not a pass', () => {
    const r = egressComplianceCheck({ avgFc: 1.2 });
    assert.strictEqual(r.pass, false);
    assert.strictEqual(r.status, 'incomplete');
    assert.strictEqual(egressComplianceCheck({ avgFc: 1.2, minFc: NaN }).status, 'incomplete');
    assert.throws(() => egressComplianceCheck({ avgFc: NaN }), /could not be calculated/);
  });
  it('both avg and min fail → two violations', () => {
    const r = egressComplianceCheck({ avgFc: 0.5, minFc: 0.02 });
    assert.strictEqual(r.violations.length, 2);
  });
  it('result includes avgThresholdFc and minThresholdFc', () => {
    const r = egressComplianceCheck({ avgFc: 1.5, minFc: 0.2 });
    assert.strictEqual(r.avgThresholdFc, 1.0);
    assert.strictEqual(r.minThresholdFc, 0.1);
  });
});

// ---------------------------------------------------------------------------
describe('runLightingStudy integration', () => {
  const BASE_INPUT = {
    roomLengthFt:     20,
    roomWidthFt:      30,
    mountingHeightFt:  9,
    workplaneHeightFt: 2.5,
    numFixtures:      50,
    lumensPerFixture: 3200,
    llf:              0.80,
    ceilingReflPct:   80,
    wallReflPct:      70,
  };

  it('returns valid: true for valid input', () => {
    const r = runLightingStudy(BASE_INPUT);
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.errors.length, 0);
  });
  it('result contains lumenMethod, pointGrid (null), egressCheck', () => {
    const r = runLightingStudy(BASE_INPUT);
    assert.ok(r.lumenMethod, 'lumenMethod missing');
    assert.strictEqual(r.pointGrid, null); // no IES data provided
    assert.ok(r.egressCheck, 'egressCheck missing');
  });
  it('egressCheck has a pass property', () => {
    const r = runLightingStudy(BASE_INPUT);
    assert.ok('pass' in r.egressCheck);
  });
  it('lumenMethod avgFc is a positive number', () => {
    const r = runLightingStudy(BASE_INPUT);
    assert.ok(r.lumenMethod.avgFc > 0);
  });
  it('lumenMethod.rcr is positive', () => {
    const r = runLightingStudy(BASE_INPUT);
    assert.ok(r.lumenMethod.rcr > 0);
  });
  it('point grid computed when fixturePositions and candelas provided', () => {
    const r = runLightingStudy({
      ...BASE_INPUT,
      fixturePositions: [{ x: 5, y: 7 }, { x: 15, y: 7 }],
      vertAngles:  [0, 45, 90],
      candelas:    [2000, 1000, 100],
    });
    assert.ok(r.pointGrid !== null, 'pointGrid should be computed');
    assert.ok(r.pointGrid.avgFc > 0);
  });
  it('single fixture → very low illuminance → egress fails', () => {
    const r = runLightingStudy({ ...BASE_INPUT, numFixtures: 1, lumensPerFixture: 100 });
    assert.strictEqual(r.egressCheck.pass, false);
  });
  it('returns valid: false for invalid input — zero fixtures', () => {
    const r = runLightingStudy({ ...BASE_INPUT, numFixtures: 0 });
    assert.strictEqual(r.valid, false);
    assert.ok(r.errors.length > 0);
  });
  it('returns valid: false when mounting height ≤ workplane height', () => {
    const r = runLightingStudy({ ...BASE_INPUT, mountingHeightFt: 2.5, workplaneHeightFt: 2.5 });
    assert.strictEqual(r.valid, false);
  });
  it('returns valid: false when room length is negative', () => {
    const r = runLightingStudy({ ...BASE_INPUT, roomLengthFt: -5 });
    assert.strictEqual(r.valid, false);
  });
  it('includes warnings when IES data missing', () => {
    const r = runLightingStudy(BASE_INPUT);
    assert.ok(r.warnings.length > 0);
  });
  it('low LLF triggers a warning', () => {
    const r = runLightingStudy({ ...BASE_INPUT, llf: 0.50 });
    assert.ok(r.warnings.some(w => /LLF|loss factor/i.test(w)));
  });
});

// ---------------------------------------------------------------------------
// Review regressions
// ---------------------------------------------------------------------------
import {
  luminousFluxFromCandela,
  egressComplianceCheck as egressCheck2,
  NFPA_EGRESS_MAX_MIN_RATIO,
} from '../analysis/lighting.mjs';

describe('point-by-point height is measured above the workplane', () => {
  it('10x10 ft room, one 1000 cd downlight at 9 ft AFF over a 2.5 ft workplane', () => {
    const r = runLightingStudy({
      roomLengthFt: 10, roomWidthFt: 10, mountingHeightFt: 9, workplaneHeightFt: 2.5,
      numFixtures: 1, lumensPerFixture: 3000,
      fixturePositions: [{ x: 5, y: 5 }], vertAngles: [0, 90], candelas: [1000, 1000],
    });
    // Nearest cell centres are 0.5 ft from each axis: d² = 0.5, H = 6.5 ft
    const H = 6.5, D2 = H * H + 0.5;
    const expected = 0.8 * 1000 * (H / Math.sqrt(D2)) / D2; // default light loss factor 0.8
    assert.ok(Math.abs(r.pointGrid.maxFc - expected) < 0.01, `max ${r.pointGrid.maxFc} vs ${expected}`);
    // Using the 9 ft mounting height instead would give ~9.8 fc: a 48% understatement
    assert.ok(r.pointGrid.maxFc > 15);
  });

  it('warns when the grid and lumen method use different fixture counts', () => {
    const r = runLightingStudy({
      roomLengthFt: 10, roomWidthFt: 10, mountingHeightFt: 9, numFixtures: 4, lumensPerFixture: 3000,
      fixturePositions: [{ x: 5, y: 5 }], vertAngles: [0, 90], candelas: [1000, 1000],
    });
    assert.ok(r.warnings.some(w => /fixture position/.test(w)));
  });
});

describe('egress check uses maintained light and the darkest point', () => {
  const corridor = {
    roomLengthFt: 200, roomWidthFt: 6, mountingHeightFt: 9, workplaneHeightFt: 0,
    numFixtures: 1, lumensPerFixture: 6000, llf: 0.8,
  };
  it('one fixture in a 200 ft corridor does not pass on the room average', () => {
    const r = runLightingStudy(corridor);
    assert.ok(r.egressCheck.avgFc >= 1, 'the average alone meets 1 fc');
    assert.strictEqual(r.egressCheck.pass, false);
    assert.strictEqual(r.egressCheck.status, 'incomplete');
    assert.ok(r.warnings.some(w => /not complete/.test(w)));
  });
  it('fails on the minimum once the photometry is there', () => {
    const r = runLightingStudy({
      ...corridor, fixturePositions: [{ x: 100, y: 3 }], vertAngles: [0, 90], candelas: [3000, 3000],
    });
    // Far cell centre: 4 ft cells, so x = 98 ft and y about 2.7 ft away, H = 9 ft.
    // E = 0.8 x 3000 x 9 / (9^2 + 98^2 + 2.7^2)^1.5 = 0.0226 fc < 0.1 fc
    assert.ok(Math.abs(r.pointGrid.minFc - 0.0226) < 0.0002, `min ${r.pointGrid.minFc}`);
    assert.strictEqual(r.pointGrid.cols, 50);
    assert.strictEqual(r.egressCheck.status, 'fail');
  });
  it('applies the light loss factor to every point', () => {
    const room = {
      roomLengthFt: 10, roomWidthFt: 10, mountingHeightFt: 9, workplaneHeightFt: 0, numFixtures: 1,
      lumensPerFixture: 3000, fixturePositions: [{ x: 5, y: 5 }], vertAngles: [0, 90],
    };
    // Initial light gives 0.12 fc at the corner point; 0.8 of that is under 0.1 fc.
    const candelas = [16, 16];
    const initial = runLightingStudy({ ...room, candelas, llf: 1 }).pointGrid;
    const maintained = runLightingStudy({ ...room, candelas, llf: 0.8 }).pointGrid;
    assert.ok(Math.abs(maintained.minFc / initial.minFc - 0.8) < 0.001);
    assert.ok(Math.abs(maintained.avgFc / initial.avgFc - 0.8) < 0.001);
  });
  it('gives the same grid from photometry that has been saved and opened again', () => {
    const photometry = { vertAngles: new Float32Array([0, 45, 90]), candelas: new Float32Array([2000, 1000, 100]) };
    const fresh = runLightingStudy({ ...corridor, fixturePositions: [{ x: 100, y: 3 }], ...photometry });
    const reopened = runLightingStudy({ ...corridor, fixturePositions: [{ x: 100, y: 3 }], ...JSON.parse(JSON.stringify(photometry)) });
    assert.deepStrictEqual(reopened.pointGrid, fresh.pointGrid);
    // The plot needs the values as a list, also after saving.
    assert.ok(Array.isArray(JSON.parse(JSON.stringify(fresh)).pointGrid.grid));
    assert.strictEqual(indexedToArray({ 0: 5, 1: 6 }).length, 2);
    assert.strictEqual(indexedToArray(new Float32Array(3)).length, 3);
  });
  it('draws the same map from the values as they are saved in any of those forms', () => {
    const { pointGrid } = runLightingStudy({ ...corridor, fixturePositions: [{ x: 100, y: 3 }], vertAngles: [0, 90], candelas: [3000, 3000] });
    const draw = grid => JSON.stringify(lightMapNode({ ...pointGrid, grid }, { length: 200, width: 6 }, { width: 500, say: { light: String, distance: String } }));
    assert.strictEqual(draw({ ...pointGrid.grid }), draw(pointGrid.grid));
  });
  it('estimates the darkest point for an evenly diffuse luminaire and never passes on it', () => {
    // One luminaire of 1000π lm in the middle of 10 ft x 10 ft, 10 ft up: I₀ = Φ / π = 1000 cd. Points are 1 ft apart, so the
    // corner point is 4.5 ft off on both sides: d² = 40.5, D² = 140.5. E = 1000 cos θ x cos θ / D² = 1000 x 100 / 140.5² = 5.066 fc.
    const r = runLightingStudy({ roomLengthFt: 10, roomWidthFt: 10, mountingHeightFt: 10, workplaneHeightFt: 0, numFixtures: 1, lumensPerFixture: 1000 * Math.PI, llf: 1 });
    assert.ok(approxPct(r.pointEstimate.minFc, 5.066, 0.1), `min ${r.pointEstimate.minFc}`);
    assert.strictEqual(r.pointGrid, null);
    assert.strictEqual(r.egressCheck.minFc, null, 'the estimate is no part of the check');
    assert.strictEqual(r.egressCheck.status, 'incomplete');
  });
  it('says when the file and the field give other lumens', () => {
    const r = runLightingStudy({ ...corridor, fixturePositions: [{ x: 100, y: 3 }], vertAngles: [0, 90], candelas: [3000, 3000], iesLumens: 9000 });
    assert.ok(r.warnings.some(w => /9000 lm of the IES file/.test(w)));
  });
});

describe('absolute photometry and blank fields', () => {
  it('lumens per lamp of -1 is replaced by the integrated candela flux', () => {
    assert.ok(approxPct(luminousFluxFromCandela([0, 90], [[1000, 1000]]), 2 * Math.PI * 1000, 0.01));
    const ies = MINIMAL_IES.replace('1 3000.0 1.0 10 1 1 1', '1 -1 1.0 10 1 1 1');
    const p = parseIES(ies);
    assert.ok(p.totalLumens > 0, `totalLumens ${p.totalLumens}`);
    // Independent zonal sum of the 10-point table (0-90 degrees)
    const cd = [2520, 2500, 2450, 2380, 2280, 2100, 1800, 1400, 900, 200];
    let phi = 0;
    for (let i = 0; i < 9; i++) {
      phi += (cd[i] + cd[i + 1]) / 2 * 2 * Math.PI * (Math.cos(i * 10 * Math.PI / 180) - Math.cos((i + 1) * 10 * Math.PI / 180));
    }
    assert.ok(approxPct(p.totalLumens, phi, 0.01));
  });

  it('blank (NaN) workplane, LLF and reflectances use the defaults instead of throwing', () => {
    const r = runLightingStudy({
      roomLengthFt: 20, roomWidthFt: 20, mountingHeightFt: 9, numFixtures: 6, lumensPerFixture: 3000,
      workplaneHeightFt: NaN, llf: NaN, ceilingReflPct: NaN, wallReflPct: NaN,
    });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.lumenMethod.llf, 0.8);
  });
});

describe('NFPA 101 uniformity and workplane notes', () => {
  it('max-to-min above 40:1 fails even when avg and min pass', () => {
    const ok = egressCheck2({ avgFc: 3, minFc: 0.2, maxFc: 7 });
    assert.strictEqual(ok.pass, true);
    const bad = egressCheck2({ avgFc: 3, minFc: 0.1, maxFc: 5 });
    assert.strictEqual(bad.pass, false);
    assert.ok(bad.violations.some(v => v.includes(`${NFPA_EGRESS_MAX_MIN_RATIO}:1`)));
  });

  it('warns that egress illuminance is measured at the floor when the workplane is raised', () => {
    const r = runLightingStudy({ roomLengthFt: 20, roomWidthFt: 20, mountingHeightFt: 9, numFixtures: 6, lumensPerFixture: 3000 });
    assert.ok(r.warnings.some(w => /measured at the floor/.test(w)));
  });

  it('flags an RCR beyond the CU table', () => {
    const r = runLightingStudy({ roomLengthFt: 4, roomWidthFt: 4, mountingHeightFt: 12, numFixtures: 1, lumensPerFixture: 3000 });
    assert.ok(r.warnings.some(w => /beyond the CU table/.test(w)));
  });
});

// ---------------------------------------------------------------------------
// The IES file: every direction, the ballast factor and the light out of the luminaire
// ---------------------------------------------------------------------------

/** A type C file in the smallest form, with one list of candelas for each horizontal angle. */
const iesFile = ({ header = 'IESNA:LM-63-2002', lamps = '1 -1', type = 1, factors = '1 1', vert, horiz, candelas }) => [
  header, 'TILT=NONE', `${lamps} 1 ${vert.length} ${horiz.length} ${type} 1 0 0 0`, `${factors} 50`,
  vert.join(' '), horiz.join(' '), ...candelas.map(plane => plane.join(' ')), '',
].join('\n');

describe('IES file: ballast factor and what the other number on its line means', () => {
  const nadir = more => parseIES(iesFile({ vert: [0, 90], horiz: [0], candelas: [[1000, 0]], ...more })).candelaSets[0][0];
  it('multiplies the candelas by the ballast factor: 1000 cd and 0.88 give 880 cd', () => {
    // Radiance reads a file the same way, ies2rad.c, dosource(): the multiplier times the ballast factor.
    // https://raw.githubusercontent.com/NREL/Radiance/master/src/cv/ies2rad.c
    assert.strictEqual(nadir({ factors: '0.88 1' }), 880);
  });
  it('takes the ballast-lamp factor in a file of 1986 or 1991, and no longer from 1995 on', () => {
    // The same source: "part of the 1986 and 1991 standards", "in the 2019 standard it encodes information about the source of the file".
    assert.ok(approx(nadir({ header: 'IESNA91', factors: '0.88 0.95' }), 836));
    assert.ok(approx(nadir({ header: 'A maker without a format line', factors: '1 0.95' }), 950));
    assert.strictEqual(nadir({ header: 'IESNA:LM-63-2002', factors: '1 0.95' }), 1000);
    assert.strictEqual(nadir({ header: 'IES:LM-63-2019', factors: '1 1.10000' }), 1000);
  });
});

describe('IES file: what it refuses', () => {
  const read = more => () => parseIES(iesFile({ vert: [0, 90], horiz: [0], candelas: [[1000, 0]], ...more }));
  it('photometry of type A and B, in plain words', () => {
    assert.throws(read({ type: 2 }), /photometry is type B\. This page reads type C/);
    assert.throws(read({ type: 3 }), /photometry is type A\./);
  });
  it('horizontal angles that cover no known part of the circle, and angles out of order', () => {
    const two = { candelas: [[1000, 0], [1000, 0]] };
    assert.throws(read({ ...two, horiz: [0, 45] }), /run from 0° to 45°/);
    assert.throws(read({ ...two, horiz: [-90, 90] }), /run from -90° to 90°/);
    assert.throws(read({ ...two, horiz: [90, 0] }), /not in rising order/);
    assert.throws(read({ vert: [-90, 0] }), /vertical angles have to lie between/);
    // Full files may leave out the plane at 360 degrees, but not half of the circle.
    assert.strictEqual(horizontalSpan([0, 90, 180, 270]), 'full');
    assert.strictEqual(horizontalSpan([0, 45, 90, 135, 180, 225]), '');
  });
  it('a ballast factor of 0', () => {
    assert.throws(read({ factors: '0 1' }), /must be more than 0/);
  });
});

describe('IES file: the light out of the luminaire', () => {
  it('is π times the candelas straight down for a Lambertian source, whatever its lamps are rated for', () => {
    // I(θ) = I0 cos θ. The flux is the integral of I0 cos θ 2π sin θ from 0 to 90 degrees = π I0. With 1000 cd: 3141.6 lm.
    const vert = Array.from({ length: 91 }, (_, angle) => angle);
    const plane = vert.map(angle => (1000 * Math.cos(angle * Math.PI / 180)).toFixed(6));
    for (const horiz of [[0], [0, 45, 90], [0, 90, 180], [90, 180, 270], [0, 90, 180, 270, 360], [0, 90, 180, 270]]) {
      const ies = parseIES(iesFile({ lamps: '1 5000', vert, horiz, candelas: horiz.map(() => plane) }));
      assert.ok(approxPct(ies.totalLumens, 1000 * Math.PI, 0.01), `${ies.totalLumens} lm for ${horiz}`);
      assert.strictEqual(ies.lampLumens, 5000);
      assert.strictEqual(lightDependsOnDirection(ies), false);
    }
    const dimmed = parseIES(iesFile({ lamps: '1 5000', factors: '0.88 1', vert, horiz: [0], candelas: [plane] }));
    assert.ok(approxPct(dimmed.totalLumens, 880 * Math.PI, 0.01));
    assert.strictEqual(dimmed.lampLumens, 4400);
  });
  it('counts each plane for the part of the circle it stands for', () => {
    // Planes at 0, 45 and 90 degrees with 0, 100 and 0 cd. The one in the middle stands for half of the quadrant, so the mean is
    // 50 cd and the flux of the lower half is 2π x 50 = 314.2 lm. Three equal shares gave 209.4 lm.
    const flux = (horiz, values) => luminousFluxFromCandela([0, 90], values.map(value => [value, value]), horiz);
    assert.ok(approx(flux([0, 45, 90], [0, 100, 0]), 314.16));
    // Uneven steps: 0 to 30 has a mean of 50 and 30 to 90 too.
    assert.ok(approx(flux([0, 30, 90], [0, 100, 0]), 314.16));
    // A full turn without its last plane: 100 at 0 only, straight down to 0 at 90 and 270. The mean is 25 cd.
    assert.ok(approx(flux([0, 90, 180, 270], [100, 0, 0, 0]), 157.08));
    assert.ok(approx(flux([0, 90, 180, 270, 360], [100, 0, 0, 0, 100]), 157.08));
  });
});

describe('light at a point comes from the side of the luminaire that faces it', () => {
  // Along its 0 degree plane this luminaire gives 2000 cd at every angle, and across it 200 cd. It hangs 10 ft up in the middle of 30 x 30 ft.
  const photometry = floorPhotometry({ vertAngles: [0, 90], horizAngles: [0, 90], candelaSets: [[2000, 2000], [200, 200]] });
  const room = { roomLengthFt: 30, roomWidthFt: 30, mountingHeightFt: 10, workplaneHeightFt: 0, numFixtures: 1, lumensPerFixture: 2000, llf: 1, fixturePositions: [{ x: 15, y: 15 }], photometry };
  const at = (result, x, y) => result.pointGrid.grid[Math.floor(y / 2) * 15 + Math.floor(x / 2)];

  it('interpolates around the luminaire and follows the direction that is entered', () => {
    // The point grid has 15 x 15 points, 2 ft apart, the middle one right under the luminaire.
    // E = I x H / (H² + d²)^1.5. At 10 ft along: 2000 x 10 / 200^1.5 = 7.071 fc. At 10 ft across: 0.7071 fc.
    // At 6 ft along and 6 ft across (45 degrees) the candelas are halfway, 1100: 1100 x 10 / 172^1.5 = 4.876 fc.
    const along = runLightingStudy({ ...room, planeZeroDeg: 0 });
    assert.ok(approx(at(along, 25, 15), 7.071, 0.001) && approx(at(along, 5, 15), 7.071, 0.001));
    assert.ok(approx(at(along, 15, 25), 0.7071, 0.0005) && approx(at(along, 15, 5), 0.7071, 0.0005));
    assert.ok(approx(at(along, 21, 21), 4.876, 0.001));
    const across = runLightingStudy({ ...room, planeZeroDeg: 90 });
    assert.ok(approx(at(across, 25, 15), 0.7071, 0.0005) && approx(at(across, 15, 25), 7.071, 0.001));
  });

  it('turns counterclockwise, seen from above with the length to the right', () => {
    const half = floorPhotometry({ vertAngles: [0, 90], horizAngles: [0, 90, 180], candelaSets: [[2000, 2000], [200, 200], [200, 200]] });
    const bright = deg => {
      const result = runLightingStudy({ ...room, photometry: half, planeZeroDeg: deg });
      return [[25, 15], [15, 25], [5, 15], [15, 5]].findIndex(([x, y]) => at(result, x, y) > 5);
    };
    assert.deepStrictEqual([0, 90, 180, 270, -90].map(bright), [0, 1, 2, 3, 3]);
  });

  it('holds a pass back until the direction is entered, and says so', () => {
    // 2000 cd along and 1000 cd across is bright enough everywhere, whichever way it hangs.
    const wide = { ...room, photometry: floorPhotometry({ vertAngles: [0, 90], horizAngles: [0, 90], candelaSets: [[2000, 2000], [1000, 1000]] }) };
    const unset = runLightingStudy(wide);
    assert.strictEqual(unset.egressCheck.status, 'incomplete');
    assert.strictEqual(unset.egressCheck.pass, false);
    assert.ok(unset.warnings.some(w => /direction of its 0° plane is not entered/.test(w)));
    assert.match(describeLighting(unset).headline, /are enough if the 0° plane of the luminaires points along the room/);
    assert.deepStrictEqual(describeLighting(unset).next.map(step => step.action), ['direction']);
    const set = runLightingStudy({ ...wide, planeZeroDeg: 0 });
    assert.deepStrictEqual(set.pointGrid, unset.pointGrid, 'a blank direction counts as 0');
    assert.strictEqual(egressStatus(set), 'pass');
    assert.strictEqual(describeLighting(set).status, 'pass');
    assert.deepStrictEqual(describeLighting(set).next, []);
  });

  it('says of a fail too that the direction is not entered', () => {
    const answer = describeLighting(runLightingStudy({ ...room, llf: 0.1 }));
    assert.strictEqual(answer.status, 'fail');
    assert.match(answer.meaning, /Its direction is not entered, so its 0° plane is taken along the room/);
    assert.deepStrictEqual(answer.next.map(step => step.action), ['direction', 'fixtures']);
    assert.doesNotMatch(describeLighting(runLightingStudy({ ...room, llf: 0.1, planeZeroDeg: 0 })).meaning, /direction/);
  });

  it('asks no direction of a luminaire that is the same all round', () => {
    const round = floorPhotometry({ vertAngles: [0, 90], horizAngles: [0, 90], candelaSets: [[2000, 2000], [2000, 2010]] });
    const result = runLightingStudy({ ...room, photometry: round });
    assert.strictEqual(egressStatus(result), 'pass');
    assert.ok(!result.warnings.some(w => /0° plane/.test(w)));
  });

  it('warns when the light differs left and right of the 0 degree plane', () => {
    // Which way round a file counts its angles is not said the same everywhere, and only here does it matter.
    const twisted = floorPhotometry({ vertAngles: [0, 90], horizAngles: [0, 90, 180, 270, 360], candelaSets: [900, 2000, 900, 600, 900].map(cd => [cd, cd]) });
    assert.strictEqual(sidesDiffer(twisted), true);
    assert.strictEqual(sidesDiffer(photometry), false);
    assert.ok(runLightingStudy({ ...room, photometry: twisted, planeZeroDeg: 0 }).warnings.some(w => /counterclockwise, seen from above/.test(w)));
  });

  it('gives the same grid from a project that has been saved and opened again', () => {
    const input = { ...room, planeZeroDeg: 30 };
    assert.deepStrictEqual(runLightingStudy(JSON.parse(JSON.stringify(input))).pointGrid, runLightingStudy(input).pointGrid);
  });
});

describe('a project saved with one side of the luminaire', () => {
  const inputs = { roomLengthFt: 30, roomWidthFt: 30, mountingHeightFt: 10, workplaneHeightFt: 0, numFixtures: 1, lumensPerFixture: 2000, llf: 1, fixturePositions: [{ x: 15, y: 15 }], vertAngles: [0, 90], candelas: { 0: 2000, 1: 2000 } };
  it('never shows the pass that was saved with it, and asks for the file', () => {
    const now = runLightingStudy(inputs);
    const old = JSON.parse(JSON.stringify({ ...now, warnings: [], egressCheck: { ...now.egressCheck, status: 'pass', pass: true }, _inputs: inputs }));
    assert.strictEqual(egressStatus(old), 'incomplete');
    const answer = describeLighting(old);
    assert.strictEqual(answer.status, 'warn');
    assert.match(answer.headline, /one side of the luminaire only, so it is not checked/);
    assert.deepStrictEqual(answer.next.map(step => step.label), ['Load the IES file']);
  });
  it('still shows a fail, and a new run on the old inputs is no pass either', () => {
    assert.strictEqual(egressStatus(runLightingStudy({ ...inputs, candelas: [20, 20] })), 'fail');
    const again = runLightingStudy(inputs);
    assert.strictEqual(again.egressCheck.status, 'incomplete');
    assert.ok(again.warnings.some(w => /Load the IES file again/.test(w)));
  });
});

describe('advice on a low CU', () => {
  it('says to hang the luminaires lower, not higher', () => {
    // RCR = 5 x height x (L + W) / (L x W): more height is a higher RCR, and the CU falls with it (see the CU table test above).
    const at = height => runLightingStudy({ roomLengthFt: 20, roomWidthFt: 10, mountingHeightFt: height, workplaneHeightFt: 0, numFixtures: 4, lumensPerFixture: 3000 });
    assert.ok(at(18).lumenMethod.cu < at(12).lumenMethod.cu);
    assert.ok(at(18).warnings.some(w => /Luminaires mounted lower, or lighter ceilings and walls, raise it/.test(w)));
    assert.ok(!at(18).warnings.some(w => /increasing/.test(w)));
  });
});
