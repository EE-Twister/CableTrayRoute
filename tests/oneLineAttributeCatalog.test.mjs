import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ATTRIBUTE_DISPLAY_OVERRIDES,
  ATTRIBUTE_IGNORE_KEYS,
  OTHER_ATTRIBUTES_KEY,
  buildAttributeCatalog,
  buildAttributeLines,
  componentDisplayLabel,
  deriveOptionContextLabel,
  formatAttributeLabel,
  formatAttributeValue,
  formatOptionSourceLabel,
  inferAttributeUnit,
  resolveAttributeOption
} from '../src/one-line/attributeCatalogModel.mjs';

describe('attribute labels and units', () => {
  it('labels the stored asymKA field as the peak (crest) current', () => {
    assert.deepEqual(ATTRIBUTE_DISPLAY_OVERRIDES['shortCircuit.asymKA'], { label: 'Peak Asymmetrical Fault (crest)', unit: 'kA' });
  });

  it('formats keys into labels', () => {
    assert.equal(formatAttributeLabel(''), '');
    assert.equal(formatAttributeLabel('rating_a'), 'Rating A');
    assert.equal(formatAttributeLabel('interrupt_rating_ka'), 'Interrupt Rating KA');
    assert.equal(formatAttributeLabel('arcFlash.incidentEnergy'), 'Arc Flash Incident Energy');
    assert.equal(formatAttributeLabel('kv'), 'KV');
  });

  it('infers units from the key suffix', () => {
    assert.deepEqual(
      ['load_kva', 'iec_ka', 'volts_primary', 'rated_kv', 'motor_kw', 'rating_a', 'pct_impedance', 'efficiency', 'freq_hz', 'run_ft', 'run_m', 'name'].map(inferAttributeUnit),
      ['kVA', 'kA', '', 'kV', 'kW', 'A', '%', '%', 'Hz', 'ft', 'm', '']
    );
    assert.equal(inferAttributeUnit('voltage'), 'V');
  });

  it('labels where a property came from and derives context', () => {
    assert.equal(formatOptionSourceLabel('study:arcFlash'), 'Arc Flash Study');
    assert.equal(formatOptionSourceLabel('study:'), 'Study');
    assert.deepEqual(['component', 'componentProps', 'template', '', 'other_src'].map(formatOptionSourceLabel), ['Component', 'Component Settings', 'Template Defaults', '', 'Other SRC']);
    assert.equal(deriveOptionContextLabel('arcFlash.boundary', 'Boundary'), 'Arc Flash');
    assert.equal(deriveOptionContextLabel('arcFlash.boundary', 'Other'), 'Arc Flash: Boundary');
    assert.equal(deriveOptionContextLabel('rating_a', 'Rating'), 'A');
    assert.equal(deriveOptionContextLabel('rating', 'Rating'), '');
    assert.equal(deriveOptionContextLabel('', 'x'), '');
  });
});

