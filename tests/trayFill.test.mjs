import assert from 'node:assert/strict';

import {
  cableVoltageRatingV,
  channelTrayAllowableArea,
  evaluateTrayFill,
  evaluateTrayFillWithCompartments,
  isFourOOrLarger,
  normalizeTrayConstruction,
  resolveCableCompartment,
  table39222AllowableArea,
  trayFillTableReference,
} from '../analysis/trayFill.mjs';

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log('  ✓', name); }
  catch (error) { console.error('  ✗', name, error.message || error); process.exitCode = 1; }
}

function cable(overrides = {}) {
  return {
    tag: 'CBL-1',
    cable_type: 'Power',
    conductors: 3,
    conductor_size: '#2 AWG',
    cable_area: 1,
    ...overrides,
  };
}

describe('NEC 2023 selected Article 392 tray-fill evaluator', () => {
  it('retains exact edition-pinned Table 392.22(A)(1) values', () => {
    assert.equal(table39222AllowableArea(12, 'ladder'), 14);
    assert.equal(table39222AllowableArea(12, 'solid bottom'), 11);
    assert.equal(table39222AllowableArea(30, 'ladder'), 35);
    assert.equal(table39222AllowableArea(36, 'solid'), 33);
  });

  it('recognizes the 4/0 boundary without treating ordinary AWG sizes as large', () => {
assert.equal(isFourOOrLarger('4/0 AWG'), true);
assert.equal(isFourOOrLarger('3-#4 CU'), false);
    assert.equal(isFourOOrLarger('250 kcmil'), true);
    assert.equal(isFourOOrLarger('3/0 AWG'), false);
    assert.equal(isFourOOrLarger('#4 AWG'), false);
  });

  it('passes exactly at and fails immediately above the all-small ladder allowance', () => {
    const tray = { tray_id: 'TR-12', tray_type: 'Ladder', inside_width: 12, tray_depth: 4 };
    const atBoundary = evaluateTrayFill(tray, [
      cable({ tag: 'A', cable_area: 7 }),
      cable({ tag: 'B', cable_area: 7 }),
    ]);
    const aboveBoundary = evaluateTrayFill(tray, [
      cable({ tag: 'A', cable_area: 7 }),
      cable({ tag: 'B', cable_area: 7.001 }),
    ]);

    assert.equal(atBoundary.status, 'pass');
    assert.equal(atBoundary.tableColumn, 1);
    assert.equal(atBoundary.utilizationPercent, 100);
    assert.equal(aboveBoundary.status, 'fail');
    assert.ok(aboveBoundary.utilizationPercent > 100);
  });

  it('applies the ladder mixed-cable Column 2 diameter penalty', () => {
    const tray = { tray_id: 'TR-MIX', tray_type: 'Ladder', inside_width: 12, tray_depth: 6 };
    const largeArea = Math.PI * (2 / 2) ** 2;
    const result = evaluateTrayFill(tray, [
      cable({ tag: 'LARGE', conductor_size: '4/0 AWG', cable_area: largeArea }),
      cable({ tag: 'SMALL', cable_area: 11.6 }),
    ]);

    assert.equal(result.status, 'pass');
    assert.equal(result.arrangement, 'mixed-4/0-boundary');
    assert.equal(result.tableColumn, 2);
    assert.ok(Math.abs(result.allowable.smallCableAreaIn2 - 11.6) < 1e-9);
    assert.equal(result.utilizationPercent, 100);
  });

  it('applies the solid-bottom mixed-cable Column 4 diameter penalty', () => {
    const tray = { tray_id: 'TR-SOLID', tray_type: 'Solid Bottom', inside_width: 12, tray_depth: 6 };
    const largeArea = Math.PI * (2 / 2) ** 2;
    const result = evaluateTrayFill(tray, [
      cable({ tag: 'LARGE', conductor_size: '500 kcmil', cable_area: largeArea }),
      cable({ tag: 'SMALL', cable_area: 9.001 }),
    ]);

    assert.equal(result.status, 'fail');
    assert.equal(result.tableColumn, 4);
    assert.ok(Math.abs(result.allowable.smallCableAreaIn2 - 9) < 1e-9);
  });

  it('caps control/signal-only depth at six inches', () => {
    const result = evaluateTrayFill(
      { tray_id: 'TR-CTRL', tray_type: 'Ladder', inside_width: 12, tray_depth: 8 },
      [cable({ cable_type: 'Control', cable_area: 18, quantity: 2 })]
    );

    assert.equal(result.status, 'pass');
    assert.equal(result.clause, '392.22(A)(2)');
    assert.equal(result.used.depthBasisIn, 6);
    assert.equal(result.allowable.cableAreaIn2, 36);
    assert.equal(result.utilizationPercent, 100);
  });

  it('withholds a pass for single-conductor arrangements', () => {
    const result = evaluateTrayFill(
      { tray_id: 'TR-SC', tray_type: 'Ladder', inside_width: 12, tray_depth: 6 },
      [cable({ conductors: 1, conductor_size: '500 kcmil', cable_area: 1.5 })]
    );

    assert.equal(result.status, 'screening');
    assert.equal(result.evaluable, false);
    assert.equal(result.clause, '392.22(B)');
  });

  it('withholds a pass when cable area or a listed tray width is unavailable', () => {
    const missingArea = evaluateTrayFill(
      { tray_type: 'Ladder', inside_width: 12, tray_depth: 6 },
      [cable({ cable_area: undefined })]
    );
    const unlistedWidth = evaluateTrayFill(
      { tray_type: 'Ladder', inside_width: 15, tray_depth: 6 },
      [cable()]
    );

    assert.equal(missingArea.status, 'incomplete');
    assert.match(missingArea.missingInputs.join(' '), /outside diameter/i);
    assert.equal(unlistedWidth.status, 'incomplete');
    assert.match(unlistedWidth.issues[0].message, /interpolation is not performed/i);
  });
});

