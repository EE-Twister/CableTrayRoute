import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyConductorRecommendations, proportionalEgcSize, requiredEgcSize } from '../analysis/egcSizing.mjs';
import { conductorSizeKey } from '../utils/conductorSize.mjs';
import { runDRC, DRC_SEVERITY } from '../analysis/designRuleChecker.mjs';

const drc = (cable, ruleId) => runDRC({
  trays: [], trayCableMap: {},
  cables: [{ name: 'C1', cable_type: 'Power', conductor_material: 'Copper', ground_material: 'Copper', conductors: 3, length: 100, ...cable }]
}).findings.filter(finding => finding.ruleId === ruleId);

describe('EGC growth with the phase conductors (NEC 250.122(B))', () => {
  it('matches the published example', () => {
    // 40 A circuit, #8 raised to #6: 26240 / 16510 = 1.589; #10 EGC 10380 x 1.589 = 16497 cmil -> #8 (16510).
    assert.equal(proportionalEgcSize({ baseSize: '#10 AWG', fromSize: '#8 AWG', toSize: '#6 AWG' }), '#8 AWG');
    assert.equal(proportionalEgcSize({ baseSize: '#12 AWG', fromSize: '#12 AWG', toSize: '#6 AWG' }), '#6 AWG', 'full-size EGC stays full size');
    // 10 mm² is 19735 cmil, not #10: 10380 x 26240 / 19735 = 13801 cmil -> #8.
    assert.equal(proportionalEgcSize({ baseSize: '#10 AWG', fromSize: '10 mm²', toSize: '#6 AWG' }), '#8 AWG');
    assert.equal(proportionalEgcSize({ baseSize: '#10 AWG', fromSize: '10 mm', toSize: '#6 AWG' }), null);
    assert.equal(requiredEgcSize('100 A'), '#8 AWG');
  });

  it('applying a voltage-drop recommendation raises the recorded EGC', () => {
    const cables = [
      { tag: 'A', conductor_size: '#8 AWG', ground_size: '#10 AWG', ocpd_rating: 40 },
      { tag: 'B', conductor_size: '#8 AWG' },
      { tag: 'C', conductor_size: '#8 AWG', ground_size: '#10 AWG' },
      { tag: 'D', conductor_size: '#4 AWG', ground_size: '#12 AWG', ocpd_rating: 60 }
    ];
    const result = applyConductorRecommendations(cables, new Map([['A', '#6 AWG'], ['B', '#6 AWG'], ['D', '#2 AWG']]));
    assert.deepEqual([result.cables[0].conductor_size, result.cables[0].ground_size], ['#6 AWG', '#8 AWG']);
    assert.equal(result.cables[1].ground_size, undefined, 'no EGC is invented');
    assert.match(result.changes[1].egcNote, /no EGC size recorded/);
    assert.equal(result.cables[2], cables[2], 'rows without a recommendation are untouched');
    // D: the recorded #12 is below the #10 minimum for 60 A. 10380 x 66360 / 41740 = 16502 cmil -> #8.
    assert.equal(result.cables[3].ground_size, '#8 AWG');
    assert.equal(cables[0].ground_size, '#10 AWG', 'the input rows are not changed');
  });
});

