import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import protectiveDevices from '../../data/protectiveDeviceCalculations.mjs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { instantaneousCeiling } from '../../analysis/tccAutoCoord.mjs';
import { inferVoltage } from '../../analysis/tcc/equipmentOverlayModel.mjs';
import {
  buildTccPlotVoltageReferral,
  currentReferralRatio,
  formatVoltage,
  plotCurrentAxisLabel,
  plotReadyStatus,
  plottedAtMetricRows,
  referEquipmentOverlay,
  referScaledCurve,
  resolveVoltageReferral,
} from '../../analysis/tcc/voltageReferralModel.mjs';

const fuse = protectiveDevices.find(device => device.id === 'mv_fuse_65e');
const breaker = protectiveDevices.find(device => device.id === 'abb_tmax_160');
const mvBreaker = protectiveDevices.find(device => device.id === 'sample_mv_breaker_1200');

describe('voltage referral model', () => {
  it('refers currents by V_device / V_ref and leaves equal voltages at exactly 1', () => {
    assert.equal(currentReferralRatio(13800, 480), 28.75);
    assert.equal(currentReferralRatio(13.8 * 1000, 13800), 1);
    assert.equal(currentReferralRatio(null, 480), 1);
    assert.equal(formatVoltage(13800), '13.8 kV');
    assert.equal(formatVoltage(480), '480 V');
  });

  it('chooses the given reference, else the lowest known voltage', () => {
    assert.equal(resolveVoltageReferral([{ voltageV: 13800 }, { voltageV: 480 }]).referenceVoltageV, 480);
    assert.equal(resolveVoltageReferral([{ voltageV: 13800 }], { referenceVoltageV: 4160 }).referenceVoltageV, 4160);
    assert.equal(resolveVoltageReferral([{}, {}]).referenceVoltageV, null);
  });

  it('is ambiguous only when voltages are unknown and the devices span voltages', () => {
    assert.equal(resolveVoltageReferral([{ voltageV: 480 }, { voltageV: 13800 }]).ambiguous, false);
    assert.equal(resolveVoltageReferral([{ voltageV: 480 }, { label: 'Lib' }], { referenceVoltageV: 480 }).ambiguous, false);
    assert.equal(resolveVoltageReferral([{ voltageClass: 'LV' }, { voltageClass: 'LV' }]).ambiguous, false);
    const mixedClasses = resolveVoltageReferral([{ voltageClass: 'LV', label: 'Breaker' }, { voltageClass: 'MV', label: 'Fuse' }]);
    assert.equal(mixedClasses.ambiguous, true);
    assert.match(mixedClasses.message, /Breaker, Fuse is unknown/);
    const knownSpan = resolveVoltageReferral([{ voltageV: 13800 }, { label: 'Lib' }], { referenceVoltageV: 480 });
    assert.equal(knownSpan.ambiguous, true);
  });

  it('returns a single-voltage curve unchanged and refers another voltage once', () => {
    const scaled = { ...scaleCurve(breaker, {}), voltageV: 480 };
    assert.equal(referScaledCurve(scaled, 480), scaled);
    const raw = scaleCurve(fuse, {});
    const referred = referScaledCurve({ ...raw, voltageV: 13800 }, 480);
    assert.deepEqual(referred.curve.map(p => p.current), raw.curve.map(p => p.current * 28.75));
    assert.deepEqual(referred.envelope.map(p => p.current), raw.envelope.map(p => p.current * 28.75));
    assert.deepEqual(referred.minCurve.map(p => p.time), raw.minCurve.map(p => p.time));
    assert.deepEqual(referred.settings, raw.settings);
    assert.equal(referScaledCurve(referred, 480), referred);
    const back = referScaledCurve(referred, 13800);
    back.curve.forEach((point, index) => assert.ok(Math.abs(point.current - raw.curve[index].current) < 1e-9));
    assert.equal(back.voltageReferral, undefined);
  });

  it('refers the instantaneous ceiling with the curve', () => {
    const raw = scaleCurve(mvBreaker, {});
    const referred = referScaledCurve({ ...raw, voltageV: 4160 }, 480);
    assert.equal(instantaneousCeiling(referred), raw.settings.instantaneousMax * (4160 / 480));
    assert.equal(referred.curve.at(-1).current, instantaneousCeiling(referred));
  });

  it('refers transformer overlays from their winding voltage and keeps the winding current', () => {
    const inrush = { kind: 'inrush', current: 1000, operatingVoltage: 13800 };
    const referred = referEquipmentOverlay(inrush, 480);
    assert.equal(referred.current, 28750);
    assert.equal(referred.windingCurrent, 1000);
    assert.deepEqual(plottedAtMetricRows(referred), [{ label: 'Plotted At', value: '480 V (x28.75)' }]);
    const damage = { kind: 'transformerDamage', curve: [{ current: 100, time: 2 }], operatingVoltage: 480 };
    assert.equal(referEquipmentOverlay(damage, 480), damage);
    const motor = { kind: 'motorStart', curve: [{ current: 100, time: 2 }], voltage: 460 };
    assert.equal(referEquipmentOverlay(motor, 480), motor);
  });

  it('reads device voltages from the short-circuit bus voltage, then the component', () => {
    const components = new Map([
      ['BUS-LV', { id: 'BUS-LV', type: 'bus', voltage: 480 }],
      ['CB-LV', { id: 'CB-LV', type: 'breaker' }],
      ['FU-MV', { id: 'FU-MV', type: 'fuse', voltage: 13800 }],
    ]);
    const selections = [
      { uid: 'component:CB-LV', kind: 'component', name: 'CB-LV', baseDevice: breaker, componentId: 'CB-LV', component: components.get('CB-LV') },
      { uid: 'component:FU-MV', kind: 'component', name: 'FU-MV', baseDevice: fuse, componentId: 'FU-MV', component: components.get('FU-MV') },
      { uid: 'inrush:X', kind: 'inrush' },
    ];
    const referral = buildTccPlotVoltageReferral(selections, {
      contextId: 'BUS-LV',
      componentFor: id => components.get(id) || null,
      shortCircuit: { 'CB-LV': { prefaultKV: 0.48 }, 'FU-MV': { prefaultKV: 1 } },
      readComponentVoltage: inferVoltage,
    });
    assert.equal(referral.referenceVoltageV, 480);
    assert.equal(referral.voltageFor('component:CB-LV'), 480);
    // The study's 1 kV "no voltage found" fallback is ignored for the component's own field.
    assert.equal(referral.voltageFor('component:FU-MV'), 13800);
    assert.equal(referral.active, true);
    const scaled = scaleCurve(fuse, {});
    assert.equal(referral.referScaled('component:FU-MV', scaled).curve[0].current, scaled.curve[0].current * 28.75);
    assert.equal(referral.referScaled('component:CB-LV', scaleCurve(breaker, {})).voltageReferral, undefined);
    assert.equal(plotCurrentAxisLabel(referral), 'Current (A at 480 V)');
    assert.deepEqual(plotReadyStatus(2, referral), ['2 device curves are plotted. Currents are referred to 480 V. Run Auto-Coordinate to check margins.', 'ok']);
  });

  it('plots library devices of one class as before and warns for mixed classes', () => {
    const lv = { uid: 'a', kind: 'library', name: 'Breaker A', baseDevice: { ...breaker, voltageClass: 'LV' } };
    const lv2 = { uid: 'b', kind: 'library', name: 'Breaker B', baseDevice: { ...breaker, voltageClass: 'LV' } };
    const mv = { uid: 'c', kind: 'library', name: 'MV fuse', baseDevice: { ...fuse, voltageClass: 'MV' } };
    const same = buildTccPlotVoltageReferral([lv, lv2]);
    assert.equal(same.ambiguous, false);
    assert.equal(same.active, false);
    assert.equal(plotCurrentAxisLabel(same), 'Current (A)');
    assert.deepEqual(plotReadyStatus(2, same), ['2 device curves are plotted. Run Auto-Coordinate to check margins.', 'ok']);
    const mixed = buildTccPlotVoltageReferral([lv, mv]);
    assert.equal(mixed.ambiguous, true);
    const scaled = scaleCurve(fuse, {});
    assert.equal(mixed.referScaled('c', scaled), scaled);
    const [message, variant] = plotReadyStatus(2, mixed);
    assert.equal(variant, 'warning');
    assert.match(message, /each in amps at its own voltage/);
  });
});
