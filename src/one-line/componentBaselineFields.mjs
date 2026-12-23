// Baseline and study field specs shared by every one-line component, plus the pure helpers that apply them.

export const generatorStudyFieldSpecs = [
  { name: 'rated_mva', label: 'Rated Power (MVA)', type: 'number', required: true, defaultValue: comp => {
    const ratedKw = Number(comp?.rated_kw ?? comp?.props?.rated_kw);
    return Number.isFinite(ratedKw) && ratedKw > 0 ? Number((ratedKw / 1000).toFixed(3)) : 1;
  } },
  { name: 'rated_kv', label: 'Rated Voltage (kV)', type: 'number', required: true, defaultValue: comp => {
    const baseKv = Number(comp?.kV ?? comp?.baseKV ?? comp?.props?.kV ?? comp?.props?.baseKV);
    return Number.isFinite(baseKv) && baseKv > 0 ? baseKv : 0.48;
  } },
  { name: 'operating_kw', label: 'Operating Power (kW)', type: 'number', required: false, defaultValue: '' },
  { name: 'operating_kvar', label: 'Operating Reactive Power (kvar)', type: 'number', required: false, defaultValue: '' },
  { name: 'xdpp_pu', label: "X''d (pu)", type: 'number', required: true, defaultValue: 0.2 },
  { name: 'xdp_pu', label: "X'd (pu)", type: 'number', required: true, defaultValue: 0.3 },
  { name: 'xd_pu', label: 'Xd (pu)', type: 'number', required: true, defaultValue: 1.8 },
  { name: 'h_constant_s', label: 'Inertia Constant H (s)', type: 'number', required: true, defaultValue: 3.5 },
  { name: 'governor_mode', label: 'Governor Mode', type: 'text', required: true, defaultValue: 'droop' },
  { name: 'avr_mode', label: 'AVR Mode', type: 'text', required: true, defaultValue: 'automatic' },
  { name: 'min_kw', label: 'Minimum Output (kW)', type: 'number', required: true, defaultValue: 0 },
  { name: 'max_kw', label: 'Maximum Output (kW)', type: 'number', required: true, defaultValue: comp => {
    const ratedKw = Number(comp?.rated_kw ?? comp?.props?.rated_kw);
    return Number.isFinite(ratedKw) && ratedKw > 0 ? ratedKw : 1000;
  } },
  { name: 'ramp_kw_per_min', label: 'Ramp Rate (kW/min)', type: 'number', required: true, defaultValue: 100 }
];


export const mccFieldSpecs = [
  { name: 'tag', label: 'Tag', type: 'text', required: true, defaultValue: comp => comp.ref || comp.label || comp.id || '' },
  { name: 'description', label: 'Description', type: 'text', required: true, defaultValue: comp => comp.label || '' },
  { name: 'manufacturer', label: 'Manufacturer', type: 'text', required: true, defaultValue: '' },
  { name: 'model', label: 'Model', type: 'text', required: true, defaultValue: '' },
  { name: 'rated_voltage_kv', label: 'Rated Voltage (kV)', type: 'number', required: true, defaultValue: comp => {
    const ratedKv = Number(comp?.rated_voltage_kv ?? comp?.props?.rated_voltage_kv ?? comp?.kV ?? comp?.baseKV);
    return Number.isFinite(ratedKv) && ratedKv > 0 ? ratedKv : 0.48;
  } },
  { name: 'bus_rating_a', label: 'Bus Rating (A)', type: 'number', required: true, defaultValue: 1600 },
  { name: 'main_device_type', label: 'Main Device Type', type: 'text', required: true, defaultValue: 'mccb' },
  { name: 'sccr_ka', label: 'SCCR (kA)', type: 'number', required: true, defaultValue: 65 },
  { name: 'bucket_count', label: 'Bucket Count', type: 'number', required: true, defaultValue: 6 },
  { name: 'spare_bucket_count', label: 'Spare Bucket Count', type: 'number', required: true, defaultValue: 1 },
  { name: 'form_type', label: 'Form Type', type: 'text', required: true, defaultValue: 'form_2b' }
];