describe('Compartment-aware tray fill (barrier-separated trays)', () => {
  const tray = {
    tray_id: 'TR-2C', tray_type: 'Ladder', inside_width: 24, tray_depth: 6, num_slots: 2,
    slot_groups: { 0: 'Zone 1 - Power', 1: 'Zone 2 - Control' },
  };

  it('returns the single-tray result unchanged when there is one compartment', () => {
    const single = { tray_id: 'TR-1', tray_type: 'Ladder', inside_width: 12, tray_depth: 6 };
    assert.deepEqual(evaluateTrayFillWithCompartments(single, [cable()]), evaluateTrayFill(single, [cable()]));
  });

  it('resolves compartments by slot index, then slot-group label, then one-based zone', () => {
    const groups = new Map([[0, 'Zone 1 - Power'], [1, 'Zone 2 - Control']]);
    assert.equal(resolveCableCompartment({ slot_index: 1, zone: 1 }, 2, groups), 1);
    assert.equal(resolveCableCompartment({ allowed_cable_group: 'Zone 2 - Control' }, 2, groups), 1);
    assert.equal(resolveCableCompartment({ zone: 1 }, 2, groups), 0);
    assert.equal(resolveCableCompartment({ zone: 3 }, 2, groups), null, 'out-of-range zone is unresolved');
    assert.equal(resolveCableCompartment({}, 2, groups), null);
  });

  it('is governed by the fullest compartment, not the whole-tray average', () => {
    // 10 in2 in a 12 in compartment (14 in2 allowance) is 71 %; over the
    // whole 24 in tray (28 in2) it would read as only 36 %.
    const cables = [
      cable({ tag: 'P1', cable_area: 10, zone: 1 }),
      cable({ tag: 'C1', cable_area: 1, zone: 2 }),
    ];
    const result = evaluateTrayFillWithCompartments(tray, cables);
    assert.equal(result.status, 'pass');
    assert.equal(result.compartmented, true);
    assert.equal(result.governingCompartment, 'Zone 1 - Power');
    assert.ok(Math.abs(result.utilizationPercent - (10 / 14) * 100) < 0.01, `${result.utilizationPercent}`);
    assert.equal(result.compartments.length, 2);
    assert.ok(evaluateTrayFill(tray, cables).utilizationPercent < 40, 'whole-tray figure understates it');
  });

  it('fails when any compartment exceeds its allowance', () => {
    const result = evaluateTrayFillWithCompartments(tray, [
      cable({ tag: 'P1', cable_area: 15, zone: 1 }),
      cable({ tag: 'C1', cable_area: 1, zone: 2 }),
    ]);
    assert.equal(result.status, 'fail');
    assert.equal(result.governingCompartment, 'Zone 1 - Power');
  });

  it('is incomplete, not a pass, when a cable has no compartment', () => {
    const result = evaluateTrayFillWithCompartments(tray, [
      cable({ tag: 'P1', cable_area: 1, zone: 1 }),
      cable({ tag: 'LOOSE', cable_area: 1 }),
    ]);
    assert.equal(result.status, 'incomplete');
    assert.equal(result.evaluable, false);
    assert.equal(result.utilizationPercent, null);
    assert.deepEqual(result.unresolvedCables, ['LOOSE']);
    assert.match(result.issues[0].message, /not assigned to one of the 2 compartments/);
  });

  it('keeps the full result shape for an empty or wholly unassigned compartmented tray', () => {
    const empty = evaluateTrayFillWithCompartments(tray, []);
    const loose = evaluateTrayFillWithCompartments(tray, [cable({ tag: 'A' }), cable({ tag: 'B' })]);
    for (const result of [empty, loose]) {
      assert.equal(result.status, 'incomplete');
      assert.equal(result.evaluable, false);
      assert.equal(typeof result.clause, 'string');
      assert.equal(typeof result.arrangement, 'string');
      assert.ok(Array.isArray(result.missingInputs) && result.missingInputs.length > 0);
      assert.deepEqual(result.used, {});
      assert.deepEqual(result.allowable, {});
      assert.ok(result.basis);
    }
    assert.ok(empty.missingInputs.includes('assigned cables'));
    assert.deepEqual(loose.unresolvedCables, ['A', 'B']);
    assert.ok(loose.missingInputs.includes('A: compartment assignment'));
  });
});


