import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUTO_BUILD_ASSUMPTION,
  AUTO_BUILD_LAYOUT,
  UTILITY_SOURCE_RECORD,
  applyScheduleRecordFields,
  autoBuildSummaryRows,
  autoBuiltMessage,
  buildAutoBuildPlan,
  chooseBuildSubtype,
  equipmentSubtypePreferences,
  findComponentForScheduleRecord,
  generatedComponentType,
  hasScheduleContent,
  loadSlot,
  loadSubtypePreferences,
  loadUpstreamReference
} from '../src/one-line/autoBuildModel.mjs';
import { AUTO_BUILD_DIALOG, renderAutoBuildSummary } from '../src/one-line/autoBuildView.mjs';

const normalizeScheduleIdentity = value => String(value ?? '').trim().toUpperCase();
const normalizeTagValue = value => String(value ?? '').trim();
const scheduleKeyForComponent = comp => comp.scheduleKey || null;
const findDeps = { scheduleKeyForComponent, normalizeScheduleIdentity };

const META = {
  utility: { label: 'Utility', type: 'utility_source', category: 'sources' },
  xfmr: { label: 'Transformer', type: 'transformer', category: 'equipment' },
  switchboard: { label: 'Switchboard', type: 'switchboard', category: 'equipment' },
  motor: { label: 'Motor', type: 'motor_load', category: 'load' },
  static_load: { label: 'Static Load', type: 'static_load', category: 'load' }
};
const categoryForType = type => (type === 'bus' ? 'bus' : '');