export const ptVtFieldSpecs = [
  { name: 'tag', label: 'Tag', type: 'text', required: true, defaultValue: comp => comp.ref || comp.label || comp.id || '' },
  { name: 'primary_voltage', label: 'Primary Voltage (V)', type: 'number', required: true, defaultValue: 12470 },
  { name: 'secondary_voltage', label: 'Secondary Voltage (V)', type: 'number', required: true, defaultValue: 120 },
  { name: 'accuracy_class', label: 'Accuracy Class', type: 'text', required: true, defaultValue: '0.3' },
  { name: 'burden_va', label: 'Burden (VA)', type: 'number', required: true, defaultValue: 50 },
  { name: 'connection_type', label: 'Connection Type', type: 'text', required: true, defaultValue: 'wye-grounded' },
  { name: 'fuse_protection', label: 'Fuse Protection', type: 'text', required: true, defaultValue: 'yes' },
  { name: 'location_context', label: 'Context', type: 'text', required: false, defaultValue: 'protection' },
  { name: 'protected_device_id', label: 'Protected Device ID', type: 'text', required: false, defaultValue: '' },
  { name: 'meter_id', label: 'Linked Meter ID', type: 'text', required: false, defaultValue: '' },
  { name: 'relay_id', label: 'Linked Relay ID', type: 'text', required: false, defaultValue: '' },
  { name: 'consumer_ids', label: 'Consumer IDs (comma-separated)', type: 'text', required: false, defaultValue: '' }
];

export const baselineComponentFieldSpecs = [
  { name: 'tag', label: 'Tag', type: 'text', required: true, defaultValue: comp => comp.ref || comp.label || comp.id || '' },
  { name: 'description', label: 'Description', type: 'text', required: true, defaultValue: comp => comp.label || '' },
  { name: 'manufacturer', label: 'Manufacturer', type: 'text', required: true, defaultValue: 'Unspecified' },
  { name: 'model', label: 'Model', type: 'text', required: true, defaultValue: 'Unspecified' },
  { name: 'catalog_number', label: 'Catalog Number', type: 'text', required: false, defaultValue: '' },
  { name: 'approved_part', label: 'Approved Part', type: 'checkbox', required: false, defaultValue: false },
  { name: 'catalog_source', label: 'Catalog Source', type: 'text', required: false, defaultValue: '' },
  { name: 'catalog_last_verified', label: 'Catalog Last Verified', type: 'text', required: false, placeholder: 'YYYY-MM-DD', defaultValue: '' },
  { name: 'datasheet_url', label: 'Datasheet URL', type: 'text', required: false, defaultValue: '' },
  { name: 'bim_ref', label: 'BIM Reference', type: 'text', required: false, defaultValue: '' },
  { name: 'phases', label: 'Phases', type: 'number', required: true, defaultValue: 3 },
  {
    name: 'phase_assignment',
    label: 'Phase Assignment',
    type: 'select',
    required: false,
    defaultValue: '',
    options: [
      { value: '', label: 'Balanced / not assigned' },
      { value: 'A', label: 'A' },
      { value: 'B', label: 'B' },
      { value: 'C', label: 'C' },
      { value: 'A,B', label: 'A + B' },
      { value: 'A,C', label: 'A + C' },
      { value: 'B,C', label: 'B + C' }
    ],
    help: 'For an unbalanced load-flow study, total load is distributed across the selected phases. Leave unassigned to distribute evenly across A/B/C.'
  },
  { name: 'commissioning_state', label: 'Commissioning State', type: 'text', required: true, defaultValue: 'existing' },
  { name: 'service_status', label: 'Service Status', type: 'text', required: true, defaultValue: 'in_service' },
  { name: 'notes', label: 'Notes', type: 'textarea', required: false, rows: 3, defaultValue: '' }
];

export function isDiagramAssetComponentMeta(meta) {
  if (!meta || typeof meta !== 'object') return false;
  const category = `${meta.category || ''}`.trim().toLowerCase();
  const type = `${meta.type || ''}`.trim().toLowerCase();
  if (!category && !type) return false;
  if (category === 'annotations' || type === 'annotation' || type === 'dimension') return false;
  if (category === 'links' || type === 'sheet_link' || type === 'subsystem') return false;
  return true;
}

