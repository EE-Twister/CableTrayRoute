import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildComponentMeta,
  convertDefinitionProps,
  definitionKey,
  registerComponentDefinition
} from '../src/one-line/componentDefinitionModel.mjs';

const compKey = (type, subtype) => `${type}_${subtype}`;

function makeHelpers(overrides = {}) {
  return {
    compKey,
    paletteCategories: new Set(['equipment', 'load', 'bus']),
    categoryForType: type => (type === 'motor' ? 'load' : 'equipment'),
    resolveIconSource: (icon, symbol) => icon || symbol || 'default.svg',
    resolveAlternateIconSource: icon => icon || null,
    normalizeRotation: rotation => Number(rotation) || 0,
    defaultRotationForType: () => 90,
    symbolGeometry: () => ({ width: 40, height: 20, ports: [{ x: 0, y: 0 }] }),
    normalizePorts: (category, ports, type, subtype, width, height) => (ports || []).map(p => ({ ...p, width, height })),
    inferSchemaFromProps: props => Object.keys(props).map(name => ({ name })),
    defaultWidth: 80,
    defaultHeight: 60,
    ...overrides
  };
}

function makeRegistry() {
  return { componentMeta: {}, subtypeCategory: {}, componentTypes: {}, propSchemas: {} };
}

describe('Component definition props', () => {
  it('renames kV keys to volts and scales numbers', () => {
    assert.deepEqual(
      convertDefinitionProps({ kv: 13.8, kv_primary: 4.16, secondary_kv: 0.48, label_kv: 'n/a', rating: 5 }),
      { volts: 13800, volts_primary: 4160, secondary_volts: 480, label_volts: 'n/a', rating: 5 }
    );
  });

  it('deep-copies object values and tolerates missing props', () => {
    const source = { nested: { a: [1, 2] }, none: null };
    const copy = convertDefinitionProps(source);
    assert.deepEqual(copy, source);
    assert.notEqual(copy.nested, source.nested);
    assert.deepEqual(convertDefinitionProps(undefined), {});
  });
});

describe('Component definition key', () => {
  it('uses type, then category, then subtype as the base', () => {
    assert.equal(definitionKey({ type: 'motor', subtype: 'M1' }, compKey), 'motor_M1');
    assert.equal(definitionKey({ category: 'load', subtype: ' M2 ' }, compKey), 'load_M2');
    assert.equal(definitionKey({ subtype: 'X' }, compKey), 'X_X');
  });

  it('is null without a subtype or a definition', () => {
    assert.equal(definitionKey({ type: 'motor', subtype: '  ' }, compKey), null);
    assert.equal(definitionKey(null, compKey), null);
    assert.equal(definitionKey('text', compKey), null);
  });
});

describe('Component meta', () => {
  it('builds meta from a library definition', () => {
    const meta = buildComponentMeta(
      { type: 'motor', subtype: 'M1', label: 'Motor', category: 'Load', props: { kv: 0.48 }, ports: [{ x: 1, y: 2 }], icon: 'm.svg', width: 50, source: 'builtin' },
      'motor_M1',
      makeHelpers()
    );
    assert.equal(meta.category, 'load');
    assert.equal(meta.label, 'Motor');
    assert.deepEqual(meta.props, { volts: 480 });
    assert.equal(meta.width, 50);
    assert.equal(meta.height, 20);
    assert.deepEqual(meta.ports, [{ x: 1, y: 2, width: 50, height: 20 }]);
    assert.equal(meta.defaultRotation, 90);
    assert.equal(meta.source, 'builtin');
    assert.equal(meta.isCustom, false);
    assert.equal('iconIEC' in meta, false);
    assert.equal('hidden' in meta, false);
  });

  it('falls back to the category for the type and to the symbol geometry', () => {
    const meta = buildComponentMeta({ type: 'motor', subtype: 'M1', category: 'unknown' }, 'motor_M1', makeHelpers());
    assert.equal(meta.category, 'load');
    assert.equal(meta.label, 'motor_M1');
    assert.deepEqual(meta.ports, [{ x: 0, y: 0, width: 40, height: 20 }]);
  });

  it('uses the default size when nothing gives one', () => {
    const meta = buildComponentMeta(
      { type: 'motor', subtype: 'M1' },
      'motor_M1',
      makeHelpers({ symbolGeometry: () => null })
    );
    assert.equal('width' in meta, false);
    assert.deepEqual(meta.ports, []);
    const seen = [];
    buildComponentMeta({ type: 'motor', subtype: 'M1' }, 'motor_M1', makeHelpers({
      symbolGeometry: () => null,
      normalizePorts: (...args) => { seen.push(args.slice(4)); return []; }
    }));
    assert.deepEqual(seen, [[80, 60]]);
  });

  it('marks custom and hidden definitions and keeps the IEC icon', () => {
    const meta = buildComponentMeta(
      { type: 'motor', subtype: 'M1', isCustom: true, hidden: true, iconIEC: 'iec.svg' },
      'motor_M1',
      makeHelpers()
    );
    assert.equal(meta.source, 'custom');
    assert.equal(meta.isCustom, true);
    assert.equal(meta.hidden, true);
    assert.equal(meta.iconIEC, 'iec.svg');
    assert.equal(buildComponentMeta({ type: 'motor', subtype: 'M1', source: ' Custom ' }, 'k', makeHelpers()).isCustom, true);
  });
});

