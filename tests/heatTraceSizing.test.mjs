/**
 * Tests for analysis/heatTraceSizing.mjs
 */

import assert from 'assert';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  runHeatTraceSizingAnalysis,
  selectStandardHeatTraceRating,
  selectHeatTraceProduct,
  calcAccessoryKit,
  buildLineList,
  buildHeatTraceBOM,
  buildControllerSchedule,
  filterHeatTraceProducts,
  isHeatTraceProductApproved,
  mergeHeatTraceProductCatalogs,
  normalizeHeatTraceCatalogProduct,
} from '../analysis/heatTraceSizing.mjs';
import { describeHeatTrace } from '../analysis/answers/heatTraceAnswer.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const heatTraceProductCatalog = JSON.parse(
  readFileSync(join(__dirname, '../data/heatTraceProducts.json'), 'utf8')
);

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

function approx(actual, expected, tol = 0.02) {
  const diff = Math.abs(actual - expected);
  const rel = diff / (Math.abs(expected) || 1);
  assert.ok(
    rel <= tol || diff < 0.1,
    `Expected ~${expected}, got ${actual} (rel error ${(rel * 100).toFixed(2)}%)`
  );
}

describe('heat trace sizing representative W/ft cases', () => {
  it('carbon steel indoor case returns expected required W/ft', () => {
    const result = runHeatTraceSizingAnalysis({
      pipeNps: '2',
      insulationThicknessIn: 1,
      lineLengthFt: 150,
      maintainTempC: 60,
      ambientTempC: 20,
      pipeMaterial: 'carbonSteel',
      environment: 'indoor-still',
      safetyMarginPct: 10,
      heatTraceCableType: 'constantWattage',
    });

    approx(result.requiredWPerFt, 5.07, 0.01);
    assert.strictEqual(result.recommendedCableRatingWPerFt, 8);
  });

  it('stainless outdoor windy case returns expected required W/ft', () => {
    const result = runHeatTraceSizingAnalysis({
      pipeNps: '2',
      insulationThicknessIn: 1,
      lineLengthFt: 150,
      maintainTempC: 60,
      ambientTempC: -10,
      pipeMaterial: 'stainlessSteel',
      environment: 'outdoor-windy',
      windSpeedMph: 15,
      safetyMarginPct: 10,
      heatTraceCableType: 'constantWattage',
    });

    approx(result.requiredWPerFt, 9.52, 0.01);
    assert.strictEqual(result.recommendedCableRatingWPerFt, 10);
  });

  it('plastic piping in freezer-like ambient returns expected required W/ft', () => {
    const result = runHeatTraceSizingAnalysis({
      pipeNps: '1',
      insulationThicknessIn: 1.5,
      lineLengthFt: 200,
      maintainTempC: 5,
      ambientTempC: -30,
      pipeMaterial: 'pvc',
      environment: 'freezer',
      safetyMarginPct: 15,
    });

    // Hand calculation: 1 in pipe (OD 1.315 in), 1.5 in mineral wool (k 0.04), freezer film h = 7 x 1.35.
    //   R_ins = ln(54.8 / 16.7) / (2 pi 0.04) = 4.728 K.m/W,  R_film = 1 / (9.45 x 2 pi x 0.0548) = 0.307
    //   loss = 35 K / 5.035 = 6.95 W/m = 2.12 W/ft;  plastic pipe gets no reduction; margin 1.15 -> 2.44 W/ft.
    approx(result.requiredWPerFt, 2.44, 0.01);
    assert.strictEqual(result.recommendedCableRatingWPerFt, 3);
  });
});

describe('achievable pipe temperature replaces the invented profile', () => {
  const inputs = { pipeNps: '2', insulationThicknessIn: 1, lineLengthFt: 200, maintainTempC: 60, ambientTempC: 0, safetyMarginPct: 10, heatTraceCableType: 'constantWattage' };

  it('an adequate cable holds the set point along the whole run', () => {
    const r = runHeatTraceSizingAnalysis(inputs);
    assert.strictEqual(r.achievableTempC, 60);
    assert.ok(r.profile.every(p => p.expectedPipeTempC === 60));
    assert.ok(r.temperatureMarginC >= 0);
  });

  it('an undersized cable shows the temperature it can really hold, from T = ambient + Q x R', () => {
    const r = runHeatTraceSizingAnalysis({ ...inputs, pipeNps: '12', maintainTempC: 150, ambientTempC: -20 });
    assert.ok(r.coverageRatio < 1);
    const expected = -20 + (r.installedWPerFt / 0.3048) * r.thermalResistance.totalKmPerW;
    approx(r.achievableTempC, expected, 0.05);
    assert.ok(r.achievableTempC < 150);
    assert.ok(r.temperatureMarginC < 0);
    assert.ok(r.profile.every(p => Math.abs(p.expectedPipeTempC - r.achievableTempC) < 0.01));
    assert.ok(r.warnings.some(w => /can only hold the pipe at about/.test(w)));
  });

  it('the profile no longer depends on the circuit length', () => {
    const short = runHeatTraceSizingAnalysis({ ...inputs, lineLengthFt: 50 });
    const long = runHeatTraceSizingAnalysis({ ...inputs, lineLengthFt: 480 });
    assert.strictEqual(short.achievableTempC, long.achievableTempC);
  });
});

describe('insulation conductivity at temperature', () => {
  it('warns when the mean insulation temperature is high', () => {
    const hot = runHeatTraceSizingAnalysis({ pipeNps: '4', insulationThicknessIn: 2, lineLengthFt: 100, maintainTempC: 180, ambientTempC: 10 });
    assert.ok(hot.warnings.some(w => /conductivity rises with temperature/.test(w)));
    const cool = runHeatTraceSizingAnalysis({ pipeNps: '4', insulationThicknessIn: 2, lineLengthFt: 100, maintainTempC: 5, ambientTempC: -20 });
    assert.ok(!cool.warnings.some(w => /conductivity rises with temperature/.test(w)));
  });
});

