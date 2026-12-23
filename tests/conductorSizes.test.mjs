import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ampacity from '../ampacity.mjs';
import table from '../data/conductor_properties.js';
import nec from '../codes/necTables.js';
import { conductorRecord } from '../analysis/conductorData.mjs';
import { CU_COST_PER_FT, NEC_AMPACITY_TABLE, tableAmpacity } from '../analysis/autoSize.mjs';
import { standardConductorSize } from '../analysis/cableScheduleFields.mjs';
import { createCableScheduleResolver } from '../analysis/drawnCableImpedance.mjs';
import { conductorSizeToMm2 } from '../analysis/equipmentEvaluation.mjs';
import { cableSizeMm2 } from '../analysis/projectIntegration.mjs';
import { recommendConductorForDrop, evaluateCable } from '../analysis/voltageDropStudy.mjs';
import { applyConductorRecommendations } from '../analysis/egcSizing.mjs';
import { estimateCableCosts } from '../analysis/costEstimate.mjs';
import { runDRC } from '../analysis/designRuleChecker.mjs';
import { getGroupingFactor, getTempCorrectionFactor, lookupAmpacity } from '../analysis/intlCableSize.mjs';
import { sizeConductor, calculateAmpacity, calculateAmpacityResult } from '../sizing.js';
import { buildCableTableMarkup } from '../src/routing/manualEntryView.mjs';
import { optionMarkup } from '../src/routing/optionMarkup.mjs';
import { CONDUCTOR_SIZES } from '../src/cable-schedule/scheduleConfig.js';
import { table9Impedance } from '../src/necTable9.mjs';
import { conductorSizeKey, conductorSizeLabel, parseConductorSize } from '../utils/conductorSize.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label ?? ''} ${actual} is not ${expected}`);

