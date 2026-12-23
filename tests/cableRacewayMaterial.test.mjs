import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { conduitTable9Column, createCableRacewayMaterial, withRacewayMaterial } from '../analysis/cableRacewayMaterial.mjs';
import { runVoltageDropStudy } from '../analysis/voltageDropStudy.mjs';
import { applyCableSizingHighlight } from '../src/cable-schedule/sizingHighlight.js';
import { buildCableSpecFromComponent } from '../src/one-line/scheduleDataModel.mjs';
import { applyResultToCable } from '../src/routing/routeResultRows.mjs';
import { calculateVoltageDrop } from '../src/voltageDrop.js';
import { table9ConduitType } from '../src/necTable9.mjs';

// PDH Online course E426 (https://pdhonline.com/courses/e426/e426content.pdf), "250 Hp Motor at 480V/3Φ with
// 500 KCMIL Conductors": 302 A, 200 ft of copper in steel conduit, power factor 0.9, drops 4.919 V.
const feeder = {
  tag: 'F-1', conductor_size: '500 kcmil', conductor_material: 'Copper', est_load: 302, operating_voltage: 480,
  phases: 3, conductors: 3, length: 200, power_factor: 0.9, raceway_ids: ['C-1'],
};
const dropOf = (conduits, cable = feeder, more = {}) => runVoltageDropStudy([cable], { raceways: { conduits, ...more } }).results[0];

describe('the conduit a cable is assigned to decides its Table 9 column', () => {
  it('gives the published drop for a feeder assigned to a steel conduit', () => {
    ['RMC', 'IMC', 'EMT', 'RGS', 'FMC'].forEach(type => {
      const result = dropOf([{ conduit_id: 'C-1', type }]);
      assert.equal(result.dropV.toFixed(3), '4.919', type);
      assert.deepEqual([result.conduit.column, result.conduit.source, result.conduit.raceway], ['steel', 'conduit', 'C-1']);
      assert.match(result.basis, /Steel column, for conduit C-1/);
    });
  });

  it('reads the conduits of a ductbank, by their own id and by the ductbank\'s', () => {
    const ductbanks = [{ tag: 'DB-1', conduits: [{ conduit_id: 'C1', type: 'RMC' }] }, { tag: 'DB-2', conduits: [{ conduit_id: 'C1', type: 'PVC Sch 40' }] }];
    const column = cable => dropOf([], { ...feeder, ...cable }, { ductbanks }).conduit.column;
    assert.equal(column({ raceway_ids: ['DB-1-C1'] }), 'steel');
    assert.equal(column({ raceway_ids: ['DB-2-C1'] }), 'pvc');
    assert.equal(column({ raceway_ids: [], route_segments: [{ type: 'conduit', conduit_id: 'C1', ductbankTag: 'DB-2' }] }), 'pvc', 'the saved route names the ductbank');
    assert.equal(column({ raceway_ids: [], route_segments: [{ type: 'conduit', conduit_id: 'C1', ductbankTag: 'DB-1' }] }), 'steel');
  });

  it('keeps the PVC column without a conduit, and says that it was assumed', () => {
    const study = runVoltageDropStudy([{ ...feeder, raceway_ids: [] }], { raceways: {} });
    assert.equal(study.results[0].dropV.toFixed(3), '4.321');
    assert.equal(study.results[0].conduit.text, 'PVC column, assumed: no conduit is assigned to this cable');
    assert.match(study.warnings.join(' '), /1 cable\(s\) have no conduit of a known type/);
    assert.match(dropOf([]).conduit.text, /assumed: C-1 is not in the Raceway Schedule/);
    assert.match(dropOf([{ conduit_id: 'C-1' }]).conduit.text, /assumed: conduit C-1 has no type/);
  });

  it('does not call a cable in a tray an assumption, and keeps what is entered on the cable', () => {
    const tray = runVoltageDropStudy([feeder], { raceways: { trays: [{ tray_id: 'C-1' }] } });
    assert.equal(tray.results[0].conduit.source, 'tray');
    assert.deepEqual(tray.warnings, []);
    assert.equal(dropOf([], { ...feeder, raceway_ids: [], raceway_material: 'Steel' }).dropV.toFixed(3), '4.919');
    assert.equal(dropOf([{ conduit_id: 'C-1', type: 'EMT' }], { ...feeder, raceway_material: 'PVC' }).conduit.column, 'steel', 'the assigned conduit counts');
  });

  it('takes the conduit with the highest drop for a run through several', () => {
    const conduits = [{ conduit_id: 'C-1', type: 'PVC Sch 40' }, { conduit_id: 'C-2', type: 'EMT' }];
    const { conduit } = dropOf(conduits, { ...feeder, raceway_ids: ['C-1', 'C-2'] });
    assert.equal(conduit.text, 'Steel column, for conduit C-2 (EMT), taken for the whole run');
  });

  it('says nothing of a conduit where a typed resistance was used', () => {
    assert.equal(dropOf([{ conduit_id: 'C-1', type: 'RMC' }], { ...feeder, impedance_per_1000ft: 0.03 }).conduit, null);
  });
});