describe('Channel trays, NEC 2023 392.22(A)(5) and (A)(6)', () => {
  function cables(count, overrides = {}) {
    return Array.from({ length: count }, (_, index) => cable({ tag: `CH-${index + 1}`, cable_area: undefined, od: 0.6, ...overrides }));
  }

  it('classifies channel trays before ventilated or solid trays', () => {
    assert.equal(normalizeTrayConstruction('Ventilated Channel'), 'ventilated-channel');
    assert.equal(normalizeTrayConstruction('solid_channel'), 'solid-channel');
    assert.equal(normalizeTrayConstruction('Ventilated Trough'), 'ladder');
    assert.equal(normalizeTrayConstruction('Solid Bottom (40 % fill)'), 'solid');
    assert.equal(normalizeTrayConstruction('Ventilated Trough / Channel Tray'), '', 'trough-or-channel label is ambiguous');
    assert.equal(normalizeTrayConstruction('Channel'), '', 'channel without ventilated/solid is ambiguous');
  });

  it('retains the Table 392.22(A)(5) and (A)(6) values for one cable and more than one', () => {
    assert.equal(channelTrayAllowableArea(3, 'Ventilated Channel', 1), 2.3);
    assert.equal(channelTrayAllowableArea(4, 'Ventilated Channel', 2), 2.5);
    assert.equal(channelTrayAllowableArea(6, 'Ventilated Channel', 1), 7.0);
    assert.equal(channelTrayAllowableArea(6, 'Ventilated Channel', 20), 3.8);
    assert.equal(channelTrayAllowableArea(2, 'Solid Channel', 1), 1.3);
    assert.equal(channelTrayAllowableArea(3, 'Solid Channel', 2), 1.1);
    assert.equal(channelTrayAllowableArea(4, 'Solid Channel', 1), 3.7);
    assert.equal(channelTrayAllowableArea(6, 'Solid Channel', 3), 3.2);
    assert.equal(channelTrayAllowableArea(2, 'Ventilated Channel', 1), null, '2 in is not a ventilated channel width');
    assert.equal(table39222AllowableArea(6, 'Ventilated Channel'), null, 'channel never reads Table 392.22(A)(1)');
  });

  it('fails 20 cables of 0.6 in OD in a 6 in ventilated channel against Column 2 (3.8 in²)', () => {
    const result = evaluateTrayFill({ tray_id: 'CH-6', tray_type: 'Ventilated Channel', inside_width: 6 }, cables(20));
    assert.equal(result.status, 'fail');
    assert.equal(result.construction, 'ventilated-channel');
    assert.equal(result.clause, '392.22(A)(5)(b)');
    assert.equal(result.tableColumn, 2);
    assert.equal(trayFillTableReference(result), 'Table 392.22(A)(5) Column 2');
    assert.equal(result.allowable.cableAreaIn2, 3.8);
    assert.ok(Math.abs(result.used.cableAreaIn2 - 20 * Math.PI * 0.09) < 1e-9);
    assert.ok(Math.abs(result.utilizationPercent - 148.8) < 0.05);
  });

  it('checks a single cable in a ventilated channel against Column 1', () => {
    const tray = { tray_id: 'CH-4', tray_type: 'Ventilated Channel', inside_width: 4 };
    const atLimit = evaluateTrayFill(tray, [cable({ tag: 'ONE', cable_area: 4.5, conductor_size: '' })]);
    const twoSmall = evaluateTrayFill(tray, [cable({ tag: 'A', cable_area: 1.3 }), cable({ tag: 'B', cable_area: 1.3 })]);
    assert.equal(atLimit.status, 'pass', 'conductor size is not needed for a channel table');
    assert.equal(atLimit.clause, '392.22(A)(5)(a)');
    assert.equal(atLimit.tableColumn, 1);
    assert.equal(atLimit.utilizationPercent, 100);
    assert.equal(twoSmall.status, 'fail', '2.6 in² of two cables exceeds the 2.5 in² Column 2 area');
    assert.equal(twoSmall.tableColumn, 2);
  });

  it('uses the solid channel table, counting physical cables for one versus more than one', () => {
    const tray = { tray_id: 'SCH-3', tray_type: 'Solid Channel', inside_width: 3 };
    const one = evaluateTrayFill(tray, [cable({ cable_area: 1.9 })]);
    const pair = evaluateTrayFill(tray, [cable({ cable_area: 0.6, quantity: 2 })]);
    assert.equal(one.status, 'pass');
    assert.equal(one.clause, '392.22(A)(6)(a)');
    assert.equal(one.allowable.cableAreaIn2, 2.0);
    assert.equal(pair.status, 'fail', '1.2 in² of two cables exceeds the 1.1 in² Column 2 area');
    assert.equal(pair.clause, '392.22(A)(6)(b)');
    assert.equal(trayFillTableReference(pair), 'Table 392.22(A)(6) Column 2');
  });

  it('applies the channel table to control/signal cables and reports unlisted channel widths', () => {
    const control = evaluateTrayFill(
      { tray_id: 'CH-CTRL', tray_type: 'Ventilated Channel', inside_width: 6, tray_depth: 3 },
      [cable({ cable_type: 'Control', cable_area: 2 }), cable({ tag: 'CBL-2', cable_type: 'Control', cable_area: 2 })]
    );
    const unlisted = evaluateTrayFill({ tray_type: 'Solid Channel', inside_width: 5 }, [cable()]);
    assert.equal(control.status, 'fail');
    assert.equal(control.clause, '392.22(A)(5)(b)');
    assert.equal(unlisted.status, 'incomplete');
    assert.match(unlisted.issues[0].message, /Table 392\.22\(A\)\(6\) channel width/);
  });
});