describe('Component registry', () => {
  it('registers meta, category lists and schemas', () => {
    const registry = makeRegistry();
    const changed = registerComponentDefinition(registry, { type: 'motor', subtype: 'M1', props: { kv: 1 } }, {}, makeHelpers());
    assert.equal(changed, true);
    assert.equal(registry.componentMeta.motor_M1.subtype, 'M1');
    assert.equal(registry.subtypeCategory.motor_M1, 'load');
    assert.deepEqual(registry.componentTypes.load, ['motor_M1']);
    assert.deepEqual(registry.propSchemas.motor_M1, [{ name: 'volts' }]);
    assert.deepEqual(registry.propSchemas.M1, [{ name: 'volts' }]);
    assert.notEqual(registry.propSchemas.M1[0], registry.propSchemas.motor_M1[0]);
  });

  it('ignores definitions without a subtype', () => {
    const registry = makeRegistry();
    assert.equal(registerComponentDefinition(registry, { type: 'motor' }, {}, makeHelpers()), false);
    assert.equal(registerComponentDefinition(registry, null, {}, makeHelpers()), false);
    assert.deepEqual(registry.componentMeta, {});
  });

  it('keeps an existing entry when overriding is off', () => {
    const registry = makeRegistry();
    registerComponentDefinition(registry, { type: 'motor', subtype: 'M1', label: 'First' }, {}, makeHelpers());
    const changed = registerComponentDefinition(registry, { type: 'motor', subtype: 'M1', label: 'Second' }, { allowOverride: false }, makeHelpers());
    assert.equal(changed, false);
    assert.equal(registry.componentMeta.motor_M1.label, 'First');
  });

  it('moves a replaced entry to its new category without duplicating it', () => {
    const registry = makeRegistry();
    registerComponentDefinition(registry, { type: 'motor', subtype: 'M1', category: 'load' }, {}, makeHelpers());
    registerComponentDefinition(registry, { type: 'motor', subtype: 'M1', category: 'equipment' }, {}, makeHelpers());
    assert.deepEqual(registry.componentTypes.load, []);
    assert.deepEqual(registry.componentTypes.equipment, ['motor_M1']);
    registerComponentDefinition(registry, { type: 'motor', subtype: 'M1', category: 'equipment' }, {}, makeHelpers());
    assert.deepEqual(registry.componentTypes.equipment, ['motor_M1']);
  });

  it('only sets the bare-subtype schema when it is new if overriding is off', () => {
    const registry = makeRegistry();
    registerComponentDefinition(registry, { type: 'motor', subtype: 'M1', props: { a: 1 } }, {}, makeHelpers());
    registerComponentDefinition(registry, { type: 'pump', subtype: 'M1', props: { b: 1 } }, { allowOverride: false }, makeHelpers());
    assert.deepEqual(registry.propSchemas.M1, [{ name: 'a' }]);
    assert.deepEqual(registry.propSchemas.pump_M1, [{ name: 'b' }]);
  });
});
