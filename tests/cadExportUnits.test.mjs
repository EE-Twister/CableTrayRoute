/**
 * Units and axes of the DXF and IFC files bimExport.mjs writes. The schedules are in
 * feet with Z up. The DXF named no unit, and the IFC put each element at twice its
 * distance from the origin: its placement and its line both held the start point.
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { buildIFC, exportRoutesDXF } from '../bimExport.mjs';
import { exportDXF } from '../exporters/dxf.js';

async function savedFile(run) {
  const saved = { document: globalThis.document, URL: globalThis.URL };
  let blob;
  globalThis.document = { createElement: () => ({ click() {} }) };
  globalThis.URL = { createObjectURL(value) { blob = value; return 'blob:test'; }, revokeObjectURL() {} };
  try { run(); return await blob.text(); } finally { Object.assign(globalThis, saved); }
}

it('writes routes to DXF in feet, says so, and keeps X, Y and Z', async () => {
  const text = await savedFile(() => exportRoutesDXF([{ segments: [{ start: [0, 0, 10], end: [40, 5, 10] }] }]));
  assert.match(text, /\$INSUNITS\n70\n2\n/); // 2 = feet
  assert.match(text, /LINE\n8\n0\n10\n0\n20\n0\n30\n10\n11\n40\n21\n5\n31\n10/);
});

it('writes the one-line to DXF the right way up, without a unit', async () => {
  // The utility is above the motor on the sheet: smaller y there, larger y in DXF.
  const text = await savedFile(() => exportDXF([{ x: 100, y: 40, subtype: 'utility' }, { x: 100, y: 300, subtype: 'motor' }]));
  assert.match(text, /\$INSUNITS\n70\n0\n/);
  assert.match(text, /20\n-40\n[\s\S]*utility[\s\S]*20\n-300\n[\s\S]*motor/);
});

it('places an IFC tray once, in metres', () => {
  const step = buildIFC([], [], [{ tray_id: 'TR-1', start_x: 100, start_y: 0, start_z: 10, end_x: 140, end_y: 0, end_z: 10 }]);
  assert.match(step, /IFCSIUNIT\(\*,\.LENGTHUNIT\.,\$,\.METRE\.\)/);
  // Placed at 100 ft = 30.48 m, 10 ft = 3.048 m; the line runs 40 ft = 12.192 m from there.
  const points = [...step.matchAll(/IFCCARTESIANPOINT\(\(([^)]*)\)\)/g)].map(match => match[1].split(',').map(Number)).slice(-3);
  assert.deepEqual(points, [[30.48, 0, 3.048], [0, 0, 0], [12.192, 0, 0]]);
});
