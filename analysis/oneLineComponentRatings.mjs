/**
 * The voltage and current of a One-Line component as one value each.
 *
 * A component can hold the same voltage under several names, and Load Flow reads another name than the schedules
 * do. Reading takes the shared value first, and a change goes to every name that holds it.
 */
import { withoutVoltageMarks } from '../utils/numberText.mjs';
import { normalizeVoltageToVolts } from '../utils/voltage.js';
import { readSystemVoltage } from './systemVoltage.mjs';

/** The rating of these parts is not the voltage of the system they stand in. */
const OWN_RATING_TYPES = new Set(['breaker', 'fuse', 'recloser', 'relay', 'switch', 'contactor', 'ct', 'vt', 'pt', 'meter', 'cable', 'busway']);
const SYSTEM_VOLTAGE_FIELDS = ['voltage', 'volts', 'nominal_voltage_vdc', 'baseKV', 'kV', 'kv', 'nominalVoltage', 'nominal_voltage', 'prefault_voltage', 'ac_voltage_kv', 'rated_kv', 'source_voltage_base', 'rated_voltage_kv'];
const RATING_FIELDS = ['rated_voltage_kv', 'kV', 'baseKV'];
/** The names Load Flow or the schedules take a voltage from. The others can be a value of their own. */
const DECIDING_FIELDS = new Set(['voltage', 'volts', 'baseKV', 'kV', 'kv']);
const VOLT_FIELDS = new Set(['voltage', 'volts', 'nominal_voltage_vdc']);
const CURRENT_FIELDS = ['rated_current_a', 'rated_current', 'bus_rating_a'];
const WINDING_FIELDS = [['volts_primary', 'volts_secondary'], ['volts_hv', 'volts_lv', 'volts_tv']];

const positive = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};
const places = component => [component, component?.props].filter(place => place && typeof place === 'object');
const round = value => Number(value.toPrecision(10));

/** Schedule text such as '480/277', '120/208' or '13.8 kV' in kV. A plain number of 100 or more is volts. */
function voltsToKv(value) {
<<<<<<< HEAD
  const text = String(value ?? '').replace(/,(?=\d{3}(?!\d))/g, '');
  // Two numbers name one system, in either order: '120/208' is 208 V between lines.
  const volts = normalizeVoltageToVolts((text.match(/\d+(?:\.\d+)?/g) || []).length > 1 ? readSystemVoltage(text).volts : text);
=======
  const volts = normalizeVoltageToVolts(withoutVoltageMarks(value));
>>>>>>> claude/leftover-rv-c
  return volts > 0 ? round(volts / 1000) : null;
}

const readKv = (place, field) => (VOLT_FIELDS.has(field) ? voltsToKv(place[field])
  : positive(place[field]) !== null ? (positive(place[field]) > 1500 ? positive(place[field]) / 1000 : positive(place[field])) : null);

export const isTransformer = component => String(component?.type || '').toLowerCase() === 'transformer';
export const hasOwnRating = component => OWN_RATING_TYPES.has(String(component?.type || '').toLowerCase());

/** @param {any} component @returns {number|null} the voltage in kV, null when nothing is entered */
export function componentVoltageKv(component = {}) {
  for (const field of hasOwnRating(component) ? RATING_FIELDS : SYSTEM_VOLTAGE_FIELDS) {
    for (const place of places(component)) {
      const kv = readKv(place, field);
      if (kv !== null) return kv;
    }
  }
  return null;
}

/** The winding voltages of a transformer, such as '0.48 / 0.208 kV'. */
export function transformerVoltageText(component = {}) {
  const read = field => places(component).map(place => voltsToKv(place[field])).find(kv => kv !== null) ?? null;
  const windings = WINDING_FIELDS.map(fields => fields.map(read).filter(kv => kv !== null)).find(found => found.length) || [];
  return windings.length ? `${windings.join(' / ')} kV` : '';
}

export function componentCurrentA(component = {}) {
  for (const field of CURRENT_FIELDS) {
    for (const place of places(component)) {
      const amps = positive(place[field]);
      if (amps !== null) return amps;
    }
  }
  return null;
}

const written = (previous, value) => (typeof previous === 'string' ? String(value) : value);

/** A copy of the component with its voltage changed, or the component itself when it already has it. */
export function withVoltageKv(component, kv) {
  const before = componentVoltageKv(component);
  const next = { ...component, props: { ...(component.props || {}) } };
  const own = hasOwnRating(component);
  let changed = false;
  let stored = false;
  if (!own || before !== kv) {
    for (const place of places(next)) {
      for (const field of own ? RATING_FIELDS : SYSTEM_VOLTAGE_FIELDS) {
        const current = readKv(place, field);
        if (current === null || !(DECIDING_FIELDS.has(field) || current === before)) continue;
        stored = true;
        if (current === kv) continue;
        place[field] = written(place[field], VOLT_FIELDS.has(field) ? round(kv * 1000) : kv);
        changed = true;
      }
    }
  }
  if (own) {
    if (before === kv) return component;
    next.props.rated_voltage_kv = kv;
    return next;
  }
  // Load Flow and the schedules read `voltage`; a rating alone says nothing to them.
  const readable = places(next).some(place => [...DECIDING_FIELDS, 'nominal_voltage_vdc'].some(field => readKv(place, field) !== null));
  if (!readable) {
    next.voltage = round(kv * 1000);
    changed = true;
  }
  return changed || !stored ? next : component;
}

/** A copy of the component with its rated current changed, or the component itself when it already has it. */
export function withCurrentA(component, amps) {
  if (componentCurrentA(component) === amps) return component;
  const next = { ...component, props: { ...(component.props || {}) } };
  places(next).forEach(place => CURRENT_FIELDS.forEach(field => {
    if (positive(place[field]) !== null) place[field] = written(place[field], amps);
  }));
  next.props.rated_current_a = amps;
  return next;
}

/** Motors and other loads: a nameplate of 460 V is not the voltage of the 480 V bus that feeds them. */
const isLoad = component => /load|motor/i.test(String(component?.type || ''));

/**
 * The component after its schedule row went from one voltage to another. Only the copies that hold the old voltage
 * follow, so a value of its own stays. Transformers, protective devices and loads keep what they have.
 * @param {any} component
 * @param {any} before the row's voltage as it was, such as '480/277'
 * @param {any} after
 */
export function withRowVoltage(component, before, after) {
  const [from, to] = [voltsToKv(before), voltsToKv(after)];
  if (from === null || to === null || from === to || isTransformer(component) || hasOwnRating(component) || isLoad(component)) return component;
  const next = { ...component, ...(component.props ? { props: { ...component.props } } : {}) };
  let changed = false;
  places(next).forEach(place => SYSTEM_VOLTAGE_FIELDS.forEach(field => {
    if (readKv(place, field) !== from) return;
    place[field] = written(place[field], VOLT_FIELDS.has(field) ? round(to * 1000) : to);
    changed = true;
  }));
  return changed ? next : component;
}