describe('Cables rated over 2000 V, NEC 2023 392.22(C)', () => {
  function mv(count, overrides = {}) {
    return Array.from({ length: count }, (_, index) => cable({
      tag: `MV-${index + 1}`, cable_area: undefined, od: 1.0, conductor_size: '#2 AWG', voltage_rating: '15kV', ...overrides,
    }));
  }

  it('reads the cable voltage rating from cable_rating or voltage_rating text', () => {
    assert.equal(cableVoltageRatingV({ voltage_rating: '15kV' }), 15000);
    assert.equal(cableVoltageRatingV({ voltage_rating: '0.6/1kV' }), 1000);
    assert.equal(cableVoltageRatingV({ cable_rating: 600 }), 600);
    assert.equal(cableVoltageRatingV({ cable_rating: '5 kV' }), 5000);
    assert.equal(cableVoltageRatingV({ voltage_rating: '600V' }), 600);
    assert.equal(cableVoltageRatingV({}), null);
  });

  it('fails 14 cables of 1.0 in OD at 15 kV in a 12 in ladder tray (sum of diameters 14 in > 12 in), not the 78.5 % area result', () => {
    const result = evaluateTrayFill({ tray_id: 'TR-MV', tray_type: 'Ladder', inside_width: 12, tray_depth: 4 }, mv(14));
    assert.equal(result.status, 'fail');
    assert.equal(result.clause, '392.22(C)');
    assert.equal(result.arrangement, 'over-2000V-single-layer');
    assert.equal(result.tableColumn, null);
    assert.equal(result.used.cableDiameterIn, 14);
    assert.equal(result.allowable.cableDiameterIn, 12);
    assert.ok(Math.abs(result.utilizationPercent - 116.667) < 0.001);
    assert.ok(result.issues.some(issue => issue.code === 'TRAY-FILL-MV-SINGLE-LAYER'));
  });

  it('passes at the tray width and includes single conductors and quantities in the sum', () => {
    const result = evaluateTrayFill(
      { tray_id: 'TR-MV-S', tray_type: 'Solid Bottom', inside_width: 12 },
      [...mv(6, { conductor_size: '' }), cable({ tag: 'SC', conductors: 1, od: 1.0, cable_area: undefined, cable_rating: 5000, quantity: 6 })]
    );
    assert.equal(result.status, 'pass');
    assert.equal(result.clause, '392.22(C)');
    assert.equal(result.used.cableDiameterIn, 12);
    assert.equal(result.utilizationPercent, 100);
  });

  it('withholds a pass when cables over 2000 V share the section with lower-rated or unrated cables', () => {
    const result = evaluateTrayFill(
      { tray_id: 'TR-MIX-V', tray_type: 'Ladder', inside_width: 24, tray_depth: 4 },
      [...mv(2), cable({ tag: 'LV', voltage_rating: '600V' })]
    );
    assert.equal(result.status, 'screening');
    assert.equal(result.evaluable, false);
    assert.equal(result.clause, '392.20(B)');
    assert.match(result.issues[0].message, /LV/);
  });

  it('withholds a pass for cables over 2000 V in a channel tray', () => {
    const result = evaluateTrayFill({ tray_type: 'Ventilated Channel', inside_width: 6 }, mv(1, { od: 0.8 }));
    assert.equal(result.status, 'screening');
    assert.equal(result.arrangement, 'over-2000V-channel');
  });

  it('leaves cables rated 2000 V or less, or unrated, on the Table 392.22(A)(1) area rule', () => {
    const tray = { tray_id: 'TR-LV', tray_type: 'Ladder', inside_width: 12, tray_depth: 4 };
    const rated = evaluateTrayFill(tray, [cable({ cable_area: 7, voltage_rating: '2000V' }), cable({ tag: 'B', cable_area: 7, cable_rating: 600 })]);
    const unrated = evaluateTrayFill(tray, [cable({ cable_area: 7 }), cable({ tag: 'B', cable_area: 7 })]);
    for (const result of [rated, unrated]) {
      assert.equal(result.status, 'pass');
      assert.equal(result.clause, '392.22(A)(1)(b)');
      assert.equal(result.tableColumn, 1);
      assert.equal(trayFillTableReference(result), 'Table 392.22(A)(1) Column 1');
      assert.equal(result.utilizationPercent, 100);
    }
  });
});