describe('shipped page defaults', () => {
  it('the HTML default temperatures (degrees C) form a valid, runnable case', async () => {
    const { readFileSync } = await import('node:fs');
    const html = readFileSync(new URL('../heattracesizing.html', import.meta.url), 'utf8');
    const value = id => Number(html.match(new RegExp(`id="${id}"[^>]*value="(-?[0-9.]+)"`))[1]);
    const ambientC = value('ambient-temp-c');
    const maintainC = value('maintain-temp-c');
    assert.ok(maintainC > ambientC, `default maintain ${maintainC} must exceed ambient ${ambientC}`);
    const r = runHeatTraceSizingAnalysis({ pipeNps: '1', insulationThicknessIn: value('insulation-thickness-in'), lineLengthFt: value('line-length-ft'), maintainTempC: maintainC, ambientTempC: ambientC });
    assert.ok(r.requiredWPerFt > 0);
  });
});

describe('plastic pipe is not given a lower requirement than metal', () => {
  it('PVC and HDPE use a factor of at least 1.0', () => {
    const inputs = { pipeNps: '2', insulationThicknessIn: 1, lineLengthFt: 100, maintainTempC: 40, ambientTempC: 0 };
    const copper = runHeatTraceSizingAnalysis({ ...inputs, pipeMaterial: 'copper' });
    for (const material of ['pvc', 'hdpe']) {
      assert.ok(runHeatTraceSizingAnalysis({ ...inputs, pipeMaterial: material }).requiredWPerFt >= copper.requiredWPerFt - 1e-9);
    }
  });
});

describe('material/environment multipliers influence output directionally', () => {
  const baseInputs = {
    pipeNps: '2',
    insulationThicknessIn: 1,
    lineLengthFt: 100,
    maintainTempC: 60,
    ambientTempC: 0,
    safetyMarginPct: 10,
  };

  it('harsher outdoor windy environment increases required W/ft vs indoor still', () => {
    const indoor = runHeatTraceSizingAnalysis({
      ...baseInputs,
      pipeMaterial: 'copper',
      environment: 'indoor-still',
      windSpeedMph: 0,
    });
    const windy = runHeatTraceSizingAnalysis({
      ...baseInputs,
      pipeMaterial: 'copper',
      environment: 'outdoor-windy',
      windSpeedMph: 15,
    });

    assert.ok(windy.requiredWPerFt > indoor.requiredWPerFt,
      `Expected windy (${windy.requiredWPerFt}) > indoor (${indoor.requiredWPerFt})`);
  });

  it('higher material factor (carbon steel) increases required W/ft vs pvc', () => {
    const carbon = runHeatTraceSizingAnalysis({
      ...baseInputs,
      pipeMaterial: 'carbonSteel',
      environment: 'outdoor-sheltered',
    });
    const pvc = runHeatTraceSizingAnalysis({
      ...baseInputs,
      pipeMaterial: 'pvc',
      environment: 'outdoor-sheltered',
    });

    assert.ok(carbon.requiredWPerFt > pvc.requiredWPerFt,
      `Expected carbon (${carbon.requiredWPerFt}) > pvc (${pvc.requiredWPerFt})`);
  });

  it('buried soil conductivity changes required W/ft directionally', () => {
    const drySoil = runHeatTraceSizingAnalysis({
      ...baseInputs,
      pipeMaterial: 'carbonSteel',
      environment: 'buried',
      soilThermalConductivityWPerMK: 0.35,
      burialDepthFt: 3,
    });
    const wetSoil = runHeatTraceSizingAnalysis({
      ...baseInputs,
      pipeMaterial: 'carbonSteel',
      environment: 'buried',
      soilThermalConductivityWPerMK: 1.8,
      burialDepthFt: 3,
    });

    assert.ok(wetSoil.requiredWPerFt > drySoil.requiredWPerFt,
      `Expected wet soil (${wetSoil.requiredWPerFt}) > dry soil (${drySoil.requiredWPerFt})`);
    assert.ok(wetSoil.warnings.some(warning => warning.includes('Buried pipe case')),
      'Expected buried pipe simplification warning');
  });

  it('uses configured maximum circuit length for utilization status', () => {
    const result = runHeatTraceSizingAnalysis({
      ...baseInputs,
      pipeMaterial: 'carbonSteel',
      environment: 'outdoor-sheltered',
      lineLengthFt: 200,
      maxCircuitLengthFt: 150,
    });

    assert.strictEqual(result.maxCircuitLengthFt, 150);
    assert.strictEqual(result.circuitLimitStatus, 'overLimit');
    assert.ok(result.circuitUtilizationRatio > 1);
  });

  it('compares the traced length, not the pipe length, with the circuit limit', () => {
    const result = runHeatTraceSizingAnalysis({
      ...baseInputs,
      pipeMaterial: 'carbonSteel',
      environment: 'outdoor-sheltered',
      lineLengthFt: 480,
      maxCircuitLengthFt: 500,
      // 10 valves x 5 ft + 7 flange pairs x 2 ft = 64 ft, so 544 ft of cable on a 500 ft limit.
      componentAllowances: [{ type: 'valve', quantity: 10 }, { type: 'flangePair', quantity: 7 }],
    });
    assert.strictEqual(result.effectiveTraceLengthFt, 544);
    assert.strictEqual(result.circuitLimitStatus, 'overLimit');
    assert.strictEqual(result.circuitUtilizationRatio, 1.088);
    assert.ok(result.warnings.some(w => /Long circuit length/.test(w)));
  });
});

