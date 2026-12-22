// @ts-check
// The One-Line cable chooser's data: the form's field table, the templates
// offered from cables already in the project, the values each pre-fill path
// writes into the form, and the cable built from the submitted form. Pure;
// cableChooserView.mjs owns the DOM.

import { formatCablePhases, phaseConductorLabels } from '../../utils/cablePhases.js';
import { conductorMaterialOf } from '../../utils/conductorSize.mjs';
import { isDrawnMotorCable } from '../../analysis/motorCircuit.mjs';
import {
  computeImpedanceFromPerKm,
  getImpedancePart,
  hasImpedance,
  isCalculatedCableImpedance,
  setImpedancePart
} from '../../utils/cableImpedance.js';

/**
 * How a field shows a stored value: `or` turns every falsy value (0 included)
 * into '', `nullish` keeps 0, `impedance` reads one part of the impedance
 * object, and `color` falls back to black.
 * @typedef {'or'|'nullish'|'impedance'|'color'} CableFieldFill
 */

/**
 * One input on the cable chooser form.
 * @typedef {object} CableChooserField
 * @property {string} name input name and, except for impedance, the cable key
 * @property {string} [label] fixed label text
 * @property {string} [metaKey] key in the cable property metadata that labels the field
 * @property {string} [fallback] label used when the metadata has no label
 * @property {'text'|'number'|'color'} [inputType]
 * @property {string} [min]
 * @property {string} [step]
 * @property {string} [placeholder]
 * @property {CableFieldFill} fill
 * @property {'r'|'x'} [impedancePart]
 * @property {boolean} [fromTemplate] choosing a template sets this field
 * @property {boolean} [clearedWithoutTemplate] choosing no template clears this field
 */

/** @type {ReadonlyArray<CableChooserField>} */
export const CABLE_CHOOSER_FIELDS = Object.freeze([
  { name: 'tag', label: 'Tag', fill: 'or' },
  { name: 'cable_type', label: 'Type', fill: 'or' },
  { name: 'cable_rating', label: 'Cable Rating (V)', inputType: 'number', min: '0', step: 'any', fill: 'or', fromTemplate: true },
  { name: 'conductors', label: 'Conductors', inputType: 'number', fill: 'or' },
  { name: 'phases', label: 'Phases', placeholder: 'A,B,C', fill: 'or' },
  { name: 'conductor_size', metaKey: 'conductor_size', fallback: 'Conductor Size', fill: 'or', fromTemplate: true },
  { name: 'conductor_material', metaKey: 'conductor_material', fallback: 'Conductor Material', fill: 'or', fromTemplate: true },
  { name: 'parallel_count', label: 'Parallel Runs', inputType: 'number', min: '1', step: '1', placeholder: '1', fill: 'or' },
  { name: 'ocpd_rating', label: 'Breaker or Fuse Rating (A)', inputType: 'number', min: '0', step: 'any', placeholder: 'Blank: next size above 125% of the load', fill: 'or' },
  { name: 'resistance_per_km', metaKey: 'resistance_per_km', fallback: 'Resistance (Ω/km)', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'reactance_per_km', metaKey: 'reactance_per_km', fallback: 'Reactance (Ω/km)', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'zero_sequence_impedance', metaKey: 'zero_sequence_impedance', fallback: 'Zero Sequence Impedance', fill: 'or', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'mutual_coupling', metaKey: 'mutual_coupling', fallback: 'Mutual Coupling', fill: 'or', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'length', metaKey: 'length', fallback: 'Length', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true },
  { name: 'operating_temp', metaKey: 'operating_temp', fallback: 'Operating Temperature (°C)', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'ambient_temp', metaKey: 'ambient_temp', fallback: 'Ambient Temperature (°C)', inputType: 'number', step: 'any', fill: 'or', fromTemplate: true },
  { name: 'thermal_rating_ampacity', metaKey: 'thermal_rating_ampacity', fallback: 'Thermal Rating/Ampacity (A)', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'shield_armor', metaKey: 'shield_armor', fallback: 'Shield/Armor Data', fill: 'or', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'impedance_per_length', metaKey: 'impedance_per_length', fallback: 'Impedance per Length', fill: 'or', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'capacitance_per_km', metaKey: 'capacitance_per_km', fallback: 'Capacitance (µF/km)', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'insulation_type', metaKey: 'insulation_type', fallback: 'Insulation Type', fill: 'or', fromTemplate: true },
  { name: 'install_method', metaKey: 'install_method', fallback: 'Installation Type', fill: 'or', fromTemplate: true },
  { name: 'short_circuit_rating', metaKey: 'short_circuit_rating', fallback: 'Short Circuit Rating (kA)', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'grouping_factor', metaKey: 'grouping_factor', fallback: 'Grouping Factor', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'resistance_temp_correction_coeff', metaKey: 'resistance_temp_correction_coeff', fallback: 'Resistance Temp Correction Coeff', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'core_configuration', metaKey: 'core_configuration', fallback: 'Core Configuration (1C,3C)', fill: 'or', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'ground_return_path_resistance', metaKey: 'ground_return_path_resistance', fallback: 'Ground Return Path Resistance', inputType: 'number', step: 'any', fill: 'nullish', fromTemplate: true, clearedWithoutTemplate: true },
  { name: 'impedance_r', label: 'Impedance R (Ω)', inputType: 'number', step: 'any', placeholder: 'Blank: from Ω/km × length', fill: 'impedance', impedancePart: 'r', fromTemplate: true },
  { name: 'impedance_x', label: 'Impedance X (Ω)', inputType: 'number', step: 'any', placeholder: 'Blank: from Ω/km × length', fill: 'impedance', impedancePart: 'x', fromTemplate: true },
  { name: 'color', label: 'Color', inputType: 'color', fill: 'color' }
]);