it('tells the material of a conduit from its type first', () => {
  assert.equal(conduitTable9Column({ type: 'EMT', material: 'PVC' }), 'steel', 'a stale material');
  assert.equal(conduitTable9Column({ type: 'RMC', material: 'Aluminum' }), 'aluminum');
  assert.equal(conduitTable9Column({ type: 'IMC', material: 'Aluminum' }), 'steel');
  assert.equal(conduitTable9Column({ type: 'PVC Sch 80', material: 'Steel' }), 'pvc');
  assert.equal(conduitTable9Column({ material: 'Steel' }), 'steel');
  assert.equal(conduitTable9Column({ type: 'Other' }), '');
});

it('reads the trade names of conduit', () => {
  ['RGS', 'GRC', 'Galvanized', 'Galvanized rigid conduit', 'IMC', 'Intermediate metal conduit', 'EMT', 'FMC', 'LFMC', 'PVC-coated RMC', 'Rigid']
    .forEach(name => assert.equal(table9ConduitType(name), 'steel', name));
  ['PVC Sch 40', 'Rigid PVC', 'Rigid nonmetallic conduit', 'ENT', 'LFNC-B', 'Fiberglass', 'nonmagnetic', ''].forEach(name => assert.equal(table9ConduitType(name), 'pvc', name));
  ['Aluminum RMC', 'Rigid aluminium', 'AL'].forEach(name => assert.equal(table9ConduitType(name), 'aluminum', name));
});

it('is used by the Cable Schedule, the One-Line and Optimal Route as well', () => {
  const conduits = [{ conduit_id: 'C-1', type: 'RMC' }];
  const percent = (4.919 / 480 * 100).toFixed(2);

  const field = value => ({ value: String(value), classList: { toggle() {} } });
  const fields = {
    conductor_size: field(feeder.conductor_size), conductor_material: field('Copper'), insulation_rating: field(90), est_load: field(302),
    operating_voltage: field(480), length: field(200), conductors: field(3), ambient_temp: field(30), voltage_drop_pct: field(''),
  };
  const row = { querySelector: selector => fields[selector.match(/name="(.*)"/)[1]] };
  applyCableSizingHighlight({ tbody: { querySelectorAll: () => [row] }, table: { getRowData: () => ({ tag: 'F-1' }) }, tableData: [feeder], conduits });
  assert.equal(fields.voltage_drop_pct.value, percent);
  assert.match(fields.voltage_drop_pct.title, /Steel column, for conduit C-1 \(RMC\)/);

  const materialOf = createCableRacewayMaterial({ conduits });
  const comps = [
    { id: 's', type: 'equipment', tag: 'S', voltage: 480, connections: [{ target: 'c' }] },
    { id: 'c', type: 'cable', label: 'F-1', cable: { ...feeder, manual_length: true, raceway_ids: undefined }, connections: [{ target: 'm', phases: 'A,B,C' }] },
    { id: 'm', type: 'load', tag: 'M', current: 302, voltage: 480, connections: [] },
  ];
  const spec = buildCableSpecFromComponent(comps[1], comps, {
    findSourceComponent: () => comps[0], hasImpedance: () => false, getComponentTag: comp => comp?.tag || '',
    parseCablePhases: source => (typeof source === 'string' ? source.split(',') : []),
    withConduit: cable => withRacewayMaterial({ ...feeder, ...cable, raceway_ids: feeder.raceway_ids }, materialOf),
  });
  assert.equal(spec.voltage_drop_pct, percent);

  const routed = { ...feeder, name: 'F-1', raceway_ids: [] };
  const segments = [{ type: 'conduit', conduit_id: 'C-1', length: 200 }];
  applyResultToCable(routed, { success: true, total_length: 200, field_routed_length: 0, tray_segments: [], route_segments: segments }, {
    voltageDrop: (cable, length) => calculateVoltageDrop(withRacewayMaterial(cable, materialOf), length, 3),
  });
  assert.equal(routed.voltage_drop_pct.toFixed(2), percent, 'the new route counts');
});