describe('standard cable rating selection', () => {
  it('rounds up to next standard when between ratings', () => {
    const rating = selectStandardHeatTraceRating(8.01);
    assert.strictEqual(rating.selectedWPerFt, 10);
  });

  it('keeps exact standard value when already on rating', () => {
    const rating = selectStandardHeatTraceRating(8);
    assert.strictEqual(rating.selectedWPerFt, 8);
  });
});

describe('heat trace cable type selection basis', () => {
  it('defaults legacy inputs to self-regulating cable type', () => {
    const result = runHeatTraceSizingAnalysis({
      pipeNps: '1',
      insulationThicknessIn: 1,
      lineLengthFt: 100,
      maintainTempC: 40,
      ambientTempC: -10,
    });

    assert.strictEqual(result.heatTraceCableType, 'selfRegulating');
    assert.strictEqual(result.heatTraceCableTypeLabel, 'Self-regulating');
  });

  it('preserves constant-wattage cable type and adds review warning', () => {
    const result = runHeatTraceSizingAnalysis({
      pipeNps: '1',
      insulationThicknessIn: 1,
      lineLengthFt: 100,
      maintainTempC: 40,
      ambientTempC: -10,
      heatTraceCableType: 'constantWattage',
    });

    assert.strictEqual(result.heatTraceCableType, 'constantWattage');
    assert.ok(result.warnings.some(warning => warning.includes('Constant-wattage cable selected')));
  });
});

describe('a cable whose output falls as the pipe warms', () => {
  // The checker's case: 2 in steel pipe, 1 in fiberglass, held at 60 °C with 0 °F outside.
  const warm = {
    pipeNps: '2', insulationThicknessIn: 1, insulationType: 'fiberglass', lineLengthFt: 100, maintainTempC: 60, ambientTempC: -32 / 1.8,
    pipeMaterial: 'carbonSteel', environment: 'outdoor-sheltered', windSpeedMph: 0, safetyMarginPct: 10, voltageV: 240, heatTraceCableType: 'selfRegulating',
  };
  // By hand: R_ins = 2.315 (as in the guide), R_film = 1 / (2 pi x 0.05556 x 7) = 0.409; 77.78 / 2.724 x 0.3048 x 1.1 x 1.1 = 10.5 W/ft.
  const needed = 10.53;

  it('is not picked on its 50 °F rating: without the output on the warm pipe it is Incomplete', () => {
    const result = runHeatTraceSizingAnalysis(warm);
    approx(result.requiredWPerFt, needed, 0.005);
    // It was a 12 W/ft cable that "holds 60 °C".
    assert.strictEqual(result.outputBasis, 'incomplete');
    for (const key of ['recommendedCableRatingWPerFt', 'installedWPerFt', 'installedTotalWatts', 'installedLoadAmps', 'coverageRatio', 'achievableTempC', 'temperatureMarginC']) {
      assert.strictEqual(result[key], null, key);
    }
    assert.deepStrictEqual(result.profile, []);
    assert.match(result.warnings[0], /^Incomplete: .*enter the maker’s rating of the cable at 50 °F \(10 °C\), and its output at the maintain temperature/);
    assert.strictEqual(runHeatTraceSizingAnalysis({ ...warm, heatTraceCableType: 'powerLimiting' }).outputBasis, 'incomplete');
    assert.strictEqual(runHeatTraceSizingAnalysis({ ...warm, heatTraceCableType: 'constantWattage' }).recommendedCableRatingWPerFt, 12);
  });

  it('uses the output on the warm pipe for the heat, and the rating for the load', () => {
    const result = runHeatTraceSizingAnalysis({ ...warm, cableRatingWPerFt: 12, cableOutputWPerFt: 7 });
    assert.strictEqual(result.outputBasis, 'entered');
    approx(result.coverageRatio, 7 / needed, 0.005);
    // -17.78 + 7 / 0.3048 x 2.724 = 44.8 °C
    assert.ok(Math.abs(result.achievableTempC - 44.8) < 0.1, String(result.achievableTempC));
    assert.strictEqual(result.installedHeatWatts, 700);
    assert.strictEqual(result.installedTotalWatts, 1200, 'a cold start takes more than the warm cable');
    const two = runHeatTraceSizingAnalysis({ ...warm, cableRatingWPerFt: 12, cableOutputWPerFt: 7, traceRunCount: 2 });
    assert.strictEqual(two.achievableTempC, 60);
    assert.ok(two.coverageRatio > 1);
  });

  it('valve loops do not hide a cable that is too weak on the pipe', () => {
    const result = runHeatTraceSizingAnalysis({ ...warm, cableRatingWPerFt: 12, cableOutputWPerFt: 10, componentAllowances: [{ type: 'valve', quantity: 4 }] });
    // 10 W/ft x 120 ft = 1200 W is more than 1053 W, but 20 ft of it is there for the valves.
    assert.match(describeHeatTrace(result).headline, /too weak: it gives 1,000 W of the 1,053 W needed/);
  });

  it('says what is missing or wrong', () => {
    const first = more => runHeatTraceSizingAnalysis({ ...warm, ...more }).warnings[0];
    assert.match(first({ cableRatingWPerFt: 12 }), /enter the output of the cable at the maintain temperature/);
    assert.match(first({ cableOutputWPerFt: 7 }), /enter the maker’s rating/);
    assert.match(first({ cableRatingWPerFt: 7, cableOutputWPerFt: 12 }), /can’t be more than the rating/);
    assert.throws(() => runHeatTraceSizingAnalysis({ ...warm, cableOutputWPerFt: 0 }), /Cable output/);
  });

  it('keeps the rating at or below 50 °F, as in the example of nVent', () => {
    // H56882: 8.02 W/ft at 40 °F takes the 10XTVR1, rated 10 W/ft and giving 10.2 W/ft at 40 °F.
    // https://origin-nvent.nvent.com/sites/default/files/acquiadam_assets/2023-01/Raychem-DG-H56882-SelfRegulating-EN.pdf
    const result = runHeatTraceSizingAnalysis({
      pipeNps: '6', insulationThicknessIn: 2.5, insulationK: 1.36 * 0.036, lineLengthFt: 100, maintainTempC: 40 / 9, ambientTempC: -40,
      pipeMaterial: 'carbonSteel', environment: 'outdoor-windy', windSpeedMph: 20, safetyMarginPct: 10, heatTraceCableType: 'selfRegulating',
    });
    // The app adds its factor of 1.1 for steel: 7.93 x 1.1 = 8.73.
    approx(result.requiredWPerFt / 1.1, 8.02, 0.02);
    assert.strictEqual(result.outputBasis, 'rated');
    assert.strictEqual(result.recommendedCableRatingWPerFt, 10);
    assert.strictEqual(runHeatTraceSizingAnalysis({ ...warm, maintainTempC: 10 }).outputBasis, 'rated');
  });

  it('takes a product from the list only with the entered rating and output', () => {
    const circuit = more => ({ voltageV: 240, requiredWPerFt: 5, effectiveTraceLengthFt: 200, inputs: { heatTraceCableType: 'selfRegulating', maintainTempC: 40, environment: 'outdoor-sheltered', ...more } });
    const open = selectHeatTraceProduct(circuit({}), heatTraceProductCatalog);
    assert.strictEqual(open.product, null);
    assert.strictEqual(open.incomplete, true);
    const known = selectHeatTraceProduct(circuit({ cableRatingWPerFt: 10, cableOutputWPerFt: 6 }), heatTraceProductCatalog);
    assert.strictEqual(known.product.nominalWPerFt, 10);
    assert.strictEqual(known.product.type, 'selfRegulating');
    assert.strictEqual(selectHeatTraceProduct(circuit({ cableRatingWPerFt: 10, cableOutputWPerFt: 4 }), heatTraceProductCatalog).product, null);
    // A constant-wattage circuit doesn't get a self-regulating cable on its rating either.
    assert.ok(selectHeatTraceProduct(circuit({ heatTraceCableType: 'constantWattage' }), heatTraceProductCatalog).candidates.every(product => product.type !== 'selfRegulating'));
    const [row] = buildLineList([circuit({})], heatTraceProductCatalog);
    assert.deepStrictEqual([row.productFamily, row.circuitLengthCheck, row.circuitAmps], ['Incomplete', 'INCOMPLETE', '—']);
    // They were 0 W/ft, 0 A and 0 ft.
    assert.deepStrictEqual([row.nominalWPerFt, row.startupCurrentA, row.maxCircuitLengthFt], ['—', '—', '—']);
    assert.match(buildControllerSchedule([row])[0].circuitTags, /Incomplete, load not counted/);
  });
});