function prefersDcVoltageBaseline(comp, meta) {
  const type = `${comp?.type || meta?.type || ''}`.trim().toLowerCase();
  const subtype = `${comp?.subtype || meta?.subtype || ''}`.trim().toLowerCase();
  const hasNominal = comp && (
    Object.prototype.hasOwnProperty.call(comp, 'nominal_voltage_vdc')
    || (comp.props && Object.prototype.hasOwnProperty.call(comp.props, 'nominal_voltage_vdc'))
  );
  const metaHasNominal = meta && meta.props && Object.prototype.hasOwnProperty.call(meta.props, 'nominal_voltage_vdc');
  if (hasNominal || metaHasNominal) return true;
  if (type.includes('dc') || subtype.includes('dc')) return true;
  return subtype.includes('battery') || subtype.includes('rectifier');
}

export function resolveBaselineVoltageField(comp, meta) {
  return prefersDcVoltageBaseline(comp, meta) ? 'nominal_voltage_vdc' : 'rated_voltage_kv';
}

export function ensureBaselineFieldSchema(schema, fieldSpec) {
  if (!Array.isArray(schema) || !fieldSpec?.name) return;
  const existing = schema.find(field => field && field.name === fieldSpec.name);
  if (existing) {
    existing.required = Boolean(fieldSpec.required);
    if (!existing.label) existing.label = fieldSpec.label;
    if (!existing.type) existing.type = fieldSpec.type || 'text';
    if (fieldSpec.rows && !existing.rows) existing.rows = fieldSpec.rows;
    ['options', 'help', 'placeholder', 'min', 'max', 'step'].forEach(key => {
      if (fieldSpec[key] !== undefined && existing[key] === undefined) existing[key] = fieldSpec[key];
    });
    return;
  }
  schema.push({
    name: fieldSpec.name,
    label: fieldSpec.label,
    type: fieldSpec.type || 'text',
    required: Boolean(fieldSpec.required),
    ...(fieldSpec.rows ? { rows: fieldSpec.rows } : {}),
    ...(fieldSpec.options ? { options: fieldSpec.options } : {}),
    ...(fieldSpec.help ? { help: fieldSpec.help } : {}),
    ...(fieldSpec.placeholder ? { placeholder: fieldSpec.placeholder } : {}),
    ...(fieldSpec.min !== undefined ? { min: fieldSpec.min } : {}),
    ...(fieldSpec.max !== undefined ? { max: fieldSpec.max } : {}),
    ...(fieldSpec.step !== undefined ? { step: fieldSpec.step } : {})
  });
}

export function ensureBaselineFieldsOnComponent(comp, meta) {
  if (!comp || typeof comp !== 'object') return comp;
  if (!isDiagramAssetComponentMeta(meta || comp)) return comp;
  if (!comp.props || typeof comp.props !== 'object') {
    comp.props = { ...(comp.props || {}) };
  }
  const ensureValue = (fieldName, defaultValue) => {
    const hasCompValue = Object.prototype.hasOwnProperty.call(comp, fieldName) && comp[fieldName] !== '';
    const hasPropsValue = Object.prototype.hasOwnProperty.call(comp.props, fieldName) && comp.props[fieldName] !== '';
    if (hasCompValue || hasPropsValue) {
      if (!hasCompValue && hasPropsValue) comp[fieldName] = comp.props[fieldName];
      if (hasCompValue && !hasPropsValue) comp.props[fieldName] = comp[fieldName];
      return;
    }
    const resolvedDefault = typeof defaultValue === 'function' ? defaultValue(comp, meta) : defaultValue;
    comp[fieldName] = resolvedDefault;
    comp.props[fieldName] = resolvedDefault;
  };

  baselineComponentFieldSpecs.forEach(spec => ensureValue(spec.name, spec.defaultValue));
  const voltageFieldName = resolveBaselineVoltageField(comp, meta);
  const voltageDefault = voltageFieldName === 'nominal_voltage_vdc'
    ? (comp.voltage || comp.volts || '')
    : ((Number.isFinite(Number(comp.voltage)) && Number(comp.voltage) > 100)
      ? Number(comp.voltage) / 1000
      : (comp.voltage || comp.kv || ''));
  ensureValue(voltageFieldName, voltageDefault);
  return comp;
}
