/**
 * The drawings of the harmonics, inverter, protection check and insulation pages: no word overlaps another, is cut off
 * or has a line through it, at four widths, with nothing entered, usual values and extreme ones.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runFrequencyScan } from '../analysis/frequencyScan.mjs';
import { DRIVE_ORDERS } from '../analysis/resonanceRisk.mjs';
import { buildThreePhaseConductors, distanceBelowField, fieldProfile } from '../analysis/emf.mjs';
import { chartNode } from '../src/components/chartKit.mjs';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import * as capacitor from '../src/quality/capacitorDrawing.mjs';
import * as emf from '../src/quality/emfDrawing.mjs';
import { flickerCurveModel } from '../src/quality/flickerCurve.mjs';
import { resonanceModel } from '../src/quality/resonanceChart.mjs';
import { spectrumModel } from '../src/quality/spectrumChart.mjs';
import { orderScaleNode } from '../src/quality/orderScale.mjs';

const WIDTHS = [280, 320, 500, 640];
const texts = node => (typeof node === 'string' ? node : node ? (node.children || []).map(texts).join(node.tag === 'text' ? '' : '\n') : '');

function valuesOf(fields, given) {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, readSketchField(key, { ...field, input: undefined, value: given[key] })]));
}
function checkSketch({ title, draw, fields }, given) {
  for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(sketchNode({ title, draw, width }, valuesOf(fields, given))), [], `${width} px, ${JSON.stringify(given)}`);
  return texts(sketchNode({ title, draw, width: 640 }, valuesOf(fields, given)));
}
function checkChart(model) {
  for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(chartNode(model, { width })), [], `${model.title} at ${width} px`);
  return texts(chartNode(model, { width: 640 }));
}

describe('magnetic field', () => {
  const usual = { current: 100, sets: 1, trayWidth: 12, cable: 1, distance: 36, height: 24 };
  it('draws the tray, the point and both distances', () => {
    const words = checkSketch(emf, usual);
    ['1 set, 100 A each', '12 in', '36 in', '24 in'].forEach(text => assert.ok(words.includes(text), text));
  });
  it('stays readable with nothing entered and with extreme values', () => {
    assert.match(checkSketch(emf, {}), /\? in/);
    checkSketch(emf, { ...usual, sets: 20, current: 20000, trayWidth: 48, cable: 6, distance: 0, height: 0 });
    checkSketch(emf, { ...usual, sets: 12, current: 123456.7, trayWidth: 1, cable: 0.1, distance: 5000, height: 900 });
  });
  it('charts the field with both limits', () => {
    for (const amps of [100, 20000]) {
      const profile = fieldProfile(buildThreePhaseConductors(amps, 1, 0.3048, 0.0254), 0.3048, Array.from({ length: 121 }, (_, i) => i * 0.0254), 0.6096);
      assert.match(checkChart(emf.profileModel({ profile, distanceIn: 36, publicLimit: 200, workLimit: 1000 })), /Public 200 µT/);
    }
  });
  it('finds where the field falls to a limit', () => {
    // Far from three phases 1 in apart the field falls with the square of the distance. The point found must be on the
    // limit, one inch nearer above it, and everything farther below it.
    const conductors = buildThreePhaseConductors(20000, 1, 0.3048, 0.0254);
    const edge = distanceBelowField(conductors, 0.3048, 200, 0.6096);
    const at = metres => fieldProfile(conductors, 0.3048, [metres], 0.6096)[0].bRms_uT;
    assert.ok(Math.abs(at(edge) - 200) < 0.01, `${at(edge)}`);
    assert.ok(at(edge - 0.0254) > 200 && at(edge + 0.5) < 200);
    assert.equal(distanceBelowField(buildThreePhaseConductors(100, 1, 0.3048, 0.0254), 0.3048, 200, 0.6096), 0);
  });
});

describe('capacitor bank', () => {
  it('draws the power triangle', () => {
    // 1000 x (0.75 - 0.3287) = 421 kvar
    assert.match(checkSketch(capacitor, { power: 1000, now: 0.8, target: 0.95 }), /Bank 421 kvar/);
    assert.match(checkSketch(capacitor, {}), /\? kvar/);
    assert.match(checkSketch(capacitor, { power: 5, now: 0.95, target: 0.9 }), /No bank needed/);
    checkSketch(capacitor, { power: 1234567.8, now: 0.05, target: 0.9999 });
    checkSketch(capacitor, { power: 5, now: 1, target: 1 });
  });
  it('places the resonance on the harmonic orders', () => {
    const cases = [
      { present: [5, 7], resonances: [{ order: 5.77, status: 'warn' }] }, { present: [3, 5, 7, 11, 13], resonances: [{ order: 4.08, status: 'warn' }] },
      { present: [], resonances: [{ order: 40.8, status: 'na' }] }, { present: [5, 7], resonances: [{ order: 1.02, status: 'pass' }] },
      { present: [5, 7, 11, 13], resonances: [{ order: 4.9, status: 'fail', name: 'Peak' }, { order: 5.6, status: 'warn', name: 'Peak' }, { order: 24.9, status: 'pass', name: 'Peak' }] }
    ];
    cases.forEach(options => WIDTHS.forEach(width => assert.deepEqual(findLayoutProblems(orderScaleNode({ width, title: 'Resonance', danger: 0.5, caution: 1, ...options })), [], `${width} px`)));
    assert.match(texts(orderScaleNode({ width: 500, title: 'Resonance', danger: 0.5, caution: 1, ...cases[1] })), /Resonance 4\.1/);
  });
});

describe('voltage flicker', () => {
  it('puts each step on the flicker curve', () => {
    const step = (label, repetitionsPerHour, deltaVPercent, pst) => ({ label, repetitionsPerHour, deltaVPercent, pst });
    assert.match(checkChart(flickerCurveModel([step('Pump 1', 10, 1.163, 0.243)])), /Pump 1: 0\.24/);
    checkChart(flickerCurveModel([step('Arc furnace with a very long name', 3600, 30, 39), step('B', 0.01, 0.001, 0.001), step('C', 60, 2.7, 0.99), step('D', 61, 2.71, 0.99)]));
  });
});

describe('harmonics and frequency scan', () => {
  const scan = (kvars, present = DRIVE_ORDERS) => {
    const result = runFrequencyScan({ systemKv: 4.16, scMva: 50, capacitorBanks: kvars.map(kvar => ({ kvar })), harmonicOrders: present });
    return resonanceModel({
      points: result.points.map(point => ({ order: point.h, z: point.zMagOhm })), present, unit: 'Ω',
      resonances: result.resonances.map(item => ({ order: item.h, z: item.zMagOhm, parallel: item.type === 'parallel', risk: item.risk }))
    });
  };
  it('names each resonance and draws its full height', () => {
    const model = scan([600]);
    assert.match(checkChart(model), /9\.2, clear of 7 and 11/);
    const peak = model.points[0];
    assert.equal(Math.max(...model.series[0].points.map(([, z]) => z)), peak.y, 'the peak is on the curve');
    assert.match(checkChart(scan([1900])), /on the 5th/);
    checkChart(scan([30]));
    checkChart(scan([], []));
  });
  it('charts the orders at a bus against the limit for one order', () => {
    assert.match(checkChart(spectrumModel([{ order: 5, pct: 2.17 }, { order: 7, pct: 2.1 }, { order: 11, pct: 1.6 }, { order: 13, pct: 1.3 }], 5, 'Voltage distortion by order')), /One order 5%/);
    checkChart(spectrumModel(DRIVE_ORDERS.map(order => ({ order, pct: 100 / order })), 1, 'Voltage distortion by order at SWBD-101'));
  });
});