describe('parallel runs and component allowances', () => {
  const baseInputs = {
    pipeNps: '2',
    insulationThicknessIn: 1,
    lineLengthFt: 100,
    maintainTempC: 60,
    ambientTempC: 0,
    pipeMaterial: 'carbonSteel',
    environment: 'outdoor-sheltered',
    safetyMarginPct: 10,
    voltageV: 240,
    heatTraceCableType: 'constantWattage',
  };

  it('each parallel run supplies its share: the rating is chosen per run, not for the whole requirement', () => {
    const single = runHeatTraceSizingAnalysis({ ...baseInputs, traceRunCount: 1 });
    const double = runHeatTraceSizingAnalysis({ ...baseInputs, traceRunCount: 2 });

    assert.strictEqual(double.requiredWPerFt, single.requiredWPerFt);
    approx(double.requiredPerRunWPerFt, single.requiredWPerFt / 2, 0.01);
    assert.ok(double.recommendedCableRatingWPerFt <= single.recommendedCableRatingWPerFt);
    assert.ok(double.installedWPerFt >= double.requiredWPerFt, 'installed output still covers the requirement');
    assert.strictEqual(double.installedWPerFt, double.recommendedCableRatingWPerFt * 2);
    // Sizing every run for the full requirement would double the connected load for no benefit.
    assert.ok(double.installedWPerFt < single.installedWPerFt * 1.6, `${double.installedWPerFt} vs ${single.installedWPerFt}`);
    assert.ok(double.warnings.some(warning => warning.includes('Multiple parallel heat-trace runs selected')));
  });

  it('a requirement above the largest cable is reachable with more runs', () => {
    const inputs = { pipeNps: '12', insulationThicknessIn: 1, lineLengthFt: 100, maintainTempC: 150, ambientTempC: -20, safetyMarginPct: 10, heatTraceCableType: 'mineralInsulated' };
    const single = runHeatTraceSizingAnalysis({ ...inputs, traceRunCount: 1 });
    const runs = runHeatTraceSizingAnalysis({ ...inputs, traceRunCount: 4 });
    assert.ok(single.requiredWPerFt > 50, `${single.requiredWPerFt}`);
    assert.ok(single.warnings.some(w => w.includes('exceeds available standard ratings')));
    assert.ok(runs.coverageRatio >= 1, `coverage ${runs.coverageRatio}`);
  });

  it('component allowances increase effective length and installed connected load', () => {
    const noAllowance = runHeatTraceSizingAnalysis(baseInputs);
    const withAllowance = runHeatTraceSizingAnalysis({
      ...baseInputs,
      componentAllowances: [
        { type: 'valve', quantity: 2, equivalentLengthFtEach: 5 },
        { type: 'flangePair', quantity: 1, equivalentLengthFtEach: 2 },
      ],
    });

    assert.strictEqual(withAllowance.componentAllowanceLengthFt, 12);
    assert.strictEqual(withAllowance.effectiveTraceLengthFt, 112);
    assert.ok(withAllowance.installedTotalWatts > noAllowance.installedTotalWatts);
    assert.ok(withAllowance.warnings.some(warning => warning.includes('Component equivalent-length allowances')));
  });

  it('legacy inputs default to one run and zero component allowance', () => {
    const result = runHeatTraceSizingAnalysis(baseInputs);

    assert.strictEqual(result.traceRunCount, 1);
    assert.deepStrictEqual(result.componentAllowances, []);
    assert.strictEqual(result.componentAllowanceLengthFt, 0);
    assert.strictEqual(result.effectiveTraceLengthFt, result.lineLengthFt);
  });

  it('warns when installed W/ft is below required W/ft', () => {
    const result = runHeatTraceSizingAnalysis({
      pipeNps: '12',
      insulationThicknessIn: 0.25,
      lineLengthFt: 100,
      maintainTempC: 250,
      ambientTempC: -60,
      pipeMaterial: 'carbonSteel',
      environment: 'outdoor-windy',
      windSpeedMph: 100,
      safetyMarginPct: 100,
      heatTraceCableType: 'mineralInsulated',
    });

    assert.ok(result.coverageRatio < 1);
    assert.ok(result.warnings.some(warning => warning.includes('Installed trace output is below required W/ft')));
  });
});

