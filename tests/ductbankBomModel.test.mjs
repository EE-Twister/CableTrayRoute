import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_DUCTBANK_BOM_ASSUMPTIONS, buildDuctbankBOM } from '../analysis/ductbankBom.mjs';
import {
  BOM_FIELD_DEFAULTS, BOM_FIELD_IDS, BOM_OPTION_DEFAULTS, bomFileName, bomSettings, bomSheets, changedBomOptions, restoredBomOptions, savedBomOptions
} from '../src/ductbank-route/bomModel.mjs';

const chosen = { includeGroundWire: true, groundWireCount: 2, groundWireWastePct: 7.5, includeRedDye: false, includeShoring: true };

describe('ductbank bill of materials settings', () => {
  it('start with the takeoff\'s own defaults', () => {
    const { linearAccessoryWastePct, ...onThePage } = DEFAULT_DUCTBANK_BOM_ASSUMPTIONS;
    assert.ok(linearAccessoryWastePct > 0, 'the one assumption without a field');
    assert.deepEqual(bomSettings(BOM_FIELD_DEFAULTS, BOM_OPTION_DEFAULTS).assumptions, onThePage);
  });

  it('come back as they were saved', () => {
    assert.deepEqual(restoredBomOptions(savedBomOptions(chosen)), chosen);
  });

  it('fill in for a page saved without them, and correct values out of range', () => {
    assert.deepEqual(restoredBomOptions({}), { ...BOM_OPTION_DEFAULTS });
    const restored = restoredBomOptions({ bomGroundWireCount: '9', bomGroundWireWaste: '-3' });
    assert.equal(restored.groundWireCount, 2);
    assert.equal(restored.groundWireWastePct, 0);
  });

  it('change one at a time, without touching the options they came from', () => {
    const on = changedBomOptions(BOM_OPTION_DEFAULTS, { toggle: 'redWarningDye', checked: true, value: 'on' });
    assert.deepEqual(on, { ...BOM_OPTION_DEFAULTS, includeRedDye: true });
    assert.equal(BOM_OPTION_DEFAULTS.includeRedDye, false);
    assert.equal(changedBomOptions(chosen, { input: 'groundWireCount', value: '1' }).groundWireCount, 1);
    assert.equal(changedBomOptions(chosen, { input: 'groundWireWastePct', value: '' }).groundWireWastePct, 0);
    assert.equal(changedBomOptions(chosen, { checked: true, value: 'on' }), null);
  });
});

describe('ductbank bill of materials Excel file', () => {
  const bom = buildDuctbankBOM({
    tag: 'DB 1/A',
    lengthFt: 100,
    depthIn: 36,
    concreteEncasement: true,
    conduits: [{ conduit_id: 'C1', conduit_type: 'PVC Sch 40', trade_size: '4', x: 3, y: 3 }],
    layout: { topPad: 3, bottomPad: 3, leftPad: 3, rightPad: 3 },
    ...bomSettings(Object.fromEntries(BOM_FIELD_IDS.map(id => [id, BOM_FIELD_DEFAULTS[id]])), chosen)
  });

  it('lists the line items, the optional ones chosen, and the assumptions', () => {
    const [items, assumptions, ...others] = bomSheets(bom, { points: [], structures: [] });
    assert.deepEqual(others, [], 'no route sheets without a route');
    assert.equal(items.rows.length, bom.rows.length + 1);
    assert.equal(items.rows[0].length, items.widths.length);
    const value = label => assumptions.rows.find(row => row[0] === label)[1];
    assert.equal(value('Route length basis'), 'Single route-length input');
    assert.equal(value('Ground wire allowance (%)'), 7.5);
    assert.equal(value('#4/0 grounding conductor'), '2 run(s)');
    assert.equal(value('Red warning dye / pigment'), 'Not included');
    assert.equal(value('Excavation shoring allowance'), 'Included');
  });

  it('adds the stations and structures of a route', () => {
    const point = { id: 'S1', stationFt: 0, eastingFt: 10, northingFt: 20, gradeElevationFt: 100, coverIn: 36 };
    const structure = { id: 'MH1', type: 'Manhole', stationFt: 50, note: 'Existing' };
    const sheets = bomSheets(bom, { points: [point], structures: [structure] });
    assert.deepEqual(sheets.map(sheet => sheet.name), ['Ductbank BOM', 'BOM Assumptions', 'Route Profile', 'Route Structures']);
    assert.deepEqual(sheets[2].rows[1], ['S1', 0, 10, 20, 100, 36]);
    assert.deepEqual(sheets[3].rows[1], ['MH1', 'Manhole', 50, 'Existing']);
  });

  it('is named after the bank', () => {
    assert.equal(bomFileName('DB 1/A'), 'DB-1-A_BOM.xlsx');
    assert.equal(bomFileName(''), 'ductbank_BOM.xlsx');
  });
});
