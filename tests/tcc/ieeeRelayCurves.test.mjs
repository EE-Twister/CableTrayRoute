/**
 * IEEE C37.112 (and SEL U.S. U1–U5) inverse-time relay curves: formula values,
 * plotting through scaleCurve, the curve-family selector, validation of saved
 * relays, auto-coordination time-dial search and arc-flash clearing time.
 *
 * Operate: t = TD × (A / (M^p − 1) + B). Expected values below are hand
 * calculations of that formula with the published constants, e.g.
 *   IEEE VI, M = 5, TD = 1: 19.61 / (25 − 1) + 0.491 = 0.81708 + 0.491 = 1.30808 s
 *   IEEE MI, M = 2, TD = 1: 0.0515 / (2^0.02 − 1) + 0.114 = 0.0515 / 0.0139595 + 0.114 = 3.80325 s
 *   U2,      M = 2, TD = 1: 5.95 / 3 + 0.18 = 2.16333 s
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  IEEE_CURVE_FAMILIES,
  computeIeeeTime,
  computeIeeeResetTime,
  computeIeeeCurvePoints,
  ieeeFamilyDisplayName
} from '../../analysis/ieeeRelayCurves.mjs';
import { IEC_CURVE_FAMILIES, computeIecTime, computeIecCurvePoints } from '../../analysis/iecRelayCurves.mjs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import {
  checkCoordination,
  dialOverrideKey,
  findCoordinatingTimeDial,
  generateFaultCurrents,
  greedyCoordinate
} from '../../analysis/tccAutoCoord.mjs';
import { renderTccSettings } from '../../analysis/tcc/settingsView.mjs';
import { formatSettingLabel, snapOverridesToOptions } from '../../analysis/tcc/settingModel.mjs';
import { validateProtectiveDeviceRecord } from '../../analysis/protectiveDeviceValidation.mjs';
import { assessProtectiveDeviceLibraryEntry } from '../../analysis/protectiveDeviceLibrary.mjs';
import { decodeProtectiveDeviceIndex } from '../../src/protectiveDevices/catalogLoader.mjs';
import calculationDevices from '../../data/protectiveDeviceCalculations.mjs';
import { formatSEL } from '../../reports/relaySettingsExport.mjs';

const library = JSON.parse(fs.readFileSync(new URL('../../data/protectiveDevices.json', import.meta.url), 'utf8'));
const byId = id => {
  const device = library.find(d => d.id === id);
  assert.ok(device, `${id} must exist in data/protectiveDevices.json`);
  return device;
};
const close = (actual, expected, relTol, label) => {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * relTol, `${label}: ${actual} vs ${expected}`);
};

const MULTIPLES = [2, 5, 10, 20];
// Hand-calculated operate times at TD = 1 for M = 2, 5, 10, 20.
const TD1 = {
  IEEE_MI: [3.80325, 1.68833, 1.20676, 0.948063],
  IEEE_VI: [7.02767, 1.30808, 0.689081, 0.540148],
  IEEE_EI: [9.52170, 1.29670, 0.406548, 0.192377],
  U1: [0.767613, 0.340522, 0.243273, 0.191032],
  U2: [2.16333, 0.427917, 0.240101, 0.194912],
  U3: [1.38963, 0.257967, 0.135492, 0.106024],
  U4: [1.92520, 0.271450, 0.0924727, 0.0494105],
  U5: [0.247615, 0.107167, 0.0751875, 0.0580083]
};

describe('IEEE C37.112 curve constants', () => {
  it('match C37.112-2018 Table 1 and the SEL U.S. curve table', () => {
    assert.deepEqual(
      Object.fromEntries(Object.entries(IEEE_CURVE_FAMILIES).map(([k, f]) => [k, [f.A, f.B, f.p, f.tr]])),
      {
        IEEE_MI: [0.0515, 0.1140, 0.02, 4.85],
        IEEE_VI: [19.61, 0.491, 2, 21.6],
        IEEE_EI: [28.2, 0.1217, 2, 29.1],
        U1: [0.0104, 0.0226, 0.02, 1.08],
        U2: [5.95, 0.180, 2, 5.95],
        U3: [3.88, 0.0963, 2, 3.88],
        U4: [5.67, 0.0352, 2, 5.67],
        U5: [0.00342, 0.00262, 0.02, 0.323]
      }
    );
    assert.equal(ieeeFamilyDisplayName('IEEE_VI'), 'IEEE Very Inverse');
    assert.equal(ieeeFamilyDisplayName('XX'), 'XX');
  });
});

describe('computeIeeeTime', () => {
  for (const [key, expected] of Object.entries(TD1)) {
    const { A, B, p } = IEEE_CURVE_FAMILIES[key];
    it(`${key} at M = 2, 5, 10, 20 for TD = 1 and TD = 0.5 / 5`, () => {
      MULTIPLES.forEach((M, i) => {
        close(computeIeeeTime(A, B, p, 1, M), expected[i], 1e-5, `${key} TD 1 M ${M}`);
        close(computeIeeeTime(A, B, p, 0.5, M), 0.5 * expected[i], 1e-5, `${key} TD 0.5 M ${M}`);
        close(computeIeeeTime(A, B, p, 5, M), 5 * expected[i], 1e-5, `${key} TD 5 M ${M}`);
      });
    });
  }

  it('does not operate at or below pickup', () => {
    const { A, B, p } = IEEE_CURVE_FAMILIES.IEEE_VI;
    assert.equal(computeIeeeTime(A, B, p, 1, 1), Infinity);
    assert.equal(computeIeeeTime(A, B, p, 1, 0.5), Infinity);
    assert.equal(computeIeeeTime(A, B, p, 1, NaN), Infinity);
  });

  it('differs from the IEC curve of the same name (IEEE VI ≠ IEC VI)', () => {
    // IEC VI at TMS 1, M = 5: 13.5 / 4 = 3.375 s; IEEE VI at TD 1: 1.308 s.
    const iec = computeIecTime(IEC_CURVE_FAMILIES.VI.k, IEC_CURVE_FAMILIES.VI.alpha, 1, 5);
    close(iec, 3.375, 1e-9, 'IEC VI');
    const { A, B, p } = IEEE_CURVE_FAMILIES.IEEE_VI;
    close(computeIeeeTime(A, B, p, 1, 5), 1.30808, 1e-5, 'IEEE VI');
  });
});

describe('computeIeeeResetTime', () => {
  it('t_r = TD × tr / (1 − M²) for M < 1', () => {
    // IEEE VI, M = 0.5, TD = 2: 2 × 21.6 / 0.75 = 57.6 s
    close(computeIeeeResetTime(21.6, 2, 0.5), 57.6, 1e-12, 'VI reset');
    // IEEE MI, M = 0, TD = 1: 4.85 s
    close(computeIeeeResetTime(4.85, 1, 0), 4.85, 1e-12, 'MI reset at zero current');
    assert.equal(computeIeeeResetTime(21.6, 1, 1), Infinity);
    assert.equal(computeIeeeResetTime(21.6, 1, 1.5), Infinity);
  });
});

describe('IEC curves unchanged', () => {
  it('IEC NI / VI / EI / LTI at M = 2, 5, 10, 20 and TMS 1', () => {
    const expected = {
      NI: [10.0290, 4.27972, 2.97060, 2.26736],
      VI: [13.5, 3.375, 1.5, 0.710526],
      EI: [26.6667, 3.33333, 0.808081, 0.200501],
      LTI: [120, 30, 13.3333, 6.31579]
    };
    for (const [key, values] of Object.entries(expected)) {
      const { k, alpha } = IEC_CURVE_FAMILIES[key];
      MULTIPLES.forEach((M, i) => close(computeIecTime(k, alpha, 1, M), values[i], 1e-5, `${key} M ${M}`));
    }
  });

  it('IEC sampled points still span 1.02× to 20× pickup with 80 points', () => {
    const pts = computeIecCurvePoints('NI', 0.5, 100);
    assert.equal(pts.length, 80);
    close(pts[0].current, 102, 1e-9, 'first current');
    close(pts[79].current, 2000, 1e-9, 'last current');
    close(pts[79].time, 0.5 * 0.14 / (Math.pow(20, 0.02) - 1), 1e-9, 'NI time at 20×');
  });
});

describe('scaleCurve with IEEE C37.112 relays', () => {
  it('plots the library IEEE VI relay with TD as the multiplier and ±5% bands', () => {
    const device = byId('ieee_vi_relay');
    const scaled = scaleCurve(device, { pickup: 200, td: 2 });
    assert.equal(scaled.curve.length, 80);
    assert.equal(scaled.settings.td, 2);
    assert.equal(scaled.settings.curveFamily, 'IEEE_VI');
    assert.equal(scaled.settings.tms, undefined, 'IEEE relays have no IEC TMS');
    const last = scaled.curve[scaled.curve.length - 1];
    close(last.current, 4000, 1e-9, 'last current = 20 × 200 A');
    close(last.time, 2 * 0.540148, 1e-5, 'IEEE VI M 20 TD 2');
    close(scaled.maxCurve[79].time / last.time, 1.05, 1e-9, 'upper band');
    close(scaled.minCurve[79].time / last.time, 0.95, 1e-9, 'lower band');
  });

  it('curveFamily override switches between IEEE and SEL U families', () => {
    const device = byId('sel_us_curve_relay');
    for (const key of ['U1', 'U2', 'U3', 'U4', 'U5']) {
      const scaled = scaleCurve(device, { curveFamily: key, td: 1, pickup: 100 });
      assert.equal(scaled.settings.curveFamily, key);
      close(scaled.curve[79].time, TD1[key][3], 1e-5, `${key} M 20`);
    }
  });

  it('an IEC relay is unchanged by the IEEE branch', () => {
    const scaled = scaleCurve(byId('iec_vi_relay'), { tms: 1, pickup: 100 });
    assert.equal(scaled.settings.tms, 1);
    close(scaled.curve[79].time, 13.5 / 19, 1e-9, 'IEC VI M 20 TMS 1');
  });
});

describe('curve-family selector', () => {
  it('the device catalog lists the IEEE C37.112 relays as standards references', () => {
    const index = decodeProtectiveDeviceIndex(
      JSON.parse(fs.readFileSync(new URL('../../data/protectiveDeviceIndex.json', import.meta.url), 'utf8'))
    );
    const ids = ['ieee_mi_relay', 'ieee_vi_relay', 'ieee_ei_relay', 'ieee_parametric_relay', 'sel_us_curve_relay'];
    ids.forEach(id => {
      const row = index.find(r => r.id === id);
      assert.ok(row, `${id} missing from the locator index`);
      assert.equal(row.catalogAssessmentStatus, 'standards_reference');
      const calc = calculationDevices.find(d => d.id === id);
      assert.equal(calc?.ieeeC37112, true, `${id} calculation record keeps the ieeeC37112 flag`);
    });
  });

  it('the parametric relay settings panel offers the IEEE families and a TD field', () => {
    const createElement = tagName => ({
      tagName: tagName.toUpperCase(), className: '', dataset: {}, children: [], textContent: '', value: '',
      placeholder: '', type: '', appendChild(child) { this.children.push(child); }
    });
    const container = createElement('section');
    const base = byId('ieee_parametric_relay');
    renderTccSettings({
      container,
      documentRef: { createElement },
      selectedIds: ['lib'],
      deviceMap: new Map([['lib', { kind: 'library', baseDeviceId: base.id, name: base.name, baseDevice: base, overrideSource: { curveFamily: 'IEEE_EI' } }]])
    });
    const labels = container.children[0].children.slice(1);
    assert.deepEqual(labels.map(l => l.textContent.trim()), ['Curve Family (IEEE C37.112 / SEL U.S.)', 'Time dial (TD)', 'Pickup (A)']);
    const familySelect = labels[0].children[0];
    assert.deepEqual(familySelect.children.map(o => o.value), ['IEEE_MI', 'IEEE_VI', 'IEEE_EI']);
    assert.deepEqual(familySelect.children.map(o => o.textContent), ['IEEE Moderately Inverse', 'IEEE Very Inverse', 'IEEE Extremely Inverse']);
    assert.equal(familySelect.value, 'IEEE_EI');
    assert.equal(formatSettingLabel('curveFamily', byId('iec_parametric_relay')), 'Curve Family (IEC 60255-151)');
    assert.equal(formatSettingLabel('tms'), 'TMS (Time Multiplier)');
  });
});

describe('saved IEEE relay round-trips through validation', () => {
  it('library and saved records validate, and a saved override reproduces the curve', () => {
    for (const id of ['ieee_mi_relay', 'ieee_vi_relay', 'ieee_ei_relay', 'ieee_parametric_relay', 'sel_us_curve_relay']) {
      const saved = JSON.parse(JSON.stringify(byId(id)));
      const result = validateProtectiveDeviceRecord(saved);
      assert.deepEqual(result.errors, [], `${id}: ${JSON.stringify(result.errors)}`);
      assert.equal(assessProtectiveDeviceLibraryEntry(saved).status, 'standards_reference');
    }
    const device = byId('ieee_parametric_relay');
    const overrides = { curveFamily: 'IEEE_EI', td: 2, pickup: 400 };
    const reloaded = snapOverridesToOptions(device, JSON.parse(JSON.stringify(overrides)));
    assert.deepEqual(reloaded, overrides);
    assert.deepEqual(scaleCurve(device, reloaded).curve, scaleCurve(device, overrides).curve);
  });

  it('rejects unknown or cross-standard curve families', () => {
    const base = JSON.parse(JSON.stringify(byId('ieee_parametric_relay')));
    const unknown = validateProtectiveDeviceRecord({ ...base, curveFamily: 'IEEE_XX' });
    assert.ok(unknown.errors.some(e => e.path === '/curveFamily'), JSON.stringify(unknown.errors));
    const iecKey = validateProtectiveDeviceRecord({ ...base, settings: { ...base.settings, curveFamily: 'VI' } });
    assert.ok(iecKey.errors.some(e => e.path === '/settings/curveFamily'), JSON.stringify(iecKey.errors));
    const both = validateProtectiveDeviceRecord({ ...base, iec60255: true });
    assert.ok(both.errors.some(e => e.path === '/ieeeC37112'), JSON.stringify(both.errors));
    const iecWithIeeeOption = JSON.parse(JSON.stringify(byId('iec_parametric_relay')));
    iecWithIeeeOption.settingOptions.curveFamily.push('IEEE_VI');
    const crossed = validateProtectiveDeviceRecord(iecWithIeeeOption);
    assert.ok(crossed.errors.some(e => e.path === '/settingOptions/curveFamily/4'), JSON.stringify(crossed.errors));
  });
});

describe('auto-coordination with IEEE relays', () => {
  it('varies TD (not TMS) to find the minimum coordinating time dial', () => {
    const device = byId('ieee_vi_relay');
    assert.equal(dialOverrideKey(device), 'td');
    assert.equal(dialOverrideKey(byId('iec_vi_relay')), 'tms');
    const downstream = scaleCurve(device, { pickup: 100, td: 1 });
    const testCurrents = generateFaultCurrents(102, 2000, 40);
    const result = findCoordinatingTimeDial(device, { pickup: 200 }, downstream, testCurrents, 0.3);
    assert.equal(result.found, true);
    assert.equal(result.scaledResult.settings.td, result.timeDial);
    assert.ok(result.timeDial > 0.05 && result.timeDial < 10, `TD ${result.timeDial}`);
    assert.equal(checkCoordination(scaleCurve(device, { pickup: 200, td: result.timeDial }), downstream, testCurrents, 0.3).coordinated, true);
    // At 2000 A the upstream relay sees M = 10: lower band 0.95 × TD × 0.689081 must
    // exceed the downstream upper band 1.05 × 0.540148 (M = 20) + 0.3 s, so TD ≥ 1.324.
    // The relay offers 1 and 1.5: the higher one is set, because the lower one misses the margin.
    assert.equal(result.timeDial, 1.5);
    assert.equal(checkCoordination(scaleCurve(device, { pickup: 200, td: 1 }), downstream, testCurrents, 0.3).coordinated, false);
  });

  it('greedyCoordinate reports the TD of a single IEEE relay', () => {
    const r = greedyCoordinate([{ id: 'a', device: byId('ieee_mi_relay'), overrides: { td: 3 } }], 5000);
    assert.equal(r.results[0].timeDial, 3);
  });
});

describe('arc-flash clearing time from an IEEE relay', () => {
  it('evaluates the IEEE VI curve at the arcing current', async () => {
    const store = {};
    global.localStorage = {
      getItem: key => (key in store ? store[key] : null),
      setItem: (key, value) => { store[key] = value; },
      removeItem: key => { delete store[key]; }
    };
    const { setOneLine, setItem } = await import('../../dataStore.mjs');
    const { runArcFlash } = await import('../../analysis/arcFlash.mjs');
    const { arcingCurrents } = await import('../../analysis/ieee1584.mjs');
    const device = byId('ieee_vi_relay');
    setItem('tccSettings', { devices: [], settings: {} });
    setOneLine({ activeSheet: 0, sheets: [{ name: 'MV', components: [
      { id: 'src', type: 'utility_source', voltage: 13800, thevenin_mva: Math.sqrt(3) * 13.8 * 20 / 1.1, connections: [{ target: 'cb', sourcePort: 0, targetPort: 0 }] },
      { id: 'cb', type: 'breaker', subtype: 'breaker', tccId: device.id, voltage: 13800, tccOverrides: { pickup: 1200, td: 2 }, connections: [{ target: 'swgr', sourcePort: 0, targetPort: 0 }] },
      { id: 'swgr', type: 'bus', subtype: 'Bus', kV: 13.8, enclosure: 'Box', gap: 152, working_distance: 914, electrode_config: 'VCB',
        enclosure_height: 1143, enclosure_width: 762, enclosure_depth: 762 }
    ] }] });
    const res = (await runArcFlash({ deviceCatalog: [device] })).swgr;
    const inputs = res.calculationInputs;
    assert.equal(inputs.clearingTimeSource, 'protective-device-total-clearing-curve');
    assert.equal(inputs.protectiveDeviceLibraryStatus, 'standards_reference');
    const ac = arcingCurrents({ EC: 'VCB', Voc_kV: 13.8, Ibf_kA: inputs.boltedFaultCurrentKA, G_mm: 152, D_mm: 914, height_mm: 1143, width_mm: 762, depth_mm: 762 });
    const scenario = /reduced/.test(inputs.governingScenario) ? ac.reduced : ac.full;
    // Reduced arc ≈ 18.40 kA → M ≈ 15.33; 1.05 × 2 × (19.61 / (M² − 1) + 0.491) ≈ 1.207 s.
    const M = scenario.iArc * 1000 / 1200;
    close(inputs.clearingTimeComponents.tripSeconds, 1.05 * 2 * (19.61 / (M * M - 1) + 0.491), 0.005, 'IEEE VI trip time');
    close(inputs.clearingTimeComponents.tripSeconds, 1.207, 0.005, 'worked example');
  });
});

describe('SEL settings export', () => {
  it('writes U-curve codes as-is and no code for C37.112 constants', () => {
    const uOut = formatSEL({ baseDevice: byId('sel_us_curve_relay'), overrideSource: { curveFamily: 'U4', td: 3 } });
    assert.ok(uOut.includes('51P1C=U4'), uOut);
    assert.ok(uOut.includes('51P1TD=3'), uOut);
    const ieeeOut = formatSEL({ baseDevice: byId('ieee_parametric_relay'), overrideSource: { td: 2 } });
    assert.ok(!ieeeOut.includes('51P1C='), ieeeOut);
    assert.ok(ieeeOut.includes('51P1TD=2'), ieeeOut);
    assert.match(ieeeOut, /IEEE_VI has no SEL curve code/);
  });
});