describe('conductor size text', () => {
  it('reads AWG, aught, kcmil and MCM sizes with counts and materials', () => {
    const cases = {
      '#4 AWG': ['#4 AWG', null, ''], '4 AWG': ['#4 AWG', null, ''], 4: ['#4 AWG', null, ''], '4AWG': ['#4 AWG', null, ''],
      '#4 AWG CU': ['#4 AWG', null, 'copper'], '1/0': ['1/0 AWG', null, ''], '#1/0 AWG': ['1/0 AWG', null, ''], '0000': ['4/0 AWG', null, ''],
      '3-#1/0 CU': ['1/0 AWG', 3, 'copper'], '3-#1/0 CU shielded': ['1/0 AWG', 3, 'copper'], '3-1000 kcmil AL': ['1000 kcmil', 3, 'aluminum'],
      '12-#14 CU': ['#14 AWG', 12, 'copper'], '8-#16 CU twisted shielded': ['#16 AWG', 8, 'copper'], '8 PR #16': ['#16 AWG', 16, ''],
      '3/C #2 AWG': ['#2 AWG', 3, ''], '3C-#4': ['#4 AWG', 3, ''], '3/C – 350 kcmil': ['350 kcmil', 3, ''], '1/C 500 MCM': ['500 kcmil', 1, ''],
      '(3) #12 AWG THHN': ['#12 AWG', 3, ''], '500MCM': ['500 kcmil', null, ''], '300': ['300 kcmil', null, ''], '4/0 AWG (107 mm²)': ['4/0 AWG', null, ''],
      '3-#2 AL, 1-#4 CU GND': ['#2 AWG', 3, 'aluminum'], '3-#1/0 + 1-#6 G': ['1/0 AWG', 3, ''],
    };
    Object.entries(cases).forEach(([text, [label, count, material]]) => {
      const size = parseConductorSize(text);
      assert.deepEqual([size.label, size.conductors, size.material], [label, count, material], text);
    });
  });

  it('refuses "12-3", which is sold as #12 with three conductors but would read as #3', () => {
    ['12-3', '14-2', '10-3 AWG', '6-4', '4-3'].forEach(text => {
      assert.equal(parseConductorSize(text).system, '', text);
      assert.match(parseConductorSize(text).problem, /can mean/, text);
    });
    assert.match(parseConductorSize('12-3').problem, /write it as "3-#12" or "12-#3"/);
    Object.entries({ '3-12': '#12 AWG', '3-#12': '#12 AWG', '12-#3': '#3 AWG', '3-4': '#4 AWG', '3-2 AWG': '#2 AWG', '4-4': '#4 AWG', '4-2 AWG': '#2 AWG', '12-14': '#14 AWG' })
      .forEach(([text, label]) => assert.equal(parseConductorSize(text).label, label, text));
  });

  it('reads the same aluminum names in the sizing and the Auto-Size tables', () => {
    // 500 kcmil at 75 C: 310 A aluminum, 380 A copper.
    ['Al', 'AL', 'Alu', 'Aluminium', 'AL8000', 'AL-8000'].forEach(name => {
      assert.equal(tableAmpacity('500 kcmil', name), 310, name);
      assert.equal(calculateAmpacity({ conductor_size: '500 kcmil', conductor_material: name, insulation_rating: 75 }), 310, name);
    });
    assert.equal(calculateAmpacity({ conductor_size: '500 kcmil', conductor_material: 'Copper', insulation_rating: 75 }), 380);
  });

  it('keeps metric sizes metric', () => {
    // 2.5 mm² / 0.000506707 = 4934 cmil. It was read as #2 AWG (66360 cmil), and 16 mm² as #16.
    [['2.5 mm²', 2.5], ['2,5 mm2', 2.5], ['16 mm2', 16], ['3x35 mm²', 35], ['95 sq mm', 95]].forEach(([text, area]) => {
      const size = parseConductorSize(text);
      assert.equal(size.system, 'metric', text);
      assert.equal(size.areaMm2, area);
      assert.equal(conductorSizeKey(text), '');
    });
    near(ampacity.sizeToArea('2.5 mm²'), 4934, 1);
    near(ampacity.sizeToArea('35 mm²'), 69073, 1);
    // IEC 60228 at 20 °C: 35 mm² copper 0.524 ohm/km. It gave 0.
    near(ampacity.dcResistance('35 mm²', 'Copper', 20), 0.000524, 1e-9);
    assert.equal(table9Impedance('16 mm²', 'Copper', 'PVC'), null);
    assert.equal(tableAmpacity('16 mm²'), null);
    assert.equal(calculateAmpacity({ conductor_size: '16 mm²' }), null);
    assert.match(calculateAmpacityResult({ conductor_size: '16 mm²' }).resultContract.warnings.join(' '), /metric size .* enter the AWG or kcmil size/);
    assert.equal(standardConductorSize('16 mm²'), '');
    assert.equal(conductorSizeToMm2('16 mm²'), 16);
    assert.equal(cableSizeMm2('16 mm²'), 16);
  });

  it('refuses text it only half understands, and says why', () => {
    ['10 AWG trailing garbage', '2 x 10', '99 AWG', '10 mm', '35', '1-1/4', '4-0', '0', 0, '3-#1/0 & 3-#4/0', 'TBD'].forEach(text => {
      assert.equal(parseConductorSize(text).circularMils, 0, String(text));
      assert.match(parseConductorSize(text).problem, /isn't a size|no conductor size/);
    });
    ['2 sets of 3-#500 kcmil', '(2) 3-#4/0', '2x(3-#4/0)', '2 runs 500 kcmil'].forEach(text => {
      assert.match(parseConductorSize(text).problem, /names parallel sets/, text);
    });
  });
});

describe('conductor data', () => {
  it('has a row for every NEC Table 310.16 size', () => {
    NEC_AMPACITY_TABLE.forEach(row => assert.ok(table[row.size], row.size));
    Object.keys(nec.ampacity.cu).forEach(key => assert.ok(table[conductorSizeLabel(key)], key));
  });

  it('is the same in the browser module and the JSON the routing page fetches', () => {
    assert.deepEqual(JSON.parse(read('data/conductor_properties.json')), table);
  });

  it('gives the NEC Chapter 9 Table 8 resistance at 75 °C', () => {
    // Ohms per 1000 ft at 75 °C, stranded: copper (uncoated), aluminum. 1000 kcmil copper was 0.0111, 13.8 % low.
    const table8 = {
      '#18 AWG': [7.95, 13.1], '#14 AWG': [3.14, 5.17], '#12 AWG': [1.98, 3.25], '#4 AWG': [0.308, 0.508], '1/0 AWG': [0.122, 0.201],
      '4/0 AWG': [0.0608, 0.100], '250 kcmil': [0.0515, 0.0847], '300 kcmil': [0.0429, 0.0707], '350 kcmil': [0.0367, 0.0605],
      '400 kcmil': [0.0321, 0.0529], '500 kcmil': [0.0258, 0.0424], '600 kcmil': [0.0214, 0.0353], '750 kcmil': [0.0171, 0.0282], '1000 kcmil': [0.0129, 0.0212],
    };
    Object.entries(table8).forEach(([size, [copper, aluminum]]) => {
      near(ampacity.dcResistance(size, 'Copper', 75) * 304.8 / copper, 1, 0.0006, `${size} copper`);
      near(ampacity.dcResistance(size, 'Aluminum', 75) * 304.8 / aluminum, 1, 0.0006, `${size} aluminum`);
    });
  });

  it('describes sizes between the rows from their area, never as nothing', () => {
    // 700 kcmil copper in Table 8: 0.0184 ohm/kft at 75 °C.
    near(ampacity.dcResistance('700 kcmil', 'Copper', 75) * 304.8, 0.0184, 0.0002);
    const [below, record, above] = ['600 kcmil', '700 kcmil', '750 kcmil'].map(conductorRecord);
    assert.ok(record.insulation_thickness > below.insulation_thickness && record.insulation_thickness < above.insulation_thickness);
    assert.equal(conductorRecord('unknown'), null);
    assert.equal(ampacity.dcResistance('2.5 mm²', 'Aluminum', 20), 0, 'IEC 60228 class 2 has no 2.5 mm² aluminum');
  });

  it('offers 300, 400 and 600 kcmil in every size list', () => {
    const optimalRoute = buildCableTableMarkup([{ name: 'C1', start: [], end: [] }], { escapeAttr: String });
    const lists = {
      'Cable Schedule': CONDUCTOR_SIZES.join('|'), 'Optimal Route': optimalRoute,
      'Ductbank Route': read('ductbankroute.html'), 'Conduit Fill': read('conduitfill.html'), 'Tray Fill': read('src/pages/cabletrayfill.js'),
    };
    Object.entries(lists).forEach(([name, text]) => {
      ['#3 AWG', '300 kcmil', '400 kcmil', '600 kcmil'].forEach(size => assert.ok(text.includes(size), `${name} ${size}`));
    });
  });
});

describe('sizing with every table size', () => {
  it('recommends 300, 400 and 600 kcmil', () => {
    // 210 A x 1.25 = 262.5 A: 250 kcmil is 255 A and 300 kcmil 285 A at 75 °C. It gave 350 kcmil.
    assert.equal(sizeConductor({ current: 210, voltage: 480, phases: 3 }).size, '300 kcmil');
    // 260 x 1.25 = 325 A: 350 kcmil is 310 A, 400 kcmil 335 A (350 A breaker allowed, 240.4(B)).
    assert.equal(sizeConductor({ current: 260, voltage: 480, phases: 3 }).size, '400 kcmil');
    // 310 x 1.25 = 387.5 A: 500 kcmil is 380 A, 600 kcmil 420 A. It gave 750 kcmil.
    assert.equal(sizeConductor({ current: 310, voltage: 480, phases: 3 }).size, '600 kcmil');
  });

  it('does not read AWG numbers in the IEC table, which is in mm²', () => {
    // #16 AWG (1.3 mm²) was given the ampacity of 16 mm².
    assert.equal(calculateAmpacity({ conductor_size: '#16 AWG', insulation_rating: 70 }, { code: 'IEC' }), null);
    assert.equal(calculateAmpacity({ conductor_size: '16 mm²', insulation_rating: 70 }, { code: 'IEC' }), 76);
    // 100 A x 1.25 = 125 A: 35 mm² is 119 A, 50 mm² 144 A.
    assert.equal(sizeConductor({ current: 100, voltage: 400, phases: 3 }, { code: 'IEC', insulation_rating: 70 }).size, '50 mm²');
  });

  // The IEC table was 44 to 51 % above IEC 60364-5-52 and its 50 °C factor was 0.87 for 0.71. It has to say
  // the same as International Cable Sizing, method C with three loaded conductors.
  it('gives the IEC values of International Cable Sizing', () => {
    const iec = (size, material, more) => calculateAmpacity({ conductor_size: `${size} mm²`, conductor_material: material, insulation_rating: 70 }, { code: 'IEC', ...more });
    for (const size of [16, 25, 35, 50, 70]) assert.equal(iec(size, 'cu'), lookupAmpacity('IEC_60364', 'C', 3, 'Cu', 'PVC', size));
    for (const size of [25, 35, 50, 70]) assert.equal(iec(size, 'al'), lookupAmpacity('IEC_60364', 'C', 3, 'Al', 'PVC', size));
    for (const ambient of [30, 35, 40, 45, 50, 55, 60]) assert.equal(iec(70, 'cu', { ambient }), 184 * getTempCorrectionFactor('IEC_60364', 'PVC', ambient));
    for (const circuits of [2, 3, 6, 9, 20]) assert.equal(iec(70, 'cu', { conductors: circuits * 2 }), 184 * getGroupingFactor('C', circuits));
  });
});

describe('sizes written with a count and material', () => {
  it('load flow and short circuit read "3-#1/0 CU" as three 1/0 copper conductors, one set', () => {
    const plain = { tag: 'A', conductor_size: '1/0 AWG', conductor_material: 'Copper', raceway_material: 'PVC', length: 1000 };
    const written = { ...plain, tag: 'B', conductor_size: '3-#1/0 CU', conductor_material: '' };
    const drawn = (id, cableRef) => ({ id, type: 'cable', cableRef });
    const resolver = createCableScheduleResolver([plain, written, { ...written, tag: 'M', conductor_size: '35 mm²' }, { ...written, tag: 'X', conductor_material: 'Aluminum' }]);
    const [a, b, metric, conflict] = ['A', 'B', 'M', 'X'].map(tag => resolver.segment(drawn(`cable-${tag}`, tag)));
    // Table 9, 1/0 copper in PVC: 0.12 + j0.044 ohm per 1000 ft, not a third of it.
    near(a.impedance.r, 0.12, 1e-9);
    assert.deepEqual(b.impedance, a.impedance);
    assert.equal(b.segment.parallelCount, 1);
    assert.equal(metric.impedance, null);
    assert.match(metric.requiredInputs.join(' '), /35 mm² is a metric size/);
    near(conflict.impedance.r, 0.20, 1e-9, 'the entered material wins');
    assert.match(conflict.assumptions.join(' '), /disagree; Aluminum was used/);
  });

  it('voltage drop, ampacity and the rule checker read it', () => {
    const cable = { tag: 'C', conductor_size: '3-#2 AL', length: 200, est_load: 80, operating_voltage: 480, phases: 3, power_factor: 0.9 };
    const same = { ...cable, conductor_size: '#2 AWG', conductor_material: 'Aluminum' };
    assert.ok(evaluateCable(cable).evaluated);
    assert.equal(evaluateCable(cable).dropPct, evaluateCable(same).dropPct);
    // Table 310.16: #2 aluminum 90 °C is 100 A.
    assert.equal(calculateAmpacity(cable), 100);
    // #2 aluminum is 90 A at 75 °C: a 125 A breaker is flagged. "#4 AWG CU" from older Auto-Builds is read too.
    const drc = row => runDRC({ trays: [], cables: [{ cable_type: 'Power', ground_size: '#6 AWG', ...row }] }).findings.filter(f => f.ruleId === 'DRC-09').map(f => f.message);
    assert.match(drc({ ...cable, ocpd_rating: 125 })[0], /#2 AWG aluminum has 90 A/);
    assert.match(drc({ tag: 'D', conductor_size: '#4 AWG CU', ocpd_rating: 125 })[0], /#4 AWG copper has 85 A/);
  });

  it('never recommends a smaller conductor for a size it had not recognized', () => {
    const cable = { conductor_size: '3-#1/0 CU', length: 900, est_load: 140, operating_voltage: 480, phases: 3 };
    const recommendation = recommendConductorForDrop(cable, 3);
    assert.ok(parseConductorSize(recommendation.conductorSize).circularMils > 105600, recommendation.conductorSize);
    assert.equal(recommendConductorForDrop({ ...cable, conductor_size: 'TBD' }, 3), null);
    const [row] = applyConductorRecommendations([{ tag: 'C', conductor_size: '3-#2 AL' }], new Map([['C', '1/0 AWG']])).cables;
    assert.deepEqual([row.conductor_size, row.conductors, row.conductor_material], ['1/0 AWG', 3, 'Aluminum']);
  });
});

describe('the price list and the route table know the sizes', () => {
  it('prices every size the sizing tools can pick', () => {
    for (const size of Object.keys(CU_COST_PER_FT)) {
      const [line] = estimateCableCosts([{ tag: size, conductor_size: size, conductors: 1, length: 100 }]);
      assert.equal(line.usedDefaultPrice, false, size);
      assert.equal(line.unitPrice, CU_COST_PER_FT[size], size);
    }
  });

  it('a saved size that is not on the list stays selected and is escaped', () => {
    assert.match(optionMarkup(['#4 AWG', '1/0 AWG'], '3-#1/0 CU'), /<option value="3-#1\/0 CU" selected>/);
    assert.equal(optionMarkup(['#4 AWG', '1/0 AWG'], '1/0 AWG').match(/<option/g).length, 2);
    assert.match(optionMarkup(['#4 AWG'], '"><b'), /value="&quot;&gt;&lt;b" selected/);
  });
});
