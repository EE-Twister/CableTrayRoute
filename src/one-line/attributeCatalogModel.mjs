// @ts-check
// The catalog behind the Component Views dialog and the datablock fields:
// which properties each component type has, what to call them and what unit
// to show. It reads the library templates, the components on every sheet and
// the stored study results, groups the properties by component type and
// disambiguates properties that would otherwise share a label.
// oneline.js owns the view state the catalog is copied into.

/**
 * @typedef {{ key: string, label: string, unit: string, displayLabel?: string }} AttributeOption
 * @typedef {{ key: string, label: string }} ComponentAttributeGroup
 * @typedef {{ label?: string, unit?: string }} AttributeDisplayOverride
 */

/** Group key for selected fields that no component type offers. */
export const OTHER_ATTRIBUTES_KEY = '__other__';
const OTHER_ATTRIBUTES_LABEL = 'Other Attributes';

/**
 * Labels and units for well-known properties, used instead of the label and
 * unit inferred from the key.
 *
 * @type {Record<string, AttributeDisplayOverride>}
 */
export const ATTRIBUTE_DISPLAY_OVERRIDES = {
  rating: { label: 'Rating', unit: '' },
  rating_a: { label: 'Rating', unit: 'A' },
  interrupt_rating_ka: { label: 'Interrupt Rating', unit: 'kA' },
  frame_a: { label: 'Frame', unit: 'A' },
  ref: { label: 'Node Tag', unit: '' },
  voltage: { label: 'Voltage', unit: 'V' },
  volts: { label: 'Voltage', unit: 'V' },
  volts_primary: { label: 'Primary Voltage', unit: 'V' },
  volts_secondary: { label: 'Secondary Voltage', unit: 'V' },
  volts_hv: { label: 'HV Voltage', unit: 'V' },
  volts_lv: { label: 'LV Voltage', unit: 'V' },
  volts_tv: { label: 'Tertiary Voltage', unit: 'V' },
  kva: { label: 'kVA', unit: '' },
  kva_hv: { label: 'HV kVA', unit: '' },
  kva_lv: { label: 'LV kVA', unit: '' },
  kva_tv: { label: 'TV kVA', unit: '' },
  percent_z: { label: 'Impedance', unit: '%' },
  z_hv_lv_percent: { label: 'Z HV-LV', unit: '%' },
  z_hv_tv_percent: { label: 'Z HV-TV', unit: '%' },
  z_lv_tv_percent: { label: 'Z LV-TV', unit: '%' },
  thevenin_mva: { label: 'Thevenin MVA', unit: 'MVA' },
  xr_ratio: { label: 'X/R Ratio', unit: '' },
  source_voltage_base: { label: 'Source Voltage', unit: 'kV' },
  short_circuit_capacity: { label: 'Short Circuit Capacity', unit: 'MVA' },
  source_impedance: { label: 'Source Impedance (R + jX)', unit: 'Ω' },
  sequence_impedances: { label: 'Sequence Impedances (Z1, Z2, Z0)', unit: '' },
  frequency_hz: { label: 'Frequency', unit: 'Hz' },
  grounding: { label: 'Grounding Type', unit: '' },
  voltage_regulation_percent: { label: 'Voltage Regulation', unit: '%' },
  phase_angle: { label: 'Phase Angle', unit: '°' },
  max_mw_delivery: { label: 'Max MW Delivery', unit: 'MW' },
  losses_r_percent: { label: 'Losses (R%)', unit: '%' },
  stability_response: { label: 'Stability Response', unit: '' },
  transformer_impedance: { label: 'Transformer Impedance', unit: '' },
  operating_mode: { label: 'Operating Mode', unit: '' },
  short_circuit_duration_cycles: { label: 'Short Circuit Duration', unit: 'cycles' },
  hp: { label: 'Horsepower', unit: 'HP' },
  pf: { label: 'Power Factor', unit: '' },
  service_factor: { label: 'Service Factor', unit: '' },
  efficiency: { label: 'Efficiency', unit: '%' },
  lr_current_pu: { label: 'Locked Rotor Current (p.u.)', unit: '' },
  starting: { label: 'Starting', unit: '' },
  vfd: { label: 'VFD', unit: '' },
  length_m: { label: 'Length', unit: 'm' },
  length_ft: { label: 'Length', unit: 'ft' },
  length: { label: 'Length', unit: '' },
  voltage_class: { label: 'Voltage Class', unit: '' },
  thermal_rating: { label: 'Thermal Rating', unit: '' },
  manufacturer: { label: 'Manufacturer', unit: '' },
  model: { label: 'Model', unit: '' },
  enclosure: { label: 'Enclosure', unit: '' },
  gap: { label: 'Gap', unit: 'mm' },
  working_distance: { label: 'Working Distance', unit: 'mm' },
  clearing_time: { label: 'Clearing Time', unit: 's' },
  tccId: { label: 'TCC Device', unit: '' },
  nominal_voltage_vdc: { label: 'Nominal DC Voltage', unit: 'Vdc' },
  grounding_scheme: { label: 'Grounding Scheme', unit: '' },
  max_continuous_current_a: { label: 'Max Continuous Current', unit: 'A' },
  short_circuit_rating_ka: { label: 'Short-Circuit Rating', unit: 'kA' },
  voltage_mag: { label: 'Voltage (p.u.)', unit: '' },
  voltage_mag_a: { label: 'Voltage A (p.u.)', unit: '' },
  voltage_mag_b: { label: 'Voltage B (p.u.)', unit: '' },
  voltage_mag_c: { label: 'Voltage C (p.u.)', unit: '' },
  'arcFlash.incidentEnergy': { label: 'Arc Flash Incident Energy', unit: 'cal/cm²' },
  'arcFlash.boundary': { label: 'Arc Flash Boundary', unit: 'mm' },
  'arcFlash.minimumArcRatingCalCm2': { label: 'Minimum Arc Rating', unit: 'cal/cm²' },
  'arcFlash.clearingTime': { label: 'Arc Flash Clearing Time', unit: 's' },
  'shortCircuit.method': { label: 'Short-Circuit Method', unit: '' },
  'shortCircuit.prefaultKV': { label: 'Prefault Voltage', unit: 'kV' },
  'shortCircuit.threePhaseKA': { label: 'Three-Phase Fault', unit: 'kA' },
  'shortCircuit.asymKA': { label: 'Peak Asymmetrical Fault (crest)', unit: 'kA' },
  'shortCircuit.lineToGroundKA': { label: 'Line-to-Ground Fault', unit: 'kA' },
  'shortCircuit.lineToLineKA': { label: 'Line-to-Line Fault', unit: 'kA' },
  'shortCircuit.doubleLineGroundKA': { label: 'Double-Line-Ground Fault', unit: 'kA' },
  'reliability.availability': { label: 'Reliability Availability', unit: '' },
  'reliability.downtime': { label: 'Reliability Downtime', unit: 'h/year' }
};