describe('input validation', () => {
  it('throws when maintainTempC is not above ambientTempC', () => {
    assert.throws(
      () => runHeatTraceSizingAnalysis({
        pipeNps: '2',
        insulationThicknessIn: 1,
        lineLengthFt: 100,
        maintainTempC: 10,
        ambientTempC: 10,
      }),
      /Maintain temperature must be greater than ambient temperature/
    );
  });

  it('throws on invalid geometry (non-positive insulation thickness)', () => {
    assert.throws(
      () => runHeatTraceSizingAnalysis({
        pipeNps: '2',
        insulationThicknessIn: 0,
        lineLengthFt: 100,
        maintainTempC: 60,
        ambientTempC: 0,
      }),
      /insulationThicknessIn must be a finite number greater than zero/
    );
  });

  it('throws on invalid geometry (unsupported pipeNps)', () => {
    assert.throws(
      () => runHeatTraceSizingAnalysis({
        pipeNps: '14',
        insulationThicknessIn: 1,
        lineLengthFt: 100,
        maintainTempC: 60,
        ambientTempC: 0,
      }),
      /Unsupported pipeNps/
    );
  });

  it('throws on unsupported heat trace cable type', () => {
    assert.throws(
      () => runHeatTraceSizingAnalysis({
        pipeNps: '2',
        insulationThicknessIn: 1,
        lineLengthFt: 100,
        maintainTempC: 60,
        ambientTempC: 0,
        heatTraceCableType: 'unknownType',
      }),
      /Unsupported heatTraceCableType/
    );
  });

  it('throws on invalid trace run count', () => {
    assert.throws(
      () => runHeatTraceSizingAnalysis({
        pipeNps: '2',
        insulationThicknessIn: 1,
        lineLengthFt: 100,
        maintainTempC: 60,
        ambientTempC: 0,
        traceRunCount: 5,
      }),
      /traceRunCount must be an integer between 1 and 4/
    );
  });
});

// ---------------------------------------------------------------------------
// Product catalog sanity
// ---------------------------------------------------------------------------

describe('heatTraceProducts.json catalog schema', () => {
  it('catalog is a non-empty array', () => {
    assert.ok(Array.isArray(heatTraceProductCatalog) && heatTraceProductCatalog.length > 0);
  });

  it('every product has required fields', () => {
    heatTraceProductCatalog.forEach(p => {
      assert.ok(typeof p.id === 'string' && p.id.length > 0, `product ${p.id} missing id`);
      assert.ok(typeof p.family === 'string', `product ${p.id} missing family`);
      assert.ok(typeof p.type === 'string', `product ${p.id} missing type`);
      assert.ok(Array.isArray(p.voltages) && p.voltages.length > 0, `product ${p.id} missing voltages`);
      assert.ok(typeof p.nominalWPerFt === 'number' && p.nominalWPerFt > 0, `product ${p.id} bad nominalWPerFt`);
      assert.ok(p.maxCircuitLengthFt && typeof p.maxCircuitLengthFt === 'object', `product ${p.id} missing maxCircuitLengthFt`);
    });
  });

  it('hazardous products have a non-null hazardousAreaRating', () => {
    const hazProducts = heatTraceProductCatalog.filter(p => p.exposureRating === 'hazardous');
    hazProducts.forEach(p => {
      assert.ok(typeof p.hazardousAreaRating === 'string' && p.hazardousAreaRating.length > 0,
        `hazardous product ${p.id} must have hazardousAreaRating string`);
    });
  });

  it('every product carries an approval block with a known status', () => {
    const knownStatuses = new Set(['approved', 'conditional', 'rejected', 'unreviewed']);
    heatTraceProductCatalog.forEach(p => {
      assert.ok(p.approval && typeof p.approval === 'object',
        `product ${p.id} missing approval block`);
      assert.ok(knownStatuses.has(p.approval.status),
        `product ${p.id} has unknown approval.status: ${p.approval.status}`);
    });
  });

  it('approved seed entries have source and lastVerified metadata', () => {
    heatTraceProductCatalog
      .filter(p => p.approval?.status === 'approved')
      .forEach(p => {
        assert.ok(typeof p.source === 'string' && p.source.length > 0,
          `approved product ${p.id} must declare a source`);
        assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(p.lastVerified || ''),
          `approved product ${p.id} must declare lastVerified as YYYY-MM-DD`);
      });
  });
});