describe('attribute catalog', () => {
  const sanitizeKey = key => String(key).trim();
  const sanitizeList = keys => keys.map(sanitizeKey).filter(Boolean);
  const base = {
    componentMeta: {
      breaker: { label: 'Breaker', props: { rating: 100, frame_a: 100, nested: { skip: 1 }, empty: null } },
      motor_load: { subtype: 'load', props: { hp: 50 } }
    },
    sheets: [{
      components: [
        { id: 'b1', type: 'breaker', subtype: 'breaker', label: 'CB-1', rating: 125, props: { trip: 'LSI', deep: { x: 1 } } },
        { id: 'm1', type: 'load', subtype: 'motor_load', hp: 75 },
        null,
        { id: 'x', label: 'no type' }
      ]
    }],
    studyResults: {
      arcFlash: { b1: { incidentEnergy: 4.2, details: { a: 1 } }, missing: { incidentEnergy: 1 } },
      shortCircuit: { b1: { threePhaseKA: 22 } },
      reliability: { componentStats: { m1: { availability: 0.99, downtime: 3 }, bad: 5 } }
    },
    viewAttributes: ['rating'],
    ignoreKeys: new Set(['id', 'type', 'label']),
    displayOverrides: { rating: { label: 'Rating', unit: '' }, rating_a: { label: 'Rating', unit: 'A' }, frame_a: { label: 'Frame', unit: 'A' }, 'reliability.downtime': { label: 'Reliability Downtime', unit: 'h/year' } },
    sanitizeKey,
    sanitizeList
  };
  const keysOf = (catalog, group) => catalog.componentAttributeOptions.get(group).map(option => option.key);

  it('collects properties by component type from templates, components and studies', () => {
    const catalog = buildAttributeCatalog(base);
    assert.deepEqual(catalog.componentAttributeList, [
      { key: 'breaker', label: 'Breaker' },
      { key: 'motor_load', label: 'Load' }
    ]);
    assert.deepEqual(keysOf(catalog, 'breaker').sort(), ['arcFlash.incidentEnergy', 'frame_a', 'rating', 'shortCircuit.threePhaseKA', 'subtype', 'trip']);
    assert.deepEqual(keysOf(catalog, 'motor_load').sort(), ['hp', 'reliability.availability', 'reliability.downtime', 'subtype']);
    assert.equal(catalog.componentAttributeLabelMap.get('motor_load'), 'Load');
  });

  it('skips ignored keys, objects, nulls and unknown study ids', () => {
    const all = buildAttributeCatalog(base).attributeOptions.map(option => option.key);
    ['id', 'type', 'label', 'nested', 'empty', 'deep', 'details'].forEach(key => assert.ok(!all.includes(key), key));
    assert.ok(all.includes('arcFlash.incidentEnergy'));
  });

  it('applies display overrides and infers other labels and units, sorted by label', () => {
    const { attributeOptions } = buildAttributeCatalog(base);
    assert.deepEqual(attributeOptions.find(option => option.key === 'frame_a'), { key: 'frame_a', label: 'Frame', unit: 'A' });
    assert.deepEqual(attributeOptions.find(option => option.key === 'reliability.downtime'), { key: 'reliability.downtime', label: 'Reliability Downtime', unit: 'h/year' });
    assert.deepEqual(attributeOptions.find(option => option.key === 'hp'), { key: 'hp', label: 'HP', unit: '' });
    const labels = attributeOptions.map(option => option.label);
    assert.deepEqual(labels, [...labels].sort((a, b) => a.localeCompare(b)));
  });

  it('tells apart properties that share a label and unit by their source', () => {
    const catalog = buildAttributeCatalog({
      ...base,
      componentMeta: {},
      sheets: [{ components: [{ id: 'c', type: 'cable', subtype: 'cable', rating: 1, props: { rating_x: 2 } }] }],
      studyResults: null,
      displayOverrides: { rating: { label: 'Rating', unit: '' }, rating_x: { label: 'Rating', unit: '' } },
      viewAttributes: []
    });
    const displays = catalog.componentAttributeDisplayOverrides.get('cable');
    assert.equal(displays.get('rating'), 'Rating – Component');
    assert.equal(displays.get('rating_x'), 'Rating – Component Settings');
    assert.equal(displays.get('subtype'), 'Subtype');
  });

  it('keeps selected fields no component offers under an Other group, last', () => {
    const catalog = buildAttributeCatalog({ ...base, viewAttributes: ['rating', 'legacy_field', ' '] });
    assert.deepEqual(catalog.componentAttributeList.at(-1), { key: OTHER_ATTRIBUTES_KEY, label: 'Other Attributes' });
    assert.deepEqual(keysOf(catalog, OTHER_ATTRIBUTES_KEY), ['legacy_field']);
    assert.deepEqual([...catalog.viewAttributes], ['rating', 'legacy_field']);
  });

  it('puts a selected field that is on no component into the Other group', () => {
    const catalog = buildAttributeCatalog({
      ...base,
      componentMeta: { breaker: { label: 'Breaker', props: { rating: 1 } } },
      sheets: [],
      studyResults: null,
      viewAttributes: ['legacy_field', 'rating']
    });
    assert.deepEqual(keysOf(catalog, OTHER_ATTRIBUTES_KEY), ['legacy_field']);
    assert.equal(catalog.componentAttributeLabelMap.get(OTHER_ATTRIBUTES_KEY), 'Other Attributes');
    assert.deepEqual(catalog.componentAttributeList.map(group => group.key), ['breaker', OTHER_ATTRIBUTES_KEY]);
    assert.equal(catalog.componentAttributeDisplayOverrides.get(OTHER_ATTRIBUTES_KEY).get('legacy_field'), 'Legacy Field');
  });
});

