/**
 * The quick forms of Short Circuit and Arc Flash. The same network is drawn on the One-Line the way the page stores
 * it (library symbols, a Cable Schedule row on the wire) and run through the project studies: both must agree. The hand
 * calculations below don't use the app at all.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { place, placeBus, placeTransformer, placeUtility } from './helpers/oneLinePlacementFixture.mjs';
import {
  EQUIPMENT_CLASSES, QUICK_EXAMPLE, TRANSFORMER_CONNECTIONS, faultAlongPath, impedanceShares, quickAssumptions, runQuickShortCircuit,
} from '../analysis/quickNetwork.mjs';
import { energyAgainstTime, longestTimeFor, runQuickArcFlash } from '../analysis/quickArcFlash.mjs';
import { runArcFlash } from '../analysis/arcFlash.mjs';
import { withinModelRange } from '../analysis/ieee1584.mjs';
import { runShortCircuitStudy } from '../studies/shortCircuit.js';
import * as dataStore from '../dataStore.mjs';

const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} instead of ${expected}`);

/** Draws a typed network on the project's One-Line, with its cable as a row of the Cable Schedule. */
function drawInProject(input, { arc = false, deviceId = '' } = {}) {
  const kv = input.hasTransformer ? input.xfmrSecondaryV / 1000 : input.supplyKv;
  const connection = TRANSFORMER_CONNECTIONS.find(item => item.value === (input.xfmrConnection || 'delta-wye'));
  const mva = input.supplyUnit === 'kA' ? Math.sqrt(3) * input.supplyKv * input.supplyLevel : input.supplyLevel;
  const beforeBus = deviceId ? 'CB-1' : 'SWBD-1';
  const wire = { target: beforeBus, sourcePort: input.hasTransformer ? 1 : 0, targetPort: 0, ...(input.hasCable ? { cableTag: 'CBL-1' } : {}) };
  const components = [
    input.hasTransformer ? placeUtility('UTIL', input.supplyKv, mva, ['XFMR-1'], { xr_ratio: input.supplyXr ?? '' }) : placeUtility('UTIL', kv, mva, [wire], { xr_ratio: input.supplyXr ?? '' }),
    ...(input.hasTransformer ? [placeTransformer('XFMR-1', { kva: input.xfmrKva, z: input.xfmrZ, xr: input.xfmrXr ?? '', primaryKV: input.supplyKv, secondaryKV: kv }, null, {
      primary_connection: connection.primary, secondary_connection: connection.secondary,
    })] : []),
    ...(deviceId ? [{ id: 'CB-1', type: 'breaker', subtype: 'lv_cb', label: 'CB-1', tccId: deviceId, baseKV: kv, kV: kv, prefault_voltage: kv, voltage: kv * 1000, connections: [{ target: 'SWBD-1', sourcePort: 1, targetPort: 0 }] }] : []),
    placeBus('SWBD-1', kv, input.motorHp ? ['M-1'] : [], arc ? {
      gap: input.gapMm, working_distance: input.workingDistanceMm, electrode_config: input.electrodes, enclosure: 'box',
      enclosure_height: input.heightMm, enclosure_width: input.widthMm, enclosure_depth: input.depthMm, ...(deviceId ? {} : { clearing_time: input.clearingTimeS }),
    } : {}),
    // A drawn motor states its efficiency and power factor. These are the ones the quick form names.
    ...(input.motorHp ? [place('motor_load', 'M-1', { hp: input.motorHp, volts: kv * 1000, voltage: kv * 1000, baseKV: kv, kV: kv, prefault_voltage: kv, efficiency: 90, pf: 0.85, lr_current_pu: 6 })] : []),
  ];
  if (input.hasTransformer) components[1].connections = [wire];
  dataStore.setOneLine({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components, connections: [] }] });
  dataStore.setCables(input.hasCable ? [{
    tag: 'CBL-1', cable_tag: 'CBL-1', conductor_size: input.cableSize, conductor_material: input.cableMaterial, conduit_material: input.cableRaceway,
    parallel_count: input.cableSets || 1, length: input.cableLengthFt, from_tag: 'XFMR-1', to_tag: 'SWBD-1',
  }] : []);
}