export const DEFAULT_CABLE_COLOR = '#000000';

/**
 * The sizing results kept on the conductor size input between sizing and saving.
 * @typedef {object} CableSizingState
 * @property {string} calcAmpacity
 * @property {string} voltageDrop
 * @property {string} sizingWarning
 * @property {string} codeRef
 * @property {string} sizingReport
 */

/** @returns {CableSizingState} */
export function emptySizingState() {
  return { calcAmpacity: '', voltageDrop: '', sizingWarning: '', codeRef: '', sizingReport: '' };
}

/**
 * The form text for one field of a stored cable.
 * @param {CableChooserField} field
 * @param {Record<string, any>} record
 * @returns {any}
 */
export function cableFieldValue(field, record) {
  if (field.fill === 'impedance') {
    // A calculated value stays out of the form: a filled field counts as typed
    // and would keep the old value when the length changes.
    if (isCalculatedCableImpedance(record)) return '';
    return getImpedancePart(record, field.impedancePart || 'r') || '';
  }
  if (field.fill === 'color') return record.color || DEFAULT_CABLE_COLOR;
  const value = record[field.name];
  return field.fill === 'nullish' ? (value ?? '') : (value || '');
}

/**
 * Copy a cable record so the chooser can offer it without sharing its impedance object.
 * @param {Record<string, any>} record
 * @param {Record<string, any>} [overrides]
 */
function cloneTemplate(record, overrides = {}) {
  /** @type {Record<string, any>} */
  const template = { ...record, ...overrides };
  if (hasImpedance(record)) template.impedance = { ...record.impedance };
  return template;
}

/**
 * The cables already in the project, one per tag, offered in the "Existing"
 * list: cable schedule rows first, then cable and busway components, then
 * cables stored on connections.
 * @param {Record<string, any>[]} cables
 * @param {Record<string, any>[]} components
 * @param {(comp: any) => boolean} isConductorSegmentComponent
 * @returns {Record<string, any>[]}
 */
export function collectExistingCableTemplates(cables, components, isConductorSegmentComponent) {
  /** @type {Record<string, any>[]} */
  const templates = [];
  const seen = new Set();
  (cables || []).forEach(c => {
    if (seen.has(c.tag)) return;
    templates.push(cloneTemplate(c));
    seen.add(c.tag);
  });
  (components || []).forEach(c => {
    if (isConductorSegmentComponent(c) && c.cable && !seen.has(c.cable.tag)) {
      templates.push(cloneTemplate(c.cable, {
        phases: formatCablePhases(c.cable),
        conductors: c.cable.conductors
      }));
      if (c.cable.tag) seen.add(c.cable.tag);
    }
    (c.connections || []).forEach(/** @param {any} conn */ conn => {
      if (!conn.cable || seen.has(conn.cable.tag)) return;
      templates.push(cloneTemplate(conn.cable, {
        phases: formatCablePhases(conn.phases),
        conductors: conn.conductors || conn.cable?.conductors
      }));
      seen.add(conn.cable.tag);
    });
  });
  return templates;
}