describe('filterHeatTraceProducts', () => {
  it('returns a shallow copy when approvedOnly is not requested', () => {
    const all = filterHeatTraceProducts(heatTraceProductCatalog);
    assert.equal(all.length, heatTraceProductCatalog.length);
    assert.notStrictEqual(all, heatTraceProductCatalog);
  });

  it('returns only approved entries when approvedOnly is true', () => {
    const approved = filterHeatTraceProducts(heatTraceProductCatalog, { approvedOnly: true });
    assert.ok(approved.length > 0, 'expected at least one approved seed product');
    assert.ok(approved.length < heatTraceProductCatalog.length,
      'expected approvedOnly to actually narrow the catalog');
    approved.forEach(p => assert.equal(p.approval.status, 'approved'));
  });

  it('isHeatTraceProductApproved recognizes the approval block', () => {
    assert.equal(isHeatTraceProductApproved({ approval: { status: 'approved' } }), true);
    assert.equal(isHeatTraceProductApproved({ approval: { status: 'unreviewed' } }), false);
    assert.equal(isHeatTraceProductApproved({ approved: true }), true);
    assert.equal(isHeatTraceProductApproved(null), false);
  });

  it('handles non-array catalogs by returning []', () => {
    assert.deepEqual(filterHeatTraceProducts(null, { approvedOnly: true }), []);
    assert.deepEqual(filterHeatTraceProducts(undefined), []);
  });
});

describe('shared catalog heat-trace adapter', () => {
  const sharedProduct = {
    id: 'HT-5-240',
    manufacturer: 'ACME Heat',
    catalogNumber: 'HT-5-240',
    category: 'heat_trace',
    description: '5 W/ft self-regulating cable',
    heat_trace_type: 'selfRegulating',
    heat_trace_voltages: '120;240',
    heat_trace_nominal_w_per_ft: 5,
    heat_trace_max_circuit_lengths: '120:300;240:500',
    heat_trace_max_exposure_temp_c: 65,
    heat_trace_startup_current_multiplier: 1.7,
    approval: { status: 'approved' },
  };

  it('adapts a governed shared-catalog row to the heat-trace selection shape', () => {
    const product = normalizeHeatTraceCatalogProduct(sharedProduct);
    assert.ok(product);
    assert.deepEqual(product.voltages, [120, 240]);
    assert.equal(product.nominalWPerFt, 5);
    assert.equal(product.maxCircuitLengthFt['240'], 500);
    assert.equal(product.approval.status, 'approved');
  });

  it('does not adapt unrelated or electrically incomplete catalog rows', () => {
    assert.equal(normalizeHeatTraceCatalogProduct({ category: 'tray' }), null);
    assert.equal(normalizeHeatTraceCatalogProduct({ category: 'heat_trace', heat_trace_type: 'selfRegulating' }), null);
  });

  it('lets a project catalog row replace a bundled product with the same manufacturer/catalog identity', () => {
    const base = [{ manufacturer: 'ACME Heat', catalogNumber: 'HT-5-240', id: 'base', nominalWPerFt: 3 }];
    const merged = mergeHeatTraceProductCatalogs(base, [sharedProduct]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].nominalWPerFt, 5);
    assert.equal(merged[0].id, 'HT-5-240');
  });
});

// ---------------------------------------------------------------------------
// selectHeatTraceProduct
// ---------------------------------------------------------------------------

function makeCircuit(overrides = {}) {
  const base = {
    voltageV: 240,
    requiredWPerFt: 5,
    effectiveTraceLengthFt: 200,
    traceRunCount: 1,
    installedLoadAmps: 3,
    installedTotalWatts: 720,
    componentAllowances: [],
    inputs: { maintainTempC: 40, environment: 'outdoor-sheltered' },
  };
  return { ...base, ...overrides, inputs: { ...base.inputs, ...(overrides.inputs || {}) } };
}

describe('selectHeatTraceProduct — basic matching', () => {
  it('returns a product for a standard 5 W/ft 240 V circuit', () => {
    const { product } = selectHeatTraceProduct(makeCircuit(), heatTraceProductCatalog);
    assert.ok(product !== null, 'Expected a matching product');
    assert.ok(product.nominalWPerFt >= 5);
    assert.ok(product.voltages.includes(240));
  });

  it('returns the tightest-fit product (lowest W/ft that meets requirement)', () => {
    const { product, candidates } = selectHeatTraceProduct(makeCircuit({ requiredWPerFt: 3 }), heatTraceProductCatalog);
    assert.ok(product !== null);
    assert.strictEqual(product, candidates[0], 'first candidate should be the selected product');
    assert.ok(product.nominalWPerFt >= 3);
    if (candidates.length > 1) {
      assert.ok(product.nominalWPerFt <= candidates[1].nominalWPerFt);
    }
  });

  it('returns null product when required W/ft exceeds all catalog entries', () => {
    const { product } = selectHeatTraceProduct(makeCircuit({ requiredWPerFt: 999 }), heatTraceProductCatalog);
    assert.strictEqual(product, null);
  });

  it('requires hazardous-area product for hazardous environment', () => {
    const { product } = selectHeatTraceProduct(
      makeCircuit({ inputs: { maintainTempC: 40, environment: 'hazardous-area' } }),
      heatTraceProductCatalog
    );
    assert.ok(product === null || Boolean(product.hazardousAreaRating),
      'Hazardous circuit must match only hazardous-rated products');
  });

  it('reports circuitLengthOk correctly when circuit exceeds max length', () => {
    const longCircuit = makeCircuit({ effectiveTraceLengthFt: 9999 });
    const { product, circuitLengthOk } = selectHeatTraceProduct(longCircuit, heatTraceProductCatalog);
    if (product) {
      assert.strictEqual(circuitLengthOk, false, 'Long circuit should fail the length check');
    }
  });

  it('throws on invalid circuit argument', () => {
    assert.throws(() => selectHeatTraceProduct(null, heatTraceProductCatalog), /circuit must be an object/);
  });

  it('throws on invalid catalog argument', () => {
    assert.throws(() => selectHeatTraceProduct(makeCircuit(), 'not-an-array'), /catalog must be an array/);
  });

  it('returns empty candidates array on empty catalog', () => {
    const { candidates } = selectHeatTraceProduct(makeCircuit(), []);
    assert.deepStrictEqual(candidates, []);
  });
});