describe('datablock attribute lines', () => {
  it('keeps the display overrides and ignored fields the one-line uses', () => {
    assert.deepEqual(ATTRIBUTE_DISPLAY_OVERRIDES.rating_a, { label: 'Rating', unit: 'A' });
    assert.deepEqual(ATTRIBUTE_DISPLAY_OVERRIDES['arcFlash.incidentEnergy'], { label: 'Arc Flash Incident Energy', unit: 'cal/cm²' });
    assert.deepEqual(ATTRIBUTE_DISPLAY_OVERRIDES.phase_angle, { label: 'Phase Angle', unit: '°' });
    assert.equal(Object.keys(ATTRIBUTE_DISPLAY_OVERRIDES).length, 76);
    ['id', 'type', 'subtype', 'connections', 'props', 'arcFlash', 'shortCircuit', 'reliability'].forEach(key => assert.ok(ATTRIBUTE_IGNORE_KEYS.has(key), key));
    assert.equal(ATTRIBUTE_IGNORE_KEYS.size, 19);
  });

  it('resolves a label and unit once, from the overrides or the key', () => {
    const cache = new Map();
    assert.equal(resolveAttributeOption('', cache), null);
    assert.deepEqual(resolveAttributeOption('frame_a', cache), { key: 'frame_a', label: 'Frame', unit: 'A' });
    assert.deepEqual(resolveAttributeOption('kva', cache), { key: 'kva', label: 'kVA', unit: '' }, 'an empty override unit is not inferred');
    assert.deepEqual(resolveAttributeOption('feeder_kw', cache), { key: 'feeder_kw', label: 'Feeder KW', unit: 'kW' });
    assert.equal(resolveAttributeOption('frame_a', cache), cache.get('frame_a'));
    const known = { key: 'rating', label: 'Rating – Component', unit: '' };
    cache.set('rating', known);
    assert.equal(resolveAttributeOption('rating', cache), known, 'a catalog entry wins');
    assert.deepEqual(resolveAttributeOption('x_ft', new Map(), { x_ft: { label: 'Run' } }), { key: 'x_ft', label: 'Run', unit: 'ft' });
  });

  it('formats values by size and type, and drops empty ones', () => {
    assert.deepEqual([12.3, 5, 3.1, 1234.4, 10.04, -0.5].map(value => formatAttributeValue('k', value)), ['12.3', '5', '3.1', '1234', '10', '-0.5']);
    assert.equal(formatAttributeValue('k', true), 'Yes');
    assert.equal(formatAttributeValue('k', false), 'No');
    assert.equal(formatAttributeValue('k', '  LSI '), 'LSI');
    [null, undefined, Number.NaN, Infinity, '   ', {}, []].forEach(value => assert.equal(formatAttributeValue('k', value), null, String(value)));
  });

  it('builds sorted label lines with per-type labels and units', () => {
    const cache = new Map();
    const comp = { id: 'b1', subtype: 'breaker', rating_a: 125, trip: 'LSI', hp: null, flag: true };
    const lines = buildAttributeLines(comp, {
      keys: new Set(['trip', 'rating_a', 'hp', 'flag']),
      getOption: key => resolveAttributeOption(key, cache),
      displayOverridesByComponent: new Map([['breaker', new Map([['trip', 'Trip Unit']])]]),
      resolveValue: (target, key) => target[key]
    });
    assert.deepEqual(lines, ['Flag: Yes', 'Rating: 125 A', 'Trip Unit: LSI']);
    assert.deepEqual(buildAttributeLines(comp, {
      keys: ['rating_a'],
      getOption: () => null,
      displayOverridesByComponent: new Map(),
      resolveValue: () => 1
    }), []);
  });

  it('names component types for the Component Views dialog', () => {
    const labels = new Map([['cb_lv', 'LV Breaker']]);
    const meta = { motor: { label: 'Motor' }, pump_load: { subtype: 'pump_load' } };
    assert.equal(componentDisplayLabel('', labels, meta), 'Component');
    assert.equal(componentDisplayLabel(OTHER_ATTRIBUTES_KEY, labels, meta), 'Other Attributes');
    assert.equal(componentDisplayLabel('cb_lv', labels, meta), 'LV Breaker');
    assert.equal(componentDisplayLabel('motor', labels, meta), 'Motor');
    assert.equal(componentDisplayLabel('pump_load', labels, meta), 'Pump Load');
    assert.equal(componentDisplayLabel('panel_board', labels, meta), 'Board');
    assert.equal(componentDisplayLabel('switchgear', labels, meta), 'Switchgear');
  });
});