const CASES = {
  'the example': {},
  'supply in kA, no transformer': { supplyKv: 0.48, supplyUnit: 'kA', supplyLevel: 42, hasTransformer: false },
  'no cable, X/R left blank': { hasCable: false, supplyXr: null, xfmrXr: null },
  'aluminum in steel, one set': { cableSize: '4/0 AWG', cableMaterial: 'aluminum', cableRaceway: 'Steel', cableSets: 1, cableLengthFt: 350, xfmrKva: 500, xfmrZ: 4.5, xfmrSecondaryV: 208 },
  'motors on the bus': { motorHp: 400 },
  'medium voltage': { supplyKv: 69, supplyLevel: 1500, xfmrKva: 10000, xfmrZ: 8, xfmrXr: 15, xfmrSecondaryV: 13800, cableLengthFt: 900, cableSets: 2 },
  'not grounded': { xfmrConnection: 'delta-wye-open' },
  'delta to delta': { xfmrConnection: 'delta-delta', motorHp: 100 },
  'both wye': { xfmrConnection: 'wye-wye' },
};

describe('quick short circuit', () => {
  it('gives the hand calculation', () => {
    // 500 MVA at 13.8 kV, 1500 kVA with 5.75%, 480 V, X/R 10 for both, so the two impedances add up as numbers.
    // Supply 0.48² / 500 = 0.0004608 ohm. Transformer 0.0575 x 0.48² / 1.5 = 0.008832 ohm. Together 0.0092928 ohm.
    // 1.05 x 480 V / √3 / 0.0092928 ohm = 31,313 A, with the 105% voltage of the ANSI study.
    const first = runQuickShortCircuit({ ...QUICK_EXAMPLE, xfmrXr: 10, hasCable: false });
    near(first.bus.threePhaseKA, 31.31, 0.01, 'kA without a cable');

    // With X/R 6 for the transformer: R = 0.008832 / √37 = 0.0014520, X = 6 R = 0.0087119.
    // Supply R = 0.0004608 / √101 = 0.0000459, X = 0.0004585.
    // 100 ft of 500 kcmil copper in PVC, NEC Table 9: 0.027 and 0.039 ohm per 1000 ft, in 4 sets 0.000675 and 0.000975.
    // R at 20 °C for the maximum current: 0.000675 / (1 + 0.004 x 55) = 0.0005533.
    // R = 0.0020512, X = 0.0101454, Z = 0.0103507 ohm. 1.05 x 277.128 / 0.0103507 = 28,113 A.
    // X/R = 4.946. Peak = 28.113 x √2 x (1 + e^(-π / 4.946)) = 60.8 kA.
    const { bus, results } = runQuickShortCircuit(QUICK_EXAMPLE);
    near(bus.threePhaseKA, 28.11, 0.01, 'kA with a cable');
    near(bus.asymXR, 4.95, 0.01, 'X/R');
    near(bus.asymKA, 60.8, 0.05, 'peak');
    // Supply alone: 1.05 x 500 / (√3 x 13.8) = 21.96 kA.
    assert.deepEqual(faultAlongPath(results, QUICK_EXAMPLE).map(point => [point.key, point.kA]), [['supply', 21.96], ['transformer', 31.32], ['bus', 28.11]]);
    // Share of the transformer along Z: (0.0014520 x 0.0020512 + 0.0087119 x 0.0101454) / 0.0103507² = 0.8528.
    const shares = impedanceShares(bus);
    near(shares.find(part => part.type === 'transformer').share, 0.8528, 0.0002, 'share of the transformer');
    near(shares.reduce((sum, part) => sum + part.share, 0), 1, 1e-12, 'all shares');
  });

  for (const [name, change] of Object.entries(CASES)) {
    it(`agrees with the project study: ${name}`, async () => {
      const input = { ...QUICK_EXAMPLE, ...change };
      drawInProject(input);
      for (const method of ['ANSI', 'IEC']) {
        const project = (await runShortCircuitStudy({ method }))['SWBD-1'];
        const { bus, problems } = runQuickShortCircuit(input, { method });
        assert.deepEqual(problems, []);
        assert.ok(project.threePhaseKA > 0, 'the drawn network was solved');
        for (const key of ['prefaultKV', 'threePhaseKA', 'lineToGroundKA', 'lineToLineKA', 'doubleLineGroundKA', 'asymKA', 'ip', 'Ib', 'Ith', 'kappa']) {
          assert.deepEqual(bus[key], project[key], `${method} ${key}`);
        }
      }
    });
  }

  it('says what is missing and never guesses', () => {
    const { problems, bus } = runQuickShortCircuit({ hasTransformer: true, hasCable: true, cableSets: 1 });
    assert.equal(bus, null);
    assert.deepEqual(problems.map(problem => problem.field), ['supplyKv', 'supplyLevel', 'xfmrKva', 'xfmrZ', 'xfmrSecondaryV', 'cableSize', 'cableLengthFt']);
    assert.deepEqual(runQuickShortCircuit({ ...QUICK_EXAMPLE, xfmrSecondaryV: 0.48 }).problems.map(problem => problem.message), ['The voltage on the load side is in volts, such as 480.']);
    assert.deepEqual(runQuickShortCircuit({ ...QUICK_EXAMPLE, cableSize: '#14 AWG', cableMaterial: 'aluminum' }).problems.map(problem => problem.field), ['cableSize']);
    assert.match(quickAssumptions({ ...QUICK_EXAMPLE, xfmrXr: null }).join(' '), /105% of normal.*X\/R ratio of the transformer is taken as 10\..*No running motors/);
  });

  it('leaves the project alone', async () => {
    drawInProject(QUICK_EXAMPLE);
    dataStore.setStudies({ shortCircuit: { kept: { threePhaseKA: 1 } }, arcFlash: { kept: { incidentEnergy: 1 } } });
    const before = JSON.stringify([dataStore.getStudies(), dataStore.getOneLine(), dataStore.getCables()]);
    runQuickShortCircuit(QUICK_EXAMPLE);
    await runQuickArcFlash(QUICK_EXAMPLE);
    assert.equal(JSON.stringify([dataStore.getStudies(), dataStore.getOneLine(), dataStore.getCables()]), before);
  });
});