describe('One-Line Auto-Build model', () => {
  it('ignores blank schedule rows', () => {
    assert.equal(hasScheduleContent(null), false);
    assert.equal(hasScheduleContent({ id: '  ', tag: null }), false);
    assert.equal(hasScheduleContent({ id: 'MCC-1' }), true);
    assert.equal(hasScheduleContent({ kw: 0 }), true);
  });

  it('finds the drawn component for a schedule record by link or name', () => {
    const components = [
      { id: 'c1', scheduleKey: 'panel', tag: 'lp-1' },
      { id: 'c2', scheduleKey: 'load', scheduleLinks: { load: 'm-101' } },
      { id: 'c3', scheduleKey: 'equipment', equipmentRef: 'SWBD' }
    ];
    assert.equal(findComponentForScheduleRecord(components, { id: 'LP-1' }, 'equipment', findDeps)?.id, 'c1', 'panels count as equipment');
    assert.equal(findComponentForScheduleRecord(components, { tag: 'M-101' }, 'load', findDeps)?.id, 'c2');
    assert.equal(findComponentForScheduleRecord(components, { description: 'swbd' }, 'equipment', findDeps)?.id, 'c3');
    assert.equal(findComponentForScheduleRecord(components, { id: 'LP-1' }, 'load', findDeps), null);
    assert.equal(findComponentForScheduleRecord(components, { id: '' }, 'load', findDeps), null);
    assert.equal(findComponentForScheduleRecord(components, null, 'load', findDeps), null);
  });

  it('plans missing equipment, loads, a source and the provisional links', () => {
    const drawn = new Set(['SWBD']);
    const plan = buildAutoBuildPlan({
      equipment: [{ id: 'SWBD' }, { id: 'MCC-1' }, { id: '' }],
      loads: [{ id: 'M-1' }, { id: 'M-2' }],
      hasSource: false,
      isDrawn: record => drawn.has(record.id)
    });
    assert.deepEqual(plan.equipment.map(r => r.id), ['SWBD', 'MCC-1']);
    assert.deepEqual(plan.missingEquipment.map(r => r.id), ['MCC-1']);
    assert.deepEqual(plan.missingLoads.map(r => r.id), ['M-1', 'M-2']);
    assert.equal(plan.createsSource, true);
    assert.equal(plan.estimatedConnections, 3);
    const empty = buildAutoBuildPlan({ equipment: [], loads: [], hasSource: true, isDrawn: () => false });
    assert.equal(empty.estimatedConnections, 0);
    assert.equal(empty.createsSource, false);
  });

  it('chooses library symbols from preferences, record words and defaults', () => {
    assert.equal(chooseBuildSubtype(META, { category: 'sources', preferred: ['utility', 'source'] }, categoryForType), 'utility');
    assert.equal(chooseBuildSubtype(META, { category: 'equipment', record: { description: 'Main transformer' }, preferred: equipmentSubtypePreferences({ description: 'Main transformer' }) }, categoryForType), 'xfmr');
    assert.equal(chooseBuildSubtype(META, { category: 'equipment', record: { id: 'MCC-1' }, preferred: equipmentSubtypePreferences({ id: 'MCC-1' }) }, categoryForType), 'switchboard');
    assert.equal(chooseBuildSubtype(META, { category: 'load', record: { loadType: 'Motor' }, preferred: loadSubtypePreferences({ loadType: 'Motor' }) }, categoryForType), 'motor');
    assert.equal(chooseBuildSubtype({}, { category: 'load', record: { description: 'pump motor' } }, categoryForType), 'motor_load');
    assert.equal(chooseBuildSubtype({}, { category: 'load', record: { description: 'heater' } }, categoryForType), 'Equipment');
    assert.equal(chooseBuildSubtype({}, { category: 'sources' }, categoryForType), 'bus_Utility');
    assert.equal(chooseBuildSubtype({ Panel: {} }, { category: 'other' }, categoryForType), 'Panel');
  });

  it('prefers transformer symbols only for transformer records', () => {
    assert.deepEqual(equipmentSubtypePreferences({ subCategory: 'Transformer' }), ['xfmr', 'transformer']);
    assert.deepEqual(equipmentSubtypePreferences({ category: 'Panelboard' }), ['switchboard', 'panel', 'mcc', 'equipment']);
    assert.deepEqual(loadSubtypePreferences({}), ['', 'motor', 'load']);
    assert.equal(generatedComponentType(META, 'xfmr', 'equipment'), 'transformer');
    assert.equal(generatedComponentType(META, 'unknown', 'equipment'), 'equipment');
    assert.equal(generatedComponentType(META, undefined, 'static_load'), 'static_load');
  });

  it('places loads three across under the equipment column', () => {
    assert.deepEqual(AUTO_BUILD_LAYOUT, { x: 220, startY: 120, rowStep: 140, loadColumns: 3, loadColumnStep: 180, loadRowStep: 130 });
    assert.deepEqual(loadSlot(0, 400), { x: 220, y: 400 });
    assert.deepEqual(loadSlot(2, 400), { x: 580, y: 400 });
    assert.deepEqual(loadSlot(3, 400), { x: 220, y: 530 });
    assert.equal(loadUpstreamReference({ panelId: 'LP-1' }), 'LP-1');
    assert.equal(loadUpstreamReference({ source: 'SWBD', panelId: 'LP-1' }), 'SWBD');
    assert.equal(loadUpstreamReference({}), '');
  });

  it('copies record fields onto a generated component without overwriting entered values', () => {
    const comp = { id: 'n1', subtype: 'motor', voltage: '460', assumptions: [{ source: 'Other' }] };
    const link = applyScheduleRecordFields(comp, {
      id: 'M-1', description: ' Pump ', voltage: '480', phases: '3', kw: 15, source: 'MCC-1'
    }, 'load', { normalizeTagValue, now: () => '2026-11-30T00:00:00.000Z' });
    assert.equal(link, 'M-1');
    assert.equal(comp.tag, 'M-1');
    assert.equal(comp.label, 'M-1');
    assert.equal(comp.description, 'Pump');
    assert.equal(comp.voltage, '460', 'keeps the entered voltage');
    assert.equal(comp.phases, '3');
    assert.equal(comp.generated, true);
    assert.equal(comp.reviewStatus, 'assumed');
    assert.equal(comp.autoBuildSource, 'load');
    assert.equal(comp.kw, 15);
    assert.equal(comp.source, 'MCC-1');
    assert.deepEqual(comp.props, { tag: 'M-1', description: 'Pump', voltage: '460', phases: '3' });
    assert.deepEqual(comp.assumptions[1], { ...AUTO_BUILD_ASSUMPTION, createdAt: '2026-11-30T00:00:00.000Z' });

    applyScheduleRecordFields(comp, { id: 'M-1' }, 'load', { normalizeTagValue });
    assert.equal(comp.assumptions.length, 2, 'adds the Auto-Build assumption once');

    const source = { id: 'u1' };
    assert.equal(applyScheduleRecordFields(source, { ...UTILITY_SOURCE_RECORD }, 'equipment', { normalizeTagValue }), 'UTILITY');
    assert.equal(source.kw, undefined, 'load fields only for loads');
  });

  it('puts the size of the Load List row on the symbol, not the size the library gives every load', () => {
    const library = { hp: 150, pf: 0.88, efficiency: 95, load: { kw: 117.789, kvar: 63.576 } };
    const draw = (record, symbol = library) => {
      const comp = { id: 'n1', subtype: 'motor_load', ...structuredClone(symbol), props: structuredClone(symbol) };
      applyScheduleRecordFields(comp, { id: 'L-1', ...record }, 'load', { normalizeTagValue });
      assert.deepEqual(comp.load, comp.props.load);
      return comp;
    };
    // kW in the Load List is the output, so 45 kW at 90 % is 50 kW in, and at 0.8 power factor 37.5 kvar.
    const motor = draw({ kw: '45', powerFactor: '0.8', efficiency: '90' });
    assert.deepEqual(motor.load, { kw: 50, kvar: 37.5 });
    assert.deepEqual([motor.hp, motor.pf, motor.efficiency], [60.322, 0.8, 90]);
    // The property dialog works load kW out of hp and efficiency; both ways give the same.
    assert.ok(Math.abs(motor.hp * 0.746 / (motor.efficiency / 100) - motor.load.kw) < 1e-3);
    const plain = draw({ kw: 45, powerFactor: 1 });
    assert.deepEqual(plain.load, { kw: 45, kvar: 0 });
    assert.equal('efficiency' in plain || 'efficiency' in plain.props, false, 'no efficiency that nobody entered');
    const byHp = draw({ hp: 100, efficiency: 95, powerFactor: 0.9 });
    assert.deepEqual([byHp.hp, byHp.load.kw], [100, 78.526]);
    const heater = draw({ kw: 12, powerFactor: 1 }, { watts: 300000, kva: 300, pf: 1, load: { kw: 300, kvar: 0 } });
    assert.deepEqual([heater.watts, heater.kva, heater.load.kw, heater.hp], [12000, 12, 12, undefined]);
    const blank = draw({});
    assert.deepEqual([blank.load, blank.hp], [{ kw: '', kvar: '' }, '']);
  });

  it('summarizes the plan and the result', () => {
    const plan = { equipment: [1, 2], loads: [1], missingEquipment: [1], missingLoads: [], createsSource: true, estimatedConnections: 1 };
    assert.deepEqual(autoBuildSummaryRows(plan), [
      ['Schedule equipment found', '2'],
      ['Missing equipment components', '1'],
      ['Schedule loads found', '1'],
      ['Missing load components', '0'],
      ['Utility/source component needed', 'Yes'],
      ['Estimated provisional cable links', '1']
    ]);
    assert.equal(autoBuiltMessage(1), 'Auto-built 1 one-line item');
    assert.equal(autoBuiltMessage(4), 'Auto-built 4 one-line items');
  });
});

describe('One-Line Auto-Build view', () => {
  it('renders the summary rows and note', () => {
    const make = tag => ({ tag, className: '', textContent: '', children: [], append(...nodes) { this.children.push(...nodes); }, appendChild(node) { this.children.push(node); } });
    const doc = { createElement: make };
    const body = { ...make('div'), ownerDocument: doc };
    renderAutoBuildSummary(body, { equipment: [], loads: [], missingEquipment: [], missingLoads: [], createsSource: false, estimatedConnections: 0 });
    const [summary, note] = body.children;
    assert.equal(summary.className, 'auto-build-summary');
    assert.equal(summary.children.length, 6);
    assert.deepEqual(summary.children[4].children.map(child => child.textContent), ['Utility/source component needed', 'No']);
    assert.equal(note.textContent, AUTO_BUILD_DIALOG.note);
  });
});