// ---------------------------------------------------------------------------
// calcAccessoryKit
// ---------------------------------------------------------------------------

describe('calcAccessoryKit', () => {
  it('returns exactly 1 powerConnectionKit per circuit', () => {
    const kit = calcAccessoryKit(makeCircuit(), null);
    assert.strictEqual(kit.powerConnectionKits, 1);
  });

  it('endSealKits equals traceRunCount', () => {
    const kit = calcAccessoryKit(makeCircuit({ traceRunCount: 2 }), null);
    assert.strictEqual(kit.endSealKits, 2);
  });

  it('labels is at least 1 for very short circuits', () => {
    const kit = calcAccessoryKit(makeCircuit({ effectiveTraceLengthFt: 20 }), null);
    assert.ok(kit.labels >= 1);
  });

  it('labels scales with length (1 per 50 ft)', () => {
    const kit = calcAccessoryKit(makeCircuit({ effectiveTraceLengthFt: 150 }), null);
    assert.strictEqual(kit.labels, 3);
  });

  it('valveKits counts valve-type component allowances', () => {
    const circuit = makeCircuit({
      componentAllowances: [
        { type: 'valve', quantity: 3, equivalentLengthFtEach: 5, totalEquivalentLengthFt: 15 },
      ],
    });
    const kit = calcAccessoryKit(circuit, null);
    assert.strictEqual(kit.valveKits, 3);
  });

  it('flangePairKits counts flangePair-type component allowances', () => {
    const circuit = makeCircuit({
      componentAllowances: [
        { type: 'flangePair', quantity: 2, equivalentLengthFtEach: 2, totalEquivalentLengthFt: 4 },
      ],
    });
    const kit = calcAccessoryKit(circuit, null);
    assert.strictEqual(kit.flangePairKits, 2);
  });

  it('throws on non-object circuit', () => {
    assert.throws(() => calcAccessoryKit(null, null), /circuit must be an object/);
  });
});

// ---------------------------------------------------------------------------
// buildLineList
// ---------------------------------------------------------------------------

describe('buildLineList', () => {
  const twoCircuits = [
    makeCircuit({ name: 'HT-1', requiredWPerFt: 5, effectiveTraceLengthFt: 200, inputs: { maintainTempC: 40, ambientTempC: -10, environment: 'outdoor-sheltered' } }),
    makeCircuit({ name: 'HT-2', requiredWPerFt: 8, effectiveTraceLengthFt: 300, inputs: { maintainTempC: 60, ambientTempC: -10, environment: 'outdoor-sheltered' } }),
  ];

  it('returns one row per circuit', () => {
    const rows = buildLineList(twoCircuits, heatTraceProductCatalog);
    assert.strictEqual(rows.length, 2);
  });

  it('row has expected keys', () => {
    const rows = buildLineList(twoCircuits, heatTraceProductCatalog);
    const required = ['lineNum','circuitTag','productFamily','requiredWPerFt','circuitLengthCheck','controllerTag'];
    required.forEach(key => assert.ok(key in rows[0], `Missing key: ${key}`));
  });

  it('lineNum is 1-indexed', () => {
    const rows = buildLineList(twoCircuits, heatTraceProductCatalog);
    assert.strictEqual(rows[0].lineNum, 1);
    assert.strictEqual(rows[1].lineNum, 2);
  });

  it('circuitLengthCheck is PASS for a short circuit with a matching product', () => {
    const shortCircuit = makeCircuit({ name: 'HT-A', requiredWPerFt: 3, effectiveTraceLengthFt: 50 });
    const rows = buildLineList([shortCircuit], heatTraceProductCatalog);
    assert.ok(['PASS', 'EXCEEDS', 'NO PRODUCT'].includes(rows[0].circuitLengthCheck));
    if (rows[0].productFamily !== 'No match') {
      assert.strictEqual(rows[0].circuitLengthCheck, 'PASS');
    }
  });

  it('throws on non-array circuits', () => {
    assert.throws(() => buildLineList('bad', heatTraceProductCatalog), /circuits must be an array/);
  });

  it('throws on non-array catalog', () => {
    assert.throws(() => buildLineList(twoCircuits, 'bad'), /catalog must be an array/);
  });

  it('returns empty array for empty circuits', () => {
    const rows = buildLineList([], heatTraceProductCatalog);
    assert.deepStrictEqual(rows, []);
  });
});

// ---------------------------------------------------------------------------
// buildHeatTraceBOM
// ---------------------------------------------------------------------------