describe('quick arc flash', () => {
  it('uses a known fault current as it is', async () => {
    // IEEE 1584-2018 at 480 V, 30 kA, 0.2 s, VCB, 32 mm, 610 mm, 508 mm cube: the review's own run of the model gave
    // 7.07 cal/cm² and a boundary of 1850 mm. With 24 in. (609.6 mm) it is 7.08.
    const { location } = await runQuickArcFlash({ ...QUICK_EXAMPLE, known: 'equipment', knownV: 480, knownKa: 30, knownXr: null });
    assert.equal(location.calculationInputs.boltedFaultCurrentKA, 30);
    near(location.incidentEnergy, 7.07, 0.015, 'energy');
    near(location.boundary, 1850, 2, 'boundary');
    assert.equal(location.calculationStatus, 'calculated');
  });

  it('is energy in proportion to time, and the longest time for a limit', async () => {
    const { location } = await runQuickArcFlash(QUICK_EXAMPLE);
    const [half, now] = energyAgainstTime(location, [0.1, 0.2]);
    near(now.energy, location.incidentEnergy, 0.01, 'the curve goes through the result');
    near(now.boundaryMm, location.boundary, 1, 'and so does the boundary');
    near(half.energy * 2, now.energy, 1e-9, 'half the time, half the energy');
    // 6.358 cal/cm² in 0.2 s, so 8 cal/cm² takes 0.2 x 8 / 6.358 = 0.2516 s.
    near(longestTimeFor(location, 8), 0.2516, 0.0002, 'time to 8 cal/cm²');
  });

  for (const [name, change] of Object.entries({
    'the example': {},
    'motors on the bus': { motorHp: 400 },
    'medium voltage': { ...CASES['medium voltage'], gapMm: 152, workingDistanceMm: 914.4, heightMm: 1143, widthMm: 762, depthMm: 762, electrodes: 'HCB' },
    'shallow panel': { heightMm: 355.6, widthMm: 304.8, depthMm: 203.2, gapMm: 25, workingDistanceMm: 457.2, electrodes: 'VCBB', clearingTimeS: 1.2 },
    'a breaker instead of a time': { deviceId: 'abb_tmax_160', clearing: 'device' },
    'a breaker with motors behind it': { deviceId: 'abb_tmax_160', clearing: 'device', motorHp: 200 },
  })) {
    it(`agrees with the project study: ${name}`, async () => {
      const input = { ...QUICK_EXAMPLE, ...change };
      drawInProject(input, { arc: true, deviceId: input.deviceId });
      const project = (await runArcFlash({ method: 'ANSI' }))['SWBD-1'];
      const { location, problems } = await runQuickArcFlash(input);
      assert.deepEqual(problems, []);
      assert.ok(project.incidentEnergy > 0);
      for (const key of ['incidentEnergy', 'boundary', 'clearingTime', 'nominalVoltage', 'workingDistance', 'limitedApproach', 'restrictedApproach', 'calculationStatus', 'minimumArcRatingCalCm2']) {
        assert.deepEqual(location[key], project[key], key);
      }
      for (const key of ['boltedFaultCurrentKA', 'arcingCurrentKA', 'governingScenario', 'enclosureCorrectionFactor', 'withinModelRange', 'clearingTimeSource']) {
        assert.deepEqual(location.calculationInputs[key], project.calculationInputs[key], key);
      }
    });
  }

  it('doesn’t take trip settings or the arc limit of the open project', async () => {
    const input = { ...QUICK_EXAMPLE, clearing: 'device', deviceId: 'siemens_3va_125' };
    const plain = (await runQuickArcFlash(input)).location;
    dataStore.setItem('tccSettings', { devices: [], settings: { siemens_3va_125: { instantaneous: 90000, time: 5 } }, componentOverrides: {} });
    dataStore.setItem('studySettings', { arcFlash: { maxArcDurationS: 9 } });
    assert.deepEqual((await runQuickArcFlash(input)).location, plain);
  });

  it('takes the choices of a trip unit, also a short-time delay of 0', async () => {
    const clearing = async (deviceId, deviceSettings) => (await runQuickArcFlash({ ...QUICK_EXAMPLE, xfmrKva: 150, clearing: 'device', deviceId, deviceSettings })).location.clearingTime;
    // About 2 kA arcing, between the short-time and the instantaneous pickup: 0.1 s flat, or 0.1 s at 8 × 400 A on I²t.
    const etu860 = { pickup: 400, shortTimePickup: 600, shortTimeDelay: 0.1, instantaneous: 4800 };
    near(await clearing('siemens_3va6440_400_etu5_8', { ...etu860, shortTimeCurve: 'Flat' }), 0.13, 0.001, 'flat');
    assert.ok(await clearing('siemens_3va6440_400_etu5_8', { ...etu860, shortTimeCurve: 'I2t' }) > 0.2);
    near(await clearing('siemens_3va6440_400_etu350', { pickup: 400, shortTimePickup: 600, shortTimeDelay: 0 }), 0.07, 0.001, 'no delay');
  });

  it('gives typical sizes the model covers', () => {
    // 5 and 15 kV classes at their voltage, the others at 480 V.
    EQUIPMENT_CLASSES.forEach(item => assert.deepEqual(withinModelRange({ Voc_kV: item.maxKv === 1 ? 0.48 : item.maxKv === 15 ? 13.8 : 4.16, Ibf_kA: 20, G_mm: item.gapMm, D_mm: item.distanceIn * 25.4 }).reasons, [], item.label));
  });
});
