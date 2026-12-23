// What a file import stores: tags and IDs as text, quantities as numbers. After a CSV import the Equipment
// List stored kw as "6.5" and power factor as "0.88".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { installFakeTableDom } from './helpers/fakeTableDom.mjs';

installFakeTableDom();
const { readSheetRow } = await import('../tableUtils.mjs');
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
