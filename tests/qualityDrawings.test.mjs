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
import * as dc from '../src/quality/dcDrawing.mjs';
import { bessDispatch, ibrPQCapability, pvArrayOutput } from '../analysis/ibrModeling.mjs';
import { arrayModel, batteryModel, voltVarModel } from '../src/quality/ibrCharts.mjs';
import { runDifferentialStudy } from '../analysis/differentialProtection.mjs';
import { relayCurveModel } from '../src/quality/differentialChart.mjs';
import * as rideWindow from '../src/quality/rideWindow.mjs';
import * as emf from '../src/quality/emfDrawing.mjs';
import * as insulation from '../src/quality/insulationDrawing.mjs';
import { flickerCurveModel } from '../src/quality/flickerCurve.mjs';
import { resonanceModel } from '../src/quality/resonanceChart.mjs';
import { spectrumModel } from '../src/quality/spectrumChart.mjs';
import { orderScaleNode } from '../src/quality/orderScale.mjs';

const WIDTHS = [280, 320, 500, 640];
const texts = node => (typeof node === 'string' ? node : node ? (node.children || []).map(texts).join(node.tag === 'text' ? '' : '\n') : '');

function valuesOf(fields, given) {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, readSketchField(key, { ...field, input: undefined, value: given[key] })]));
}
/** `ticks` are the fields that are a box to tick, not a number. */
function checkSketch({ title, draw, fields }, given, ticks = []) {
  const values = valuesOf(fields, given);
  ticks.forEach(key => { values[key] = { ...values[key], value: given[key] === true, state: 'ok' }; });
  for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(sketchNode({ title, draw, width }, values)), [], `${width} px, ${JSON.stringify(given)}`);
  return texts(sketchNode({ title, draw, width: 640 }, values));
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

describe('insulation coordination', () => {
  const usual = { um: 145, altitude: 0, approach: 'deterministic', li: true, liSurge: 550, liArrester: 416, si: false, siSurge: 850, siArrester: '' };
  const check = given => checkSketch(insulation, given, ['li', 'si']);
  it('puts the arrester, the surge, the need and the chosen level on one ladder', () => {
    // 550 x 1.15 = 632.5 kV, so 650 kV. At 10 m with 1000 kV/us the equipment sees 416 + 2 x 1000 x 10 / 300 = 482.7 kV: 650 / 482.7 = 1.347, 35% above it.
    const words = check({ ...usual, liDistance: 10, liSteepness: 1000 });
    ['Arrester 416 kV', 'Surge 550 kV', 'Needed 633 kV', 'Level 650 kV', 'At equipment 483 kV', '35%'].forEach(text => assert.ok(words.includes(text), `${text} in ${words}`));
  });
  it('says what is missing and when no level is high enough', () => {
    assert.match(check({ approach: 'deterministic', li: true }), /Arrester \? kV/);
    const near = check(usual);
    assert.match(near, /At equipment \? kV/);
    assert.doesNotMatch(near, /\d%/, 'no margin without the distance');
    assert.match(check({ ...usual, liSurge: 700 }), /No standard level is this high/);
    assert.match(check({ ...usual, li: false }), /Switch on a lightning or switching check/);
    assert.match(check({ ...usual, si: true }), /No standard level at this voltage/);
  });
  it('keeps every word apart', () => {
    check({ ...usual, um: 420, liSurge: 1100, liArrester: 1095, si: true, siSurge: 850, siArrester: 740 });
    check({ ...usual, um: 1200, altitude: 4000, liSurge: 1, liArrester: 12345, si: true, siSurge: 99999, siArrester: 0.1 });
    check({ ...usual, um: 3.6, liSurge: 17, liArrester: 17 });
    check({ ...usual, um: 245, liSurge: 739, liArrester: 849 });
  });
});

describe('DC short circuit', () => {
  const usual = { voltage: 48, battery: 10, strings: 1, cable: 5, bus: 1, arc: false, gap: 25, distance: 455, duration: 50 };
  const check = given => checkSketch(dc, given, ['arc']);
  it('draws the loop with the share of each resistance', () => {
    // 10 + 2 x 5 + 1 = 21 mohm, 48 V / 0.021 ohm = 2286 A; 10 / 21 = 48%
    const words = check(usual);
    ['2,286 A', '10 mΩ  48%', '2 × 5 mΩ  48%', '1 mΩ  5%', '1 string'].forEach(text => assert.ok(words.includes(text), `${text} in ${words}`));
    // Two strings halve the battery's part: 5 + 10 + 1 = 16 mohm, 3000 A
    assert.match(check({ ...usual, strings: 2 }), /3,000 A[^]*Battery ÷ 2/);
  });
  it('draws the arc and the worker, and stays readable with anything entered', () => {
    assert.match(check({ ...usual, arc: true }), /Arc across[^]*for 50 ms/);
    assert.match(check({ arc: true }), /\? A/);
    check({ voltage: 1500, battery: 1234.567, strings: 48, cable: 0.0123, bus: 1234.5, arc: true, gap: 2500, distance: 12345, duration: 1000000 });
    check({ ...usual, strings: 1.5, cable: -4 });
  });
});