/**
 * Form values written when a cable template is picked (`template` set) or the
 * template choice is cleared (`template` null).
 * @param {Record<string, any>|null|undefined} template
 * @returns {Record<string, any>}
 */
export function templateFormValues(template) {
  /** @type {Record<string, any>} */
  const values = {};
  CABLE_CHOOSER_FIELDS.forEach(field => {
    if (template && field.fromTemplate) values[field.name] = cableFieldValue(field, template);
    else if (!template && field.clearedWithoutTemplate) values[field.name] = '';
  });
  return values;
}

/**
 * Form values written when an existing cable is picked (`cable` set) or the
 * choice goes back to a new cable (`cable` null, which clears every field).
 * @param {Record<string, any>|null|undefined} cable
 * @returns {Record<string, any>}
 */
export function existingCableFormValues(cable) {
  /** @type {Record<string, any>} */
  const values = {};
  CABLE_CHOOSER_FIELDS.forEach(field => {
    if (cable) values[field.name] = cableFieldValue(field, cable);
    else values[field.name] = field.fill === 'color' ? DEFAULT_CABLE_COLOR : '';
  });
  return values;
}

/**
 * The form state when the chooser opens on a connection that already has a
 * cable: the field values, the sizing results stored with that cable, and
 * the tag to select in the "Existing" list when it is offered there.
 * @param {Record<string, any>} existingConn connection, or cable component's working connection
 * @param {{ unitPerPx?: number }} diagramScale
 * @returns {{ values: Record<string, any>, sizing: CableSizingState, sizingViolation: boolean, existingTag: any }}
 */
export function connectionFormState(existingConn, diagramScale) {
  const existing = existingConn.cable || existingConn;
  const values = existingCableFormValues(existing);
  values.conductors = existingConn.conductors || existing.conductors || '';
  const presetPhases = hasStoredPhases(existingConn.phases)
    ? formatCablePhases(existingConn.phases)
    : formatCablePhases(existing);
  values.phases = presetPhases || '';
  const autoLen = (existingConn.length || 0) * (diagramScale?.unitPerPx || 1);
  if (existing.length) values.length = existing.length;
  else if (autoLen) values.length = autoLen.toFixed(2);
  else values.length = '';
  return {
    values,
    sizing: {
      calcAmpacity: existing.calc_ampacity || '',
      voltageDrop: existing.voltage_drop_pct || existing.voltage_drop || '',
      sizingWarning: existing.sizing_warning || '',
      codeRef: existing.code_reference || '',
      sizingReport: existing.sizing_report || ''
    },
    sizingViolation: !!existing.sizing_warning,
    existingTag: existing.tag
  };
}

/**
 * True when a connection stores its own phases, even an empty list.
 * @param {unknown} value
 */
export function hasStoredPhases(value) {
  if (Array.isArray(value)) return true;
  return value !== undefined && value !== null && value !== '';
}

/** Cable data the sizing uses that the form does not show; kept when the cable is saved. */
const KEPT_CABLE_FIELDS = Object.freeze([
  'terminal_temp_rating', 'insulation_rating', 'power_factor', 'conduit_material', 'raceway_material', 'load_type'
]);

/**
 * The rating of the device a new cable leaves from: a breaker's trip rating or a fuse's
 * rating. A breaker frame size is not used, since the trip can be set well below it.
 * @param {Record<string, any>|null|undefined} source
 * @returns {number|''}
 */
export function sourceDeviceRating(source) {
  const type = String(source?.type || '').toLowerCase();
  if (type !== 'breaker' && type !== 'fuse') return '';
  const rating = Number(source?.protectiveDevice?.continuousCurrentA ?? source?.protectiveDevice?.tripRatingA
    ?? source?.trip_rating_a ?? source?.props?.trip_rating_a
    ?? (type === 'fuse' ? source?.rating_a ?? source?.props?.rating_a : undefined));
  return Number.isFinite(rating) && rating > 0 ? rating : '';
}