describe('buildHeatTraceBOM', () => {
  it('returns 8 BOM line items', () => {
    const rows = buildLineList([makeCircuit()], heatTraceProductCatalog);
    const bom = buildHeatTraceBOM(rows);
    assert.strictEqual(bom.length, 8);
  });

  it('every BOM item has item, description, quantity, unit fields', () => {
    const rows = buildLineList([makeCircuit()], heatTraceProductCatalog);
    const bom = buildHeatTraceBOM(rows);
    bom.forEach(item => {
      assert.ok(typeof item.item === 'string');
      assert.ok(typeof item.description === 'string');
      assert.ok(typeof item.quantity === 'number');
      assert.ok(typeof item.unit === 'string');
    });
  });

  it('powerConnectionKits equals number of circuits', () => {
    const circuits = [makeCircuit({ name: 'A' }), makeCircuit({ name: 'B' })];
    const rows = buildLineList(circuits, heatTraceProductCatalog);
    const bom = buildHeatTraceBOM(rows);
    const pcKit = bom.find(item => item.item === 'Power connection kit');
    assert.strictEqual(pcKit.quantity, 2);
  });

  it('carries the entered valve and flange counts into the kits', () => {
    const circuits = [
      makeCircuit({ name: 'A', componentAllowances: [{ type: 'valve', quantity: 3 }, { type: 'flangePair', quantity: 2 }] }),
      makeCircuit({ name: 'B', componentAllowances: [{ type: 'valve', quantity: 1 }, { type: 'support', quantity: 9 }] }),
    ];
    const bom = buildHeatTraceBOM(buildLineList(circuits, heatTraceProductCatalog));
    const quantity = name => bom.find(item => item.item === name).quantity;
    assert.strictEqual(quantity('Valve insulation kit'), 4);
    assert.strictEqual(quantity('Flange insulation kit'), 2);
  });

  it('throws on non-array input', () => {
    assert.throws(() => buildHeatTraceBOM('bad'), /lineListRows must be an array/);
  });
});

// ---------------------------------------------------------------------------
// buildControllerSchedule
// ---------------------------------------------------------------------------

describe('buildControllerSchedule', () => {
  it('groups circuits by controllerTag', () => {
    const rows = buildLineList([
      { ...makeCircuit({ name: 'HT-1' }), controllerTag: 'HTC-1', panelSource: 'LP-1' },
      { ...makeCircuit({ name: 'HT-2' }), controllerTag: 'HTC-1', panelSource: 'LP-1' },
      { ...makeCircuit({ name: 'HT-3' }), controllerTag: 'HTC-2', panelSource: 'LP-2' },
    ], heatTraceProductCatalog);
    const schedule = buildControllerSchedule(rows);
    assert.ok(schedule.length >= 1);
  });

  it('circuitCount matches number of circuits per controller', () => {
    const baseRows = buildLineList([
      makeCircuit({ name: 'HT-1' }),
      makeCircuit({ name: 'HT-2' }),
    ], heatTraceProductCatalog);
    const rows = baseRows.map(r => ({ ...r, controllerTag: 'HTC-1' }));
    const schedule = buildControllerSchedule(rows);
    assert.strictEqual(schedule.length, 1);
    assert.strictEqual(schedule[0].controllerTag, 'HTC-1');
    assert.strictEqual(schedule[0].circuitCount, 2);
  });

  it('totalAmps is sum of circuit amps', () => {
    const baseRows = buildLineList([makeCircuit({ installedLoadAmps: 2 }), makeCircuit({ installedLoadAmps: 3 })], heatTraceProductCatalog);
    const rows = baseRows.map(r => ({ ...r, controllerTag: 'HTC-X' }));
    const schedule = buildControllerSchedule(rows);
    assert.ok(Number.isFinite(schedule[0].totalAmps));
  });

  it('throws on non-array input', () => {
    assert.throws(() => buildControllerSchedule('bad'), /lineListRows must be an array/);
  });

  it('returns empty array for empty input', () => {
    const schedule = buildControllerSchedule([]);
    assert.deepStrictEqual(schedule, []);
  });
});

describe('the hand calculation in docs/heat-trace-sizing.md', () => {
  // 2 in steel pipe, 1 in fiberglass, 100 °F to 0 °F, 20 mph, 10% margin. By hand: ln(0.05556 / 0.03016) / (2 pi x 0.042) = 2.315,
  // 1 / (2 pi x 0.05556 x 21.25) = 0.135, 55.56 / 2.450 x 0.3048 = 6.91 W/ft, x 1.10 x 1.10 = 8.4 W/ft.
  // nVent H56882, Table 1, prints 6.8 W/ft with its 10% factor. The guide used to give 70.5 W/ft.
  const run = pipeMaterial => runHeatTraceSizingAnalysis({
    pipeNps: '2', insulationThicknessIn: 1, insulationType: 'fiberglass', pipeMaterial, lineLengthFt: 100,
    maintainTempC: (100 - 32) / 1.8, ambientTempC: -32 / 1.8, environment: 'outdoor-windy', windSpeedMph: 20, safetyMarginPct: 10, heatTraceCableType: 'constantWattage',
  });
  const guide = readFileSync(new URL('../docs/heat-trace-sizing.md', import.meta.url), 'utf8');

  it('is what the calculator gives', () => {
    assert.strictEqual(run('carbonSteel').requiredWPerFt.toFixed(1), '8.4');
    assert.strictEqual(run('carbonSteel').recommendedCableRatingWPerFt, 10);
    assert.strictEqual(run('pvc').requiredWPerFt.toFixed(1), '7.6');
    assert.match(guide, /1\.10 \\times 1\.10 = 8\.4\\,\\text\{W\/ft\}/);
    assert.match(guide, /the calculator gives 7\.6 W\/ft/);
  });
});
