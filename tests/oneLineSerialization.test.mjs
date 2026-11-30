import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_SHAPE_PROPS,
  SHAPE_PROP_KEYS,
  applyShapeDefaults,
  normalizeLowerChoice
} from '../src/one-line/shapeDefaults.mjs';
import { extractSheetSchedules, serializeDiagramState } from '../src/one-line/diagramSerialization.mjs';

const lookups = {
  propSchemas: { load: [{ name: 'kw' }, { name: 'computed', getValue: comp => `value-${comp.id}` }] },
  getCategory: comp => comp.category,
  isBusComponent: comp => comp.type === 'bus',
  isConductorSegmentComponent: comp => comp.type === 'cable',
  buildCableSpecFromComponent: comp => (comp.skip ? null : { tag: comp.tag, from_tag: 'SRC' }),
  getComponentTag: comp => (comp ? comp.tag || comp.id : '')
};

describe('One-Line annotation shape defaults', () => {
  it('normalizes choices with aliases and falls back outside the allowed set', () => {
    assert.equal(normalizeLowerChoice('ROUNDED_RECTANGLE', 'rectangle', ['rectangle', 'rounded'], { rounded_rectangle: 'rounded' }), 'rounded');
    assert.equal(normalizeLowerChoice('triangle', 'rectangle', ['rectangle', 'rounded']), 'rectangle');
    assert.equal(normalizeLowerChoice(7, 'solid', ['solid', 'dashed']), 'solid');
  });

  it('fills an empty shape from the defaults and mirrors every field into props', () => {
    const shape = { subtype: 'annotation_custom_shape', props: {} };
    applyShapeDefaults(shape, {});
    assert.equal(shape.shapeType, 'rectangle');
    assert.equal(shape.strokeWidth, DEFAULT_SHAPE_PROPS.strokeWidth);
    assert.equal(shape.width, 160);
    assert.equal(shape.height, 100);
    assert.equal(shape.cornerRadius, DEFAULT_SHAPE_PROPS.cornerRadius);
    SHAPE_PROP_KEYS.forEach(key => assert.equal(shape.props[key], shape[key], key));
  });

  it('prefers library metadata, makes circles square, and clamps radius and opacity', () => {
    const circle = { shapeType: 'circle', width: 'n/a', height: 70, props: {} };
    applyShapeDefaults(circle, { props: { strokeColor: '#ff0000' }, width: 40 });
    assert.equal(circle.strokeColor, '#ff0000');
    assert.equal(circle.width, 40);
    assert.equal(circle.height, 40);
    assert.equal(circle.cornerRadius, 12);

    const box = { width: 300, height: 20, cornerRadius: 50, fillOpacity: 4, strokeStyle: 'Dashed', props: {} };
    applyShapeDefaults(box, {});
    assert.equal(box.cornerRadius, 10);
    assert.equal(box.fillOpacity, 1);
    assert.equal(box.strokeStyle, 'dashed');
  });
});

describe('One-Line diagram save format', () => {
  const sheet = {
    name: 'Sheet 1',
    layers: [{ id: 'L1', visible: true }],
    components: [
      { id: 'src', category: 'equipment', tag: 'SRC', connections: [{ target: 'cab1' }] },
      { id: 'cab1', type: 'cable', tag: 'C-1', cable: { phases: 'ABC', conductors: 3 }, connections: [{ target: 'ld1' }] },
      { id: 'cab2', type: 'cable', tag: 'C-2', skip: true },
      {
        id: 'ld1', subtype: 'load', category: 'load', ref: 'LD-1', kw: 12, rotation: 90, flipped: 1,
        connections: [{ target: 'bus1', loading_amps: 41.256, impedance: { r: 1, x: 2 }, cable: { tag: 'CX', conductors: 4 } }]
      },
      { id: 'bus1', type: 'bus', label: 'Main bus', voltage_mag: 0.98 }
    ]
  };

  it('derives equipment, load, bus and cable schedule rows', () => {
    const schedules = extractSheetSchedules(sheet.components, lookups);
    assert.deepEqual(schedules.equipment.map(row => row.ref), ['src', 'bus1']);
    assert.deepEqual(schedules.panels.map(row => row.ref), ['bus1']);
    const load = schedules.loads[0];
    assert.equal(load.id, 'LD-1');
    assert.equal(load.kw, 12);
    assert.equal(load.computed, 'value-ld1');
    assert.equal(load.phases, 'ABC', 'phases come from the inbound cable');
    assert.equal(load.conductors, 3);
    assert.deepEqual(schedules.cables.map(row => row.tag), ['C-1', 'CX'], 'skipped specs drop out; connection cables follow');
    const connectionCable = schedules.cables[1];
    assert.equal(connectionCable.from_tag, 'ld1');
    assert.equal(connectionCable.to_tag, 'bus1');
    assert.deepEqual(connectionCable.impedance, { r: 1, x: 2 });
  });

  it('builds the saved document with copied components, defaults, schedules and layers', () => {
    const templates = [{ id: 't1' }];
    const saved = serializeDiagramState({ scenario: 'Base', version: 3, templates, scale: { unit: 'ft' }, sheets: [sheet] }, lookups);
    assert.deepEqual(saved.meta, { scenario: 'Base' });
    assert.equal(saved.version, 3);
    assert.deepEqual(saved.templates, templates);
    assert.notEqual(saved.templates[0], templates[0]);
    const [savedSheet] = saved.sheets;
    assert.equal(savedSheet.name, 'Sheet 1');
    assert.equal(savedSheet.components[0].rotation, 0);
    assert.equal(savedSheet.components[0].flipped, false);
    assert.equal(savedSheet.components[3].rotation, 90);
    assert.equal(savedSheet.components[3].flipped, true);
    assert.notEqual(savedSheet.components[0], sheet.components[0]);
    assert.deepEqual(savedSheet.layers, sheet.layers);
    assert.deepEqual(savedSheet.schedules, extractSheetSchedules(savedSheet.components, lookups));
  });
});