/**
 * The load and parameters for sizing the conductor from the form.
 * @param {Record<string, any>|null|undefined} source
 * @param {Record<string, any>|null|undefined} target
 * @param {{ length?: string, conductor_material?: string, conductor_size?: string, ambient_temp?: string, conductors?: string, phases?: string, parallel_count?: string, ocpd_rating?: string }} values
 * @param {Record<string, any>|null} [cable] the cable being edited, for what the form does not show
 */
export function buildSizingRequest(source, target, values, cable = null) {
  return {
    load: {
      current: parseFloat(target?.current) || 0,
      voltage: parseFloat(target?.voltage) || parseFloat(source?.voltage) || 0,
      phases: phaseConductorLabels(values.phases || target?.phases || source?.phases || 3).length || 3
    },
    params: {
      length: parseFloat(values.length || '') || 0,
      material: conductorMaterialOf(values.conductor_material, values.conductor_size) || 'cu',
      insulation_rating: parseFloat(cable?.insulation_rating) || parseFloat(target?.insulation_rating) || 90,
      ambient: parseFloat(values.ambient_temp || '') || parseFloat(source?.ambient) || 30,
      maxVoltageDrop: parseFloat(target?.maxVoltageDrop) || 3,
      conductors: parseInt(values.conductors || '') || 1,
      code: target?.code || 'NEC',
      ocpd_rating: values.ocpd_rating,
      parallel_count: values.parallel_count,
      terminal_rating: cable?.terminal_temp_rating,
      power_factor: cable?.power_factor,
      conduit_material: cable?.conduit_material ?? cable?.raceway_material,
      motor: isDrawnMotorCable(cable || {}, target)
    }
  };
}

/**
 * The sizing state to keep after a sizing run. A result with a size is a
 * pass; anything else is a violation.
 * @param {Record<string, any>} res result of `sizeConductor`
 * @returns {{ ok: boolean, sizing: CableSizingState }}
 */
export function sizingStateFromResult(res) {
  if (res.size) {
    return {
      ok: true,
      sizing: {
        calcAmpacity: (res.totalAmpacity ?? res.ampacity).toFixed(2),
        voltageDrop: res.voltageDrop.toFixed(2),
        sizingWarning: '',
        codeRef: res.codeRef,
        sizingReport: JSON.stringify(res.report || {})
      }
    };
  }
  return {
    ok: false,
    sizing: {
      calcAmpacity: '',
      voltageDrop: '',
      sizingWarning: res.violation,
      codeRef: res.codeRef || '',
      sizingReport: JSON.stringify(res.report || {})
    }
  };
}

/**
 * What a sizing run chose, with the rule when the breaker or the parallel minimum set it.
 * @param {Record<string, any>} res result of `sizeConductor` with a size
 * @returns {string}
 */
export function sizingMessage(res) {
  const sets = res.report?.parallelCount > 1 ? `${res.report.parallelCount} sets of ` : '';
  const rule = String(res.report?.governingRule || '');
  if (rule.startsWith('NEC 240.4')) return `Sized to ${sets}${res.size} for the ${res.report.ocpdRating} A device (${rule})`;
  if (rule.startsWith('NEC')) return `Sized to ${sets}${res.size} (${rule})`;
  return `Sized to ${sets}${res.size}`;
}

/**
 * A form number: '' when blank, the number when it parses, otherwise the text.
 * @param {unknown} value
 * @returns {number|string}
 */
export function parseCableNumber(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  const num = Number(raw);
  return Number.isFinite(num) ? num : raw;
}

/**
 * The chooser's result from the submitted form.
 * @param {Record<string, string>} values input values by field name
 * @param {CableSizingState} sizing
 * @param {object} context
 * @param {Record<string, any>|null|undefined} context.source
 * @param {Record<string, any>|null|undefined} context.target
 * @param {Record<string, any>|null|undefined} context.existingConn
 * @param {{ unitPerPx?: number, unit?: string }|null|undefined} context.diagramScale
 * @param {(comp: any) => string} context.getComponentTag
 * @param {Record<string, any>|null} [context.baseCable] the cable the form was filled from
 */