/** Component fields that are never offered as datablock attributes. */
export const ATTRIBUTE_IGNORE_KEYS = new Set([
  'id',
  'type',
  'subtype',
  'x',
  'y',
  'rotation',
  'rotationManual',
  'flipped',
  'connections',
  'label',
  'labelOffset',
  'width',
  'height',
  'ports',
  'impedance',
  'props',
  'arcFlash',
  'shortCircuit',
  'reliability'
]);

/** @param {string} key */
export function formatAttributeLabel(key) {
  if (!key) return '';
  return key
    .replace(/\./g, '_')
    .split('_')
    .filter(Boolean)
    .map(part => {
      const normalized = part.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
      if (normalized.length <= 3 && normalized === normalized.toUpperCase()) return normalized;
      if (normalized.length <= 3) return normalized.toUpperCase();
      return normalized.charAt(0).toUpperCase() + normalized.slice(1);
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** @param {string} key */
export function inferAttributeUnit(key) {
  const lower = key.toLowerCase();
  if (lower.endsWith('kva') || lower.endsWith('_kva')) return 'kVA';
  if (lower.endsWith('_ka') || lower.includes('ka')) return 'kA';
  if (lower.endsWith('_kv') || lower.includes('kv')) return 'kV';
  if (lower.includes('voltage') || lower.endsWith('volts') || lower.endsWith('_v')) return 'V';
  if (lower.endsWith('_kw') || lower.endsWith('kw')) return 'kW';
  if (lower.endsWith('_a') || lower.endsWith('amps') || lower.endsWith('current_a')) return 'A';
  if (lower.includes('percent') || lower.endsWith('_pct') || lower.includes('impedance') || lower.endsWith('%')) return '%';
  if (lower.includes('efficiency')) return '%';
  if (lower.endsWith('_hz') || lower.endsWith('hz')) return 'Hz';
  if (lower.endsWith('_ft')) return 'ft';
  if (lower.endsWith('_m')) return 'm';
  return '';
}

/** @param {string} source  where a property was found: template, component, componentProps or study:<name> */
export function formatOptionSourceLabel(source) {
  if (!source) return '';
  if (source.startsWith('study:')) {
    const label = formatAttributeLabel(source.slice(6));
    return label ? `${label} Study` : 'Study';
  }
  if (source === 'component') return 'Component';
  if (source === 'componentProps') return 'Component Settings';
  if (source === 'template') return 'Template Defaults';
  return formatAttributeLabel(source);
}

/**
 * A short hint to tell apart two properties with the same label.
 *
 * @param {string} optionKey
 * @param {string} baseLabel
 */
export function deriveOptionContextLabel(optionKey, baseLabel) {
  if (!optionKey) return '';
  if (optionKey.includes('.')) {
    const [namespace, ...rest] = optionKey.split('.');
    const nsLabel = formatAttributeLabel(namespace);
    const propLabel = rest.length ? formatAttributeLabel(rest.join('.')) : '';
    if (propLabel && propLabel !== baseLabel) return `${nsLabel ? `${nsLabel}: ` : ''}${propLabel}`.trim();
    return nsLabel && nsLabel !== baseLabel ? nsLabel : '';
  }
  const parts = optionKey.split('_');
  if (parts.length > 1) {
    const tail = formatAttributeLabel(parts.slice(-1)[0]);
    if (tail && tail !== baseLabel) return tail;
  }
  const formatted = formatAttributeLabel(optionKey);
  return formatted !== baseLabel ? formatted : '';
}

/**
 * @param {string} compKey
 * @param {string | undefined} fallbackLabel
 * @param {Record<string, any>} componentMeta
 */
function componentLabel(compKey, fallbackLabel, componentMeta) {
  const meta = componentMeta[compKey];
  if (meta?.label) return meta.label;
  if (typeof fallbackLabel === 'string' && fallbackLabel.trim()) return fallbackLabel.trim();
  if (meta?.subtype) return formatAttributeLabel(meta.subtype);
  if (typeof compKey === 'string') {
    const parts = compKey.split('_');
    return formatAttributeLabel(parts.length > 1 ? parts.slice(1).join('_') : compKey);
  }
  return 'Component';
}

/**
 * Build the catalog.
 *
 * @param {{
 *   componentMeta: Record<string, any>,
 *   sheets: readonly { components?: readonly any[] }[],
 *   studyResults: Record<string, any> | null | undefined,
 *   viewAttributes: Iterable<string>,
 *   ignoreKeys: ReadonlySet<string>,
 *   displayOverrides: Record<string, AttributeDisplayOverride>,
 *   sanitizeKey: (key: string) => string,
 *   sanitizeList: (keys: string[]) => string[]
 * }} input
 */
export function buildAttributeCatalog(input) {
  const { componentMeta, studyResults, ignoreKeys, displayOverrides } = input;
  /** @type {Map<string, AttributeOption>} */
  const optionMap = new Map();
  /** @type {Map<string, Map<string, AttributeOption>>} */
  const componentOptionMap = new Map();
  /** @type {Map<string, Map<string, Set<string>>>} */
  const componentOptionSourceMap = new Map();
  /** @type {Map<string, string>} */
  const componentLabelMap = new Map();
  /** @type {Map<string, any>} */
  const componentById = new Map();

  /** @param {string} key */
  const registerOption = key => {
    if (!key || ignoreKeys.has(key)) return null;
    const normalized = input.sanitizeKey(key);
    if (!normalized) return null;
    const known = optionMap.get(normalized);
    if (known) return known;
    const override = displayOverrides[normalized];
    const unit = override && Object.prototype.hasOwnProperty.call(override, 'unit')
      ? String(override.unit)
      : inferAttributeUnit(normalized);
    const option = { key: normalized, label: override?.label || formatAttributeLabel(normalized), unit };
    optionMap.set(normalized, option);
    return option;
  };

  /**
   * @param {string} compKey
   * @param {string | undefined} fallbackLabel
   */
  const registerComponentLabel = (compKey, fallbackLabel) => {
    if (!compKey || componentLabelMap.has(compKey)) return;
    componentLabelMap.set(compKey, componentLabel(compKey, fallbackLabel, componentMeta));
  };

  /**
   * @param {string} compKey
   * @param {string} key
   * @param {string | null} sourceHint
   */
  const addComponentKey = (compKey, key, sourceHint = null) => {
    if (!compKey) return;
    const option = registerOption(key);
    if (!option) return;
    if (!componentOptionMap.has(compKey)) componentOptionMap.set(compKey, new Map());
    /** @type {Map<string, AttributeOption>} */ (componentOptionMap.get(compKey)).set(option.key, option);
    if (!componentOptionSourceMap.has(compKey)) componentOptionSourceMap.set(compKey, new Map());
    const sourceMap = /** @type {Map<string, Set<string>>} */ (componentOptionSourceMap.get(compKey));
    if (!sourceMap.has(option.key)) sourceMap.set(option.key, new Set());
    if (sourceHint) /** @type {Set<string>} */ (sourceMap.get(option.key)).add(sourceHint);
  };

  /**
   * Register every plain (non-object, non-null) value of a record.
   *
   * @param {string} compKey
   * @param {Record<string, any>} record
   * @param {string} source
   */
  const addPlainValues = (compKey, record, source) => {
    Object.entries(record).forEach(([key, value]) => {
      if (value === undefined || value === null || typeof value === 'object') return;
      addComponentKey(compKey, key, source);
    });
  };

  Object.entries(componentMeta).forEach(([compKey, meta]) => {
    registerComponentLabel(compKey, meta?.label);
    addPlainValues(compKey, meta.props || {}, 'template');
  });

  (Array.isArray(input.sheets) ? input.sheets : []).forEach(sheet => {
    (sheet.components || []).forEach(comp => {
      if (!comp) return;
      const compKey = comp.subtype || comp.type;
      if (!compKey) return;
      if (comp.id) componentById.set(comp.id, comp);
      registerComponentLabel(compKey, componentMeta[compKey]?.label || comp.type || comp.label);
      addPlainValues(compKey, comp, 'component');
      if (comp.props && typeof comp.props === 'object') addPlainValues(compKey, comp.props, 'componentProps');
    });
  });

  /**
   * @param {string} namespace
   * @param {Record<string, any> | null | undefined} data  study records by component id
   */
  const registerStudyAttributes = (namespace, data) => {
    if (!data || typeof data !== 'object') return;
    Object.entries(data).forEach(([id, record]) => {
      const comp = componentById.get(id);
      if (!comp || !record || typeof record !== 'object') return;
      const compKey = comp.subtype || comp.type;
      if (!compKey) return;
      Object.entries(record).forEach(([prop, value]) => {
        if (value === undefined || value === null || typeof value === 'object') return;
        const option = registerOption(`${namespace}.${prop}`);
        if (option) addComponentKey(compKey, option.key, `study:${namespace}`);
      });
    });
  };

  registerStudyAttributes('arcFlash', studyResults?.arcFlash);
  registerStudyAttributes('shortCircuit', studyResults?.shortCircuit);
  const reliabilityStats = studyResults?.reliability?.componentStats;
  if (reliabilityStats && typeof reliabilityStats === 'object') {
    /** @type {Record<string, { availability: unknown, downtime: unknown }>} */
    const mapped = {};
    Object.entries(reliabilityStats).forEach(([id, stats]) => {
      if (!stats || typeof stats !== 'object') return;
      mapped[id] = { availability: stats.availability, downtime: stats.downtime };
    });
    registerStudyAttributes('reliability', mapped);
  }

  const viewAttributes = new Set(input.sanitizeList(Array.from(input.viewAttributes)));
  viewAttributes.forEach(key => registerOption(key));

  const attributeOptions = Array.from(optionMap.values()).sort((a, b) => a.label.localeCompare(b.label));
  const optionsByKey = new Map(attributeOptions.map(option => [option.key, option]));

  /** @type {Map<string, AttributeOption[]>} */
  const componentAttributeOptions = new Map();
  /** @type {ComponentAttributeGroup[]} */
  const componentAttributeList = [];
  /** @type {Map<string, string>} */
  const componentAttributeLabelMap = new Map();
  /** @type {Map<string, Map<string, string>>} */
  const componentAttributeDisplayOverrides = new Map();

  componentOptionMap.forEach((options, compKey) => {
    const clones = Array.from(options.values()).map(option => ({ ...option }));
    const sourceMap = componentOptionSourceMap.get(compKey) || new Map();
    /** @type {Map<string, AttributeOption[]>} */
    const grouped = new Map();
    /** @type {Map<string, string>} */
    const displayMap = new Map();

    clones.forEach(option => {
      const groupId = `${option.label}__${option.unit || ''}`;
      if (!grouped.has(groupId)) grouped.set(groupId, []);
      /** @type {AttributeOption[]} */ (grouped.get(groupId)).push(option);
    });

    grouped.forEach(list => {
      if (list.length === 1) {
        const [single] = list;
        single.displayLabel = single.label;
        displayMap.set(single.key, single.displayLabel);
        return;
      }
      list.forEach(option => {
        const sources = Array.from(sourceMap.get(option.key) || []);
        const contextParts = sources.map(formatOptionSourceLabel).filter(Boolean);
        if (!contextParts.length) {
          const derived = deriveOptionContextLabel(option.key, option.label);
          if (derived) contextParts.push(derived);
        }
        const context = contextParts.join(' • ');
        option.displayLabel = context ? `${option.label} – ${context}` : option.label;
        displayMap.set(option.key, option.displayLabel);
      });
    });

    clones.sort((a, b) => (a.displayLabel || a.label).localeCompare(b.displayLabel || b.label));
    componentAttributeOptions.set(compKey, clones);
    const label = componentLabelMap.get(compKey) || 'Component';
    componentAttributeLabelMap.set(compKey, label);
    componentAttributeList.push({ key: compKey, label });
    componentAttributeDisplayOverrides.set(compKey, displayMap);
  });

  // Selected fields that no component type offers are kept under one group.
  const orphanKeys = new Set(viewAttributes);
  componentAttributeOptions.forEach(options => options.forEach(option => orphanKeys.delete(option.key)));
  if (orphanKeys.size) {
    const orphanOptions = Array.from(orphanKeys)
      .map(key => optionsByKey.get(key))
      .filter(/** @returns {option is AttributeOption} */ option => Boolean(option))
      .map(option => ({ ...option, displayLabel: option.label }))
      .sort((a, b) => a.displayLabel.localeCompare(b.displayLabel));
    if (orphanOptions.length) {
      componentAttributeOptions.set(OTHER_ATTRIBUTES_KEY, orphanOptions);
      componentAttributeLabelMap.set(OTHER_ATTRIBUTES_KEY, OTHER_ATTRIBUTES_LABEL);
      componentAttributeList.push({ key: OTHER_ATTRIBUTES_KEY, label: OTHER_ATTRIBUTES_LABEL });
      componentAttributeDisplayOverrides.set(OTHER_ATTRIBUTES_KEY, new Map(orphanOptions.map(option => [option.key, option.displayLabel])));
    }
  }

  componentAttributeList.sort((a, b) => {
    if (a.key === OTHER_ATTRIBUTES_KEY) return 1;
    if (b.key === OTHER_ATTRIBUTES_KEY) return -1;
    return a.label.localeCompare(b.label);
  });

  return {
    viewAttributes,
    attributeOptions,
    componentAttributeOptions,
    componentAttributeList,
    componentAttributeLabelMap,
    componentAttributeDisplayOverrides
  };
}

/**
 * The label and unit a datablock shows for a property: from the overrides,
 * or inferred from the key. Each option is kept in `cache`, which the catalog
 * also fills, so a key is resolved once.
 *
 * @param {string} key
 * @param {Map<string, AttributeOption>} cache
 * @param {Record<string, AttributeDisplayOverride>} [overrides]
 */
export function resolveAttributeOption(key, cache, overrides = ATTRIBUTE_DISPLAY_OVERRIDES) {
  if (!key) return null;
  if (cache.has(key)) return cache.get(key);
  const override = overrides[key];
  const label = override?.label || formatAttributeLabel(key);
  const unit = override && Object.prototype.hasOwnProperty.call(override, 'unit')
    ? override.unit
    : inferAttributeUnit(key);
  const option = /** @type {AttributeOption} */ ({ key, label, unit });
  cache.set(key, option);
  return option;
}

/**
 * A property value as datablock text: numbers with two decimals below 10, one
 * below 100 and none above, without trailing zeros; booleans as Yes or No; and
 * trimmed text. Anything else, and an empty value, gives null, which leaves the
 * line out.
 *
 * @param {string} key
 * @param {unknown} value
 * @returns {string | null}
 */
export function formatAttributeValue(key, value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const abs = Math.abs(value);
    const decimals = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
    let formatted = value.toFixed(decimals);
    if (decimals > 0) formatted = formatted.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
    return formatted;
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  return null;
}

/**
 * The "Label: value unit" lines a datablock shows for the selected
 * properties, sorted by label. A label set for the component's type wins over
 * the general one, and a property the component has no value for is left out.
 *
 * @param {any} comp
 * @param {{
 *   keys: Iterable<string>,
 *   getOption: (key: string) => AttributeOption | null | undefined,
 *   displayOverridesByComponent: ReadonlyMap<string, ReadonlyMap<string, string>>,
 *   resolveValue: (comp: any, key: string) => unknown
 * }} deps
 * @returns {string[]}
 */
export function buildAttributeLines(comp, { keys: selectedKeys, getOption, displayOverridesByComponent, resolveValue }) {
  const keys = Array.from(selectedKeys);
  keys.sort((a, b) => {
    const optA = getOption(a);
    const optB = getOption(b);
    return (optA?.label || a).localeCompare(optB?.label || b);
  });
  const lines = [];
  keys.forEach(key => {
    const option = getOption(key);
    if (!option) return;
    const compKey = comp?.subtype || comp?.type;
    const displayMap = compKey ? displayOverridesByComponent.get(compKey) : null;
    const displayLabel = displayMap?.get(option.key) || option.displayLabel || option.label;
    const value = resolveValue(comp, option.key);
    const formatted = formatAttributeValue(option.key, value);
    if (formatted === null) return;
    const unit = option.unit || '';
    const valueText = unit ? `${formatted} ${unit}`.trim() : formatted;
    const baseLabel = displayLabel || option.label || formatAttributeLabel(option.key);
    const labelText = baseLabel || formatAttributeLabel(option.key);
    lines.push(`${labelText}: ${valueText}`.trim());
  });
  return lines;
}

/**
 * The name the Component Views dialog gives a component type.
 *
 * @param {string} key  component subtype or type
 * @param {ReadonlyMap<string, string>} labelMap  labels the catalog collected
 * @param {Record<string, any>} componentMeta
 */
export function componentDisplayLabel(key, labelMap, componentMeta) {
  if (!key) return 'Component';
  if (key === OTHER_ATTRIBUTES_KEY) return OTHER_ATTRIBUTES_LABEL;
  if (labelMap.has(key)) return labelMap.get(key);
  const meta = componentMeta[key];
  if (meta?.label) return meta.label;
  if (meta?.subtype) return formatAttributeLabel(meta.subtype);
  if (typeof key === 'string') {
    const parts = key.split('_');
    if (parts.length > 1) {
      return formatAttributeLabel(parts.slice(1).join('_'));
    }
    return formatAttributeLabel(key);
  }
  return 'Component';
}