describe('differential protection', () => {
  const settings = { zoneType: '87T', ct1Ratio: 300, ct2Ratio: 1000, tapSetting: 1, slope1: 0.25, slope2: 0.65, minPickupPu: 0.2, breakpointPu: 3, voltage1Kv: 13.8, voltage2Kv: 4.16 };
  const model = given => relayCurveModel(runDifferentialStudy({ ...settings, ...given }));
  it('keeps the test point on the chart, however large the fault', () => {
    for (const amps of [300, 12000, 400000]) {
      const chart = model({ iaA: amps, ibA: 0, testCase: 'inside' });
      assert.ok(chart.points[0].x <= chart.x.max && chart.points[0].y <= chart.y.max, `${amps} A`);
      assert.match(checkChart(chart), /Fault inside: trips/);
    }
  });
  it('draws the curve with its corners, and the high-set element', () => {
    // 0.2 pu until 0.2 / 0.25 = 0.8 pu, 0.25 x 3 = 0.75 pu at the breakpoint
    assert.deepEqual(model({ iaA: 209, ibA: -694 }).series[0].points.slice(0, 3), [[0, 0.2], [0.8, 0.2], [3, 0.75]]);
    assert.match(checkChart(model({ iaA: 12000, ibA: 0, unrestrainedPu: 8 })), /Always trips 8/);
    checkChart(model({ iaA: 0, ibA: 0 }));
  });
});

describe('DER interconnection', () => {
  const usual = { category: 'I', vLow: 0.7, vHigh: 1.1, frequency: '60', fLow: 57, fHigh: 61.8 };
  it('says which window is too narrow', () => {
    assert.equal(checkSketch(rideWindow, usual).match(/Wide enough/g).length, 2);
    // Category III asks for 0.50 to 1.20 pu.
    assert.match(checkSketch(rideWindow, { ...usual, category: 'III' }), /Voltage[^]*Too narrow[^]*Needed 0\.50 to 1\.20 pu[^]*Frequency[^]*Wide enough/);
    assert.match(checkSketch(rideWindow, { ...usual, frequency: '50', fLow: 47.5, fHigh: 51.5 }), /Needed 47\.5 to 51\.5 Hz/);
  });
  it('stays readable with nothing entered and with any number', () => {
    checkSketch(rideWindow, {});
    checkSketch(rideWindow, { ...usual, vLow: 1.2, vHigh: 0.2, fLow: 99, fHigh: 1 });
    checkSketch(rideWindow, { ...usual, vLow: 0.95, vHigh: 0.96, fLow: 59.9, fHigh: 60.1 });
  });
});

describe('inverter', () => {
  it('shows where the power of the panels goes, down to the AC output', () => {
    // 1300 kW x 0.95 x (1 - 0.0035 x 30) x 0.97 = 1072 kW, and the inverter passes 1000
    const inputs = { irradiance_W_m2: 950, temp_C: 55, Pstc_kW: 1300, tempCoeff_pct: -0.35, inverterEff: 0.97, sRated_kVA: 1000 };
    const model = arrayModel(inputs, pvArrayOutput(inputs));
    const between = model.steps.filter(step => !step.total).reduce((sum, step) => sum + step.value, 0);
    assert.ok(Math.abs(1300 + between - 1000) < 1e-9, 'the steps add up');
    assert.match(checkChart(model), /Inverter 1,000 kVA[^]*Cut off by the inverter/);
    // 970 kW ends just before the line at 1,000 kVA, which ran through its number.
    const near = { ...inputs, irradiance_W_m2: 1000, temp_C: 25, Pstc_kW: 1000 };
    const drawn = [];
    const walk = node => { if (Array.isArray(node)) node.forEach(walk); else if (node?.tag) { drawn.push(node); (node.children || []).forEach(walk); } };
    walk(chartNode(arrayModel(near, pvArrayOutput(near)), { width: 640 }));
    const limitX = drawn.find(node => /ck-limit/.test(node.attrs?.class || '')).attrs.x1;
    const numbers = drawn.filter(node => node.tag === 'text' && /^970/.test(texts(node)));
    assert.ok(numbers.length > 0 && numbers.every(node => node.attrs.x > limitX), 'the number stands past the line');
    const night = { ...inputs, irradiance_W_m2: 0 };
    checkChart(arrayModel(night, pvArrayOutput(night)));
  });
  it('draws the Volt-VAR curve with the point that was entered', () => {
    for (const vBus_pu of [0.5, 0.92, 1, 1.05, 1.4]) {
      for (const voltVarCategory of ['A', 'B']) {
        const inputs = { sRated_kVA: 1000, pOutput_kW: 950, vBus_pu, voltVarCategory };
        checkChart(voltVarModel(inputs, ibrPQCapability(inputs)));
      }
    }
    const inputs = { sRated_kVA: 1000, pOutput_kW: 800, vBus_pu: 1.05, voltVarCategory: 'B' };
    // Halfway between 1.02 (0) and 1.08 (-0.44): -0.22 x 1000
    assert.match(checkChart(voltVarModel(inputs, ibrPQCapability(inputs))), /1\.05 pu: -220 kvar/);
  });
  it('draws the battery in both directions, and nothing when no power flows', () => {
    const run = (mode, soc_pct = 50) => { const inputs = { sRated_kW: 1000, sRated_kVA: 1000, soc_pct, mode, roundTripEff: 0.92 }; return batteryModel(inputs, bessDispatch(inputs)); };
    assert.match(checkChart(run('charge')), /1,043 kW/);
    assert.match(checkChart(run('discharge')), /959 kW/);
    assert.equal(run('standby'), null);
    assert.equal(run('discharge', 5), null);
  });
});
