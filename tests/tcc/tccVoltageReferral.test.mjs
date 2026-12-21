import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import protectiveDevices from '../../data/protectiveDeviceCalculations.mjs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import {
  checkCoordination,
  generateFaultCurrents,
  greedyCoordinate,
  instantaneousCeiling,
} from '../../analysis/tccAutoCoord.mjs';
import { buildCTIRows } from '../../reports/coordinationReport.mjs';

const fuse = protectiveDevices.find(device => device.id === 'mv_fuse_65e');
const breaker = protectiveDevices.find(device => device.id === 'abb_tmax_160');
const mvBreaker = protectiveDevices.find(device => device.id === 'sample_mv_breaker_1200');
const RATIO = 13800 / 480;
const faultCurrents = generateFaultCurrents(160, 30000, 20);

describe('TCC coordination across voltage levels', () => {
  it('refers a 13.8 kV fuse to the 480 V breaker before comparing', () => {
    const upstream = { ...scaleCurve(fuse, {}), voltageV: 13800 };
    const downstream = { ...scaleCurve(breaker, {}), voltageV: 480 };
    const result = checkCoordination(upstream, downstream, faultCurrents, 0.3);
    // Raw amps report 8 violations from 160 A (fuse 25.9 s there) and 12
    // unevaluated currents. 160 A at 480 V is 5.6 A at 13.8 kV, below the
    // fuse's 65 A melting curve, so the only overlap is at the top currents.
    assert.equal(result.violations.length, 2);
    assert.equal(result.unevaluated.length, 0);
    assert.equal(result.voltageWarning, undefined);
    result.violations.forEach(violation => assert.ok(violation.current > 20000, `violation at ${violation.current} A`));
    // At the 30 kA test current the fuse sees 30000 / 28.75 = 1043 A at 13.8 kV.
    const top = result.violations.at(-1);
    const fuseAt1043 = scaleCurve(fuse, {}).minCurve;
    assert.ok(top.upstreamMinTime > fuseAt1043.at(-1).time && top.upstreamMinTime < fuseAt1043.at(-2).time);
  });

  it('does not compare a pair that spans two voltages when one voltage is unknown', () => {
    const upstream = scaleCurve(fuse, {}); // MV fuse with no system voltage
    const downstream = { ...scaleCurve(breaker, {}), voltageV: 480 };
    const result = checkCoordination({ ...upstream, voltageClass: 'MV' }, downstream, faultCurrents, 0.3);
    assert.equal(result.coordinated, false);
    assert.equal(result.violations.length, 0);
    assert.equal(result.comparisonCount, 0);
    assert.match(result.voltageWarning, /more than one voltage/);
  });

  it('leaves a same-voltage pair exactly as before', () => {
    const upstream = scaleCurve(breaker, { pickup: 160, time: 3, instantaneous: 0 });
    const downstream = scaleCurve(breaker, { pickup: 100, time: 0.1, instantaneous: 0 });
    const plain = checkCoordination(upstream, downstream, faultCurrents, 0.3);
    const withVoltages = checkCoordination(
      { ...upstream, voltageV: 480 },
      { ...downstream, voltageV: 480 },
      faultCurrents,
      0.3,
      { referenceVoltageV: 480 }
    );
    assert.deepEqual(withVoltages, plain);
  });

  it('auto-coordinates in amps at the reference voltage', () => {
    const entries = [
      { id: 'LV feeder', device: breaker, overrides: {}, voltageV: 480 },
      { id: 'MV fuse', device: fuse, overrides: {}, voltageV: 13800 },
    ];
    const result = greedyCoordinate(entries, 30000, { margin: 0.3, referenceVoltageV: 480 });
    assert.equal(result.error, undefined);
    assert.equal(result.referenceVoltageV, 480);
    const [down, up] = result.results;
    assert.equal(down.scaledResult.curve[0].current, scaleCurve(breaker, {}).curve[0].current);
    const fuseRaw = scaleCurve(fuse, { time: up.timeDial });
    assert.ok(Math.abs(up.scaledResult.curve[0].current - fuseRaw.curve[0].current * RATIO) < 1e-9);
    assert.ok(Math.abs(up.scaledResult.voltageReferral.ratio - RATIO) < 1e-12);

    // The CTI report reads the same referred curves at the 480 V fault current.
    const rows = buildCTIRows(entries, result, 30000, 0.3);
    const fullFault = rows.find(row => row['Test Current (A)'] === '30000.0');
    assert.notEqual(fullFault['Upstream Time (s)'], 'Above curve');
  });

  it('refuses to auto-coordinate a chain that spans voltages with an unknown voltage', () => {
    const entries = [
      { id: 'LV feeder', device: { ...breaker, voltageClass: 'LV' }, overrides: {}, voltageV: 480 },
      { id: 'MV fuse', device: { ...fuse, voltageClass: 'MV' }, overrides: {} },
    ];
    const result = greedyCoordinate(entries, 30000, { margin: 0.3, referenceVoltageV: 480 });
    assert.deepEqual(result.results, []);
    assert.equal(result.allCoordinated, false);
    assert.match(result.error, /system voltage of MV fuse is unknown/);
  });

  it('keeps same-voltage auto-coordination results unchanged', () => {
    const plainEntries = [
      { id: 'feeder', device: breaker, overrides: { pickup: 100 } },
      { id: 'main', device: mvBreaker, overrides: {} },
    ];
    const plain = greedyCoordinate(plainEntries, 20000, { margin: 0.3 });
    const withVoltages = greedyCoordinate(
      plainEntries.map(entry => ({ ...entry, voltageV: 4160 })),
      20000,
      { margin: 0.3, referenceVoltageV: 4160 }
    );
    assert.equal(withVoltages.allCoordinated, plain.allCoordinated);
    withVoltages.results.forEach((result, index) => {
      assert.equal(result.timeDial, plain.results[index].timeDial);
      assert.deepEqual(result.violations, plain.results[index].violations);
      assert.deepEqual(result.scaledResult.curve, plain.results[index].scaledResult.curve);
    });
  });

  it('holds a referred instantaneous plateau at the referred setting', () => {
    const scaled = { ...scaleCurve(mvBreaker, {}), voltageV: 4160 };
    const down = { ...scaleCurve(breaker, {}), voltageV: 480 };
    const result = checkCoordination(scaled, down, [5000, 300000], 0.3, { referenceVoltageV: 480 });
    // Above the referred instantaneous maximum the MV breaker's instantaneous
    // time is held instead of reporting the current as unevaluated.
    assert.equal(result.unevaluated.filter(item => item.upstreamStatus === 'above-domain').length, 0);
    assert.equal(instantaneousCeiling(scaleCurve(mvBreaker, {})), scaleCurve(mvBreaker, {}).settings.instantaneousMax);
  });
});
