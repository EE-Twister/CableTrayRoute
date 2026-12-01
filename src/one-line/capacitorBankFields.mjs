// @ts-check
// Property fields for capacitor banks and reactors on the One-Line. Each
// field reads from comp.props first, then the component itself, and writes
// the typed value to both. oneline.js merges these into the property schemas
// of every capacitor and reactor component type.

/**
 * @typedef {'number' | 'checkbox' | 'text'} TuningFieldType
 * @typedef {{ props?: Record<string, unknown>, [key: string]: unknown }} TuningComponent
 * @typedef {{
 *   name: string,
 *   label: string,
 *   type: TuningFieldType,
 *   help: string,
 *   getValue: (comp: TuningComponent | null | undefined) => unknown,
 *   setValue: (comp: TuningComponent | null | undefined, raw: unknown) => void
 * }} TuningField
 */

/**
 * Convert a raw form value to the field's type: numbers parse or become
 * '' when blank or invalid, checkboxes become booleans, text passes through.
 *
 * @param {TuningFieldType} type
 * @param {unknown} raw
 */
export function coerceTuningValue(type, raw) {
  if (type === 'number') {
    if (raw === '' || raw === null || raw === undefined) return '';
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    const parsed = parseFloat(String(raw));
    return Number.isFinite(parsed) ? parsed : '';
  }
  if (type === 'checkbox') {
    return raw === true || raw === 'true' || raw === 'on' || raw === 1;
  }
  return raw ?? '';
}

/**
 * @param {string} name
 * @param {string} label
 * @param {TuningFieldType} type
 * @param {string} help
 * @returns {TuningField}
 */
export function createTuningField(name, label, type, help) {
  return {
    name,
    label,
    type,
    help,
    getValue: comp => {
      if (!comp) return '';
      if (comp.props && Object.prototype.hasOwnProperty.call(comp.props, name)) {
        return comp.props[name];
      }
      return comp[name] ?? '';
    },
    setValue: (comp, raw) => {
      if (!comp) return;
      const value = coerceTuningValue(type, raw);
      if (!comp.props || typeof comp.props !== 'object') {
        comp.props = { ...(comp.props || {}) };
      }
      comp.props[name] = value;
      comp[name] = value;
    }
  };
}

/** @type {readonly TuningField[]} */
export const CAPACITOR_BANK_PROPERTY_FIELDS = Object.freeze([
  createTuningField('rated_kvar', 'Rated Reactive Power (kVAR)', 'number',
    'Defines compensation capacity for capacitor/reactor studies.'),
  createTuningField('rated_kv', 'Rated Voltage (kV)', 'number',
    'Defines operating voltage for harmonic and compensation studies.'),
  createTuningField('steps', 'Steps (#)', 'number',
    'Defines switching granularity. Used for staged bank control.'),
  createTuningField('detuned', 'Detuned Reactor Installed', 'checkbox',
    'Flags whether detuned operation is enabled for resonance mitigation.'),
  createTuningField('tuning_hz', 'Tuning Frequency (Hz)', 'number',
    'Defines detuned tuning point used in harmonic resonance checks.'),
  createTuningField('reactor_pct', 'Reactor Percent (%)', 'number',
    'Defines series reactor percentage used for detuning calculations.'),
  createTuningField('switching_transient_class', 'Switching Transient Class', 'text',
    'Defines switching duty/transient class for capacitor bank operation.'),
  createTuningField('rated_voltage_kv', 'Legacy Rated Voltage (kV)', 'number',
    'Defines operating voltage. Used in power factor correction.'),
  createTuningField('reactive_power_kvar', 'Legacy Reactive Power (kVAR)', 'number',
    'Defines compensation capacity. Used in VAR support.'),
  createTuningField('connection_type', 'Connection Type (Y or Δ)', 'text',
    'Defines grounding scheme. Used in circuit calc.'),
  createTuningField('losses', 'Losses (W or %)', 'text',
    'Defines dielectric loss. Used for heat calc.'),
  createTuningField('discharge_resistor_mohm', 'Discharge Resistor (MΩ)', 'number',
    'Defines safety discharge. Used in transient modeling.'),
  createTuningField('harmonic_impedance', 'Harmonic Impedance', 'text',
    'Defines frequency response. Used in harmonic study.'),
  createTuningField('control_mode', 'Control Mode (manual/auto)', 'text',
    'Defines operation behavior. Used in network control.')
]);