export function buildCableResult(values, sizing, { source, target, existingConn, diagramScale, getComponentTag, baseCable = null }) {
  const phases = String(values.phases || '')
    .split(',')
    .map(p => p.trim().toUpperCase())
    .filter(Boolean);
  const conductors = values.conductors;
  const manualLen = String(values.length || '').trim() !== '';
  /** @type {Record<string, any>} */
  const cable = {
    tag: values.tag,
    cable_type: values.cable_type,
    cable_rating: parseCableNumber(values.cable_rating),
    conductors,
    conductor_size: values.conductor_size,
    conductor_material: values.conductor_material,
    resistance_per_km: parseCableNumber(values.resistance_per_km),
    reactance_per_km: parseCableNumber(values.reactance_per_km),
    zero_sequence_impedance: values.zero_sequence_impedance,
    mutual_coupling: values.mutual_coupling,
    insulation_type: values.insulation_type,
    operating_temp: parseCableNumber(values.operating_temp),
    ambient_temp: parseCableNumber(values.ambient_temp),
    install_method: values.install_method,
    thermal_rating_ampacity: parseCableNumber(values.thermal_rating_ampacity),
    shield_armor: values.shield_armor,
    impedance_per_length: values.impedance_per_length,
    capacitance_per_km: parseCableNumber(values.capacitance_per_km),
    short_circuit_rating: parseCableNumber(values.short_circuit_rating),
    grouping_factor: parseCableNumber(values.grouping_factor),
    resistance_temp_correction_coeff: parseCableNumber(values.resistance_temp_correction_coeff),
    core_configuration: values.core_configuration,
    ground_return_path_resistance: parseCableNumber(values.ground_return_path_resistance),
    color: values.color,
    phases,
    calc_ampacity: sizing.calcAmpacity || '',
    voltage_drop_pct: sizing.voltageDrop || '',
    sizing_warning: sizing.sizingWarning || '',
    code_reference: sizing.codeRef || '',
    sizing_report: sizing.sizingReport || ''
  };
  ['parallel_count', 'ocpd_rating'].forEach(name => {
    const number = parseCableNumber(values[name]);
    if (number !== '') cable[name] = number;
  });
  if (baseCable && baseCable.tag === values.tag) {
    KEPT_CABLE_FIELDS.forEach(name => {
      if (baseCable[name] !== undefined) cable[name] = baseCable[name];
    });
  }
  setImpedancePart(cable, 'r', values.impedance_r, { keepEmpty: false });
  setImpedancePart(cable, 'x', values.impedance_x, { keepEmpty: false });
  const manualImpedanceProvided =
    (typeof values.impedance_r === 'string' && values.impedance_r.trim() !== '') ||
    (typeof values.impedance_x === 'string' && values.impedance_x.trim() !== '');
  if (existingConn?.cable?.operating_voltage !== undefined) {
    cable.operating_voltage = existingConn.cable.operating_voltage;
  }
  let resolvedLength = null;
  let lengthUnit = 'ft';
  if (manualLen) {
    const manualValue = parseCableNumber(values.length);
    cable.length = manualValue;
    cable.manual_length = true;
    if (typeof manualValue === 'number' && Number.isFinite(manualValue) && manualValue > 0) {
      resolvedLength = manualValue;
    }
  } else {
    const connLength = Number(existingConn?.length);
    const unitPerPx = Number(diagramScale?.unitPerPx);
    if (Number.isFinite(connLength) && connLength > 0) {
      const scaleFactor = Number.isFinite(unitPerPx) && unitPerPx > 0 ? unitPerPx : 1;
      resolvedLength = connLength * scaleFactor;
      // 'in' is only the drawing scale's default label; the Cable Schedule takes this same number as feet.
      if (diagramScale?.unit && diagramScale.unit !== 'in') lengthUnit = diagramScale.unit;
    }
  }
  if (!manualImpedanceProvided && !hasImpedance(cable) && resolvedLength !== null) {
    const derivedImpedance = computeImpedanceFromPerKm({
      resistancePerKm: cable.resistance_per_km,
      reactancePerKm: cable.reactance_per_km,
      length: resolvedLength,
      unit: lengthUnit
    });
    if (derivedImpedance) cable.impedance = derivedImpedance;
  }
  /** @type {Record<string, any>} */
  const resolvedCable = {
    ...cable,
    from_tag: getComponentTag(source),
    to_tag: getComponentTag(target)
  };
  if (hasImpedance(cable)) resolvedCable.impedance = { ...cable.impedance };
  return {
    cable: resolvedCable,
    phases: phases.slice(),
    conductors,
    impedance: hasImpedance(cable) ? { ...cable.impedance } : undefined
  };
}