describe('Table 250.122 to 6000 A, copper and aluminum', () => {
  it('matches the published table', () => {
    // Rows of the NFPA fact sheet cited in analysis/egcSizing.mjs.
    const rows = [[15, '14', '12'], [20, '12', '10'], [60, '10', '8'], [100, '8', '6'], [200, '6', '4'], [300, '4', '2'],
      [400, '3', '1'], [500, '2', '1/0'], [600, '1', '2/0'], [800, '1/0', '3/0'], [1000, '2/0', '4/0'], [1200, '3/0', '250'],
      [1600, '4/0', '350'], [2000, '250', '400'], [2500, '350', '600'], [3000, '400', '600'], [4000, '500', '750'],
      [5000, '700', '1250'], [6000, '800', '1250']];
    rows.forEach(([amps, copper, aluminum]) => {
      assert.equal(conductorSizeKey(requiredEgcSize(amps)), copper, `${amps} A copper`);
      assert.equal(conductorSizeKey(requiredEgcSize(amps, 'aluminum')), aluminum, `${amps} A aluminum`);
    });
    assert.equal(requiredEgcSize(1201), '4/0 AWG', 'a rating between rows takes the next row up');
    assert.equal(requiredEgcSize(6001), null);
  });

  it('DRC-04 finds a #14 ground on 1600 A, and checks aluminum', () => {
    const feeder = { conductor_size: '600 kcmil', parallel_count: 4, ocpd_rating: 1600 };
    const [small] = drc({ ...feeder, ground_size: '#14 AWG' }, 'DRC-04');
    assert.equal(small.severity, DRC_SEVERITY.ERROR);
    assert.match(small.message, /#14 AWG .* copper EGC minimum of 4\/0 AWG for a 1600 A/);
    assert.deepEqual(drc({ ...feeder, ground_size: '4/0 AWG' }, 'DRC-04'), []);
    const [aluminum] = drc({ ...feeder, ground_size: '4/0 AWG', ground_material: 'Aluminum' }, 'DRC-04');
    assert.match(aluminum.message, /aluminum EGC minimum of 350 kcmil/);
    assert.match(drc({ ...feeder, ground_size: '4/0 AWG AL', ground_material: '' }, 'DRC-04')[0].message, /aluminum EGC minimum/);
    assert.match(drc({ ...feeder, ground_size: '500 kcmil', ocpd_rating: 6500 }, 'DRC-04')[0].message, /ends at 6000 A/);
    assert.match(drc({ ...feeder, ground_size: '35 mm' }, 'DRC-04')[0].message, /was not checked/);
  });
});

describe('DRC-04 and upsized phase conductors', () => {
  const base = { ocpd_rating: 40, terminal_temp_rating: 75, ground_size: '#10 AWG' };

  it('warns when the EGC was not increased with the phase conductors', () => {
    const [finding, ...rest] = drc({ ...base, conductor_size: '#6 AWG' }, 'DRC-04');
    assert.equal(rest.length, 0);
    assert.equal(finding.severity, DRC_SEVERITY.WARNING);
    assert.equal(finding.reference, 'NEC 250.122(B)');
    assert.match(finding.message, /#6 AWG .* #8 AWG would carry .* calls for #8 AWG/);
  });

  it('passes when the EGC grew too, or nothing was increased', () => {
    assert.deepEqual(drc({ ...base, conductor_size: '#6 AWG', ground_size: '#8 AWG' }, 'DRC-04'), []);
    assert.deepEqual(drc({ ...base, conductor_size: '#8 AWG' }, 'DRC-04'), []);
    assert.deepEqual(drc({ ...base }, 'DRC-04'), []);
  });

  it('does not count an increase that the row\'s ambient temperature needs (310.15(B))', () => {
    // 90 C insulation at 60 C ambient (0.71): #8 is 55 x 0.71 = 39 A < 40 A; #6 is 75 x 0.71 = 53 A.
    assert.deepEqual(drc({ ...base, conductor_size: '#6 AWG', ambient_temp: 60, insulation_rating: 90 }, 'DRC-04'), []);
  });

  it('never asks for an EGC larger than the phase conductors (250.122(A), (D))', () => {
    // #14 motor circuit on a 30 A breaker: the table says #10, the phase conductors cap it at #14.
    const motor = { conductor_size: '#14 AWG', ground_size: '#14 AWG', ocpd_rating: 30, est_load: 11, load_type: 'Motor' };
    assert.deepEqual(drc(motor, 'DRC-04'), []);
    assert.equal(drc({ ...motor, ground_size: '#16 AWG' }, 'DRC-04')[0].severity, DRC_SEVERITY.ERROR);
  });

  it('still checks the increase on a motor cable with no load entered', () => {
    // 40 A breaker: #8 (40 A at 60 C) is enough, #6 is installed, and the #10 EGC was not increased.
    const row = { ...base, conductor_size: '#6 AWG', ground_size: '#10 AWG', load_type: 'Motor', est_load: '' };
    assert.match(drc(row, 'DRC-04')[0].message, /250\.122\(B\) calls for #8 AWG/);
  });

  it('says when an aluminum EGC passes only because the copper phases are as small', () => {
    // 20 A: Table 250.122 lists #12 copper or #10 aluminum.
    const al = { conductor_size: '#12 AWG', ground_size: '#12 AWG', ground_material: 'Aluminum', ocpd_rating: 20, est_load: 15 };
    const [finding] = drc(al, 'DRC-04');
    assert.equal(finding.severity, DRC_SEVERITY.WARNING);
    assert.match(finding.message, /below the NEC Table 250\.122 aluminum size of #10 AWG/);
    assert.deepEqual(drc({ ...al, ground_size: '#10 AWG' }, 'DRC-04'), []);
    assert.deepEqual(drc({ ...al, ground_material: 'Copper' }, 'DRC-04'), []);
  });

  it('reads the 300 and 600 kcmil EGC sizes that a voltage-drop increase can give', () => {
    assert.equal(drc({ conductor_size: '600 kcmil', ground_size: '300 kcmil' }, 'DRC-04').length, 0);
  });
});

describe('DRC-09 and motor circuits (NEC 240.4(G))', () => {
  const motor = { conductor_size: '#4 AWG', ground_size: '#6 AWG', est_load: 52, load_type: 'Motor' };

  it('accepts a breaker up to 250% of the motor load', () => {
    assert.deepEqual(drc({ ...motor, ocpd_rating: 150 }, 'DRC-09'), []); // 52 x 2.5 = 130 -> 150 A
    assert.match(drc({ ...motor, ocpd_rating: 250 }, 'DRC-09')[0].message, /above 250 % of its 52 A load \(150 A\)/);
    assert.ok(drc({ ...motor, load_type: '', ocpd_rating: 150 }, 'DRC-09').length > 0, 'other circuits keep the check');
  });

  it('checks the conductor against 125% of the motor current, since the breaker does not', () => {
    // 52 x 1.25 = 65 A. #14 Cu is 15 A. #6 Cu is 55 A at 60 C and 65 A at 75 C, which design B, C and D motors may use.
    const small = drc({ ...motor, conductor_size: '#14 AWG', ground_size: '#14 AWG', ocpd_rating: 150 }, 'DRC-09');
    assert.equal(small[0].severity, DRC_SEVERITY.ERROR);
    assert.match(small[0].message, /15 A ampacity at the 60C terminal column, below 125 % of its 52 A load \(65 A\)/);
    assert.equal(drc({ ...motor, conductor_size: '#6 AWG', ocpd_rating: 150 }, 'DRC-09')[0].severity, DRC_SEVERITY.WARNING);
    assert.deepEqual(drc({ ...motor, conductor_size: '#6 AWG', ocpd_rating: 150, terminal_temp_rating: 75 }, 'DRC-09'), []);
  });

  it('does not pass a motor cable with no load entered', () => {
    const [finding] = drc({ ...motor, conductor_size: '#14 AWG', est_load: '', ocpd_rating: 1600 }, 'DRC-09');
    assert.equal(finding.notEvaluated, true);
    assert.match(finding.message, /no load current is entered/);
    // #4 Cu is 70 A at 60 C: a 70 A breaker protects it, so it is large enough whatever the motor draws.
    assert.deepEqual(drc({ ...motor, est_load: '', ocpd_rating: 70 }, 'DRC-09'), []);
  });

  it('reads a blank Load Type from the Load List, as the Cable Schedule does', () => {
    const row = { tag: 'C1', cable_type: 'Power', ...motor, load_type: '', to_tag: 'M-1', ocpd_rating: 150 };
    const check = equipment => runDRC({ trays: [], cables: [row], equipment }).findings.filter(f => f.ruleId === 'DRC-09');
    assert.deepEqual(check([{ tag: 'M-1', loadType: 'Motor' }]), []);
    assert.equal(check([{ tag: 'M-1', loadType: 'HVAC' }]).length, 1);
    // A heater on a contactor in the MCC is not a motor: its breaker must protect the #4 (70 A < 150 A).
    assert.equal(check([{ tag: 'M-1', loadType: 'Heater', mccUnitType: 'starter', starterType: 'fvnr' }]).length, 1);
    assert.deepEqual(check([{ tag: 'M-1', loadType: 'HVAC', mccUnitType: 'starter', starterType: 'fvnr' }]), []);
  });

  it('uses the 75 C column above 100 A (NEC 110.14(C)(1))', () => {
    // 2/0 Cu is 175 A at 75 C (145 A at 60 C) on a 175 A breaker.
    assert.deepEqual(drc({ conductor_size: '2/0 AWG', ground_size: '#6 AWG', ocpd_rating: 175 }, 'DRC-09'), []);
  });
});
