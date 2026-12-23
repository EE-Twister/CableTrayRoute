// What a file import stores: tags and IDs as text, quantities as numbers. After a CSV import the Equipment
// List stored kw as "6.5" and power factor as "0.88".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { installFakeTableDom } from './helpers/fakeTableDom.mjs';

installFakeTableDom();
const { readSheetRow } = await import('../tableUtils.mjs');
const { cableLengthFt } = await import('../utils/cableLength.mjs');
const { racewayLengthFt } = await import('../analysis/cableScheduleFields.mjs');
const { mapRowsToEquipment } = await import('../analysis/equipmentWorkflow.mjs');
const source = fs.readFileSync(new URL('../src/pages/equipmentlist.js', import.meta.url), 'utf8');
const columns = [...source.matchAll(/\{ key: '(\w+)', label: '[^']+',[^}]*? type: '(\w+)'/g)].map(([, key, type]) => ({ key, type }));

test('an equipment file gives numbers for quantities and text for tags', () => {
  assert.match(source, /mapRowsToEquipment\(rowsInBaseUnits\(rows, headers, mapping, table\.columns\), headers, mapping\)\.map\(row => readSheetRow\(row, table\.columns\)\)/);
  const headers = ['EquipmentID', 'Tag', 'Voltage', 'Phases', 'Electrical Input (kW)', 'Power Factor', 'Motor Nameplate Horsepower', 'Width', 'X', 'Notes'];
  const [row] = mapRowsToEquipment([[7, 501, 480, 3, '6.5', '0.88', '1,250', '4 ft', '0', '12']], headers)
    .map(entry => readSheetRow(entry, columns));
  // "4 ft" is no number. Its cell shows blank, so nothing hidden is stored.
  assert.deepEqual(row, { id: '7', tag: '501', voltage: '480', phases: '3', kw: 6.5, powerFactor: 0.88, motorNameplateHorsepower: 1250, width: '', x: 0, notes: '12' });
});

test('a file gives a number with a space between the thousands, and a length with its unit', () => {
  const measured = [{ key: 'length', type: 'number', baseUnit: 'ft' }, { key: 'kw', type: 'number' }];
  const read = (length, kw = '') => readSheetRow({ length, kw }, measured);
  assert.deepEqual(read('1 200', '1\u00a0250.5'), { length: 1200, kw: 1250.5 });
  assert.deepEqual(read('95 ft', '12 kW'), { length: 95, kw: '' });
  // 30 m / 0.3048 = 98.4252 ft
  assert.ok(Math.abs(read('30 m').length - 98.4252) < 1e-4);
  assert.equal(cableLengthFt({ length: '1 200' }), 1200);
  assert.equal(cableLengthFt({ length: '1 1/2' }), 1);
  assert.equal(racewayLengthFt({ length_ft: '1 200' }), 1200);
});

test('a voltage with a space between the thousands is one number, and two voltages stay two', async () => {
  const { readSystemVoltage } = await import('../analysis/systemVoltage.mjs');
  const { equipmentVolts } = await import('../src/equipmentWorkingSpace.mjs');
  const { componentVoltageKv } = await import('../analysis/oneLineComponentRatings.mjs');
  // Before: '13 800' was 13 V and '4 160 V' was 4 V.
  assert.deepEqual(['13 800', '4 160 V', '13,800', '480 277', '480Y/277', '12.47/7.2 kV'].map(value => readSystemVoltage(value).volts), [13800, 4160, 13800, 480, 480, 12470]);
  assert.deepEqual(['13 800 V', '480 277'].map(equipmentVolts), [13800, 480]);
  assert.equal(componentVoltageKv({ type: 'bus', voltage: '13 800' }), 13.8);
});
