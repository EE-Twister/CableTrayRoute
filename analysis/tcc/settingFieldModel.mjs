// @ts-check
/**
 * What the form for trip settings offers for one setting of a device: the values that the device has, a range to type
 * in, or only its text. A setting that the device's data gives neither steps nor a range for can't be changed: a
 * published fuse curve is the curve of that one rating, and moving it for another rating would be a guess.
 */
import { deviceHasCurveData } from './deviceCurveData.mjs';
import { isTripDial } from '../tripUnitCurve.mjs';
import { formatSettingLabel, formatSettingValue, getSettingOptions, resolveSettingType, snapSettingValue, valuesEqual } from './settingModel.mjs';

/** The settings that scaleCurve() in tccUtils.js reads. Relays drawn from a formula have their own three. */
const CURVE_FIELDS = ['pickup', 'longTimePickup', 'ampRating', 'time', 'delay', 'longTimeDelay', 'shortTimePickup', 'shortTimeDelay',
  'instantaneous', 'instantaneousPickup', 'instantaneousDelay', 'instantaneousMax', 'curveProfile'];

/** Whether changing this setting moves the curve on the chart. @param {any} device @param {string} field */
export function settingMovesCurve(device, field) {
  if (!deviceHasCurveData(device)) return false;
  if (device.tripModel) return isTripDial(device, field);
  if (device.magneticTrip) return field === 'pickup';
  if (device.iec60255 === true) return ['pickup', 'tms', 'curveFamily'].includes(field);
  if (device.ieeeC37112 === true) return ['pickup', 'td', 'curveFamily'].includes(field);
  return CURVE_FIELDS.includes(field);
}

/** @param {any} value */
const numberOf = value => (value === null || value === undefined || value === '' || typeof value === 'object' || !Number.isFinite(Number(value)) ? null : Number(value));

/**
 * The range that the device's data gives for a setting, or null.
 * @param {any} device @param {string} field @returns {{ min: number, max: number, step: number | null, unit: string } | null}
 */
export function settingRange(device, field) {
  for (const source of [device?.settingOptions?.[field], device?.protectionSettings?.[field]]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    const [min, max, step] = [numberOf(source.min), numberOf(source.max), numberOf(source.step)];
    if (min !== null && max !== null && max > min) return { min, max, step: step && step > 0 ? step : null, unit: source.unit === 'xIn' ? '× In' : String(source.unit || '') };
  }
  return null;
}

/** @param {any} value */
const textOf = value => (value === null || value === undefined || typeof value === 'object' ? '' : formatSettingValue(value) || String(value));

/**
 * @typedef {{
 *   field: string, label: string, kind: 'choice' | 'range' | 'fixed', valueType: string, defaultValue: string, moves: boolean,
 *   text: string, value: string, options: Array<{ valueStr: string, label: string }>,
 *   range: { min: number, max: number, step: number | null, unit: string } | null
 * }} SettingField
 */

/**
 * @param {any} device @param {string} field @param {any} [saved] the value set in the project, if any
 * @returns {SettingField}
 */
export function describeSettingField(device, field, saved) {
  const own = device?.settings?.[field];
  const steps = getSettingOptions(device, field);
  const range = steps.length ? null : settingRange(device, field);
  const isSet = saved !== undefined && saved !== null && saved !== '';
  const active = isSet ? saved : own;
  const common = {
    field, label: formatSettingLabel(field, device), moves: settingMovesCurve(device, field), range,
    valueType: range ? 'number' : resolveSettingType(typeof own === 'object' ? undefined : own, steps.length ? steps : null),
    defaultValue: own === undefined || own === null || typeof own === 'object' ? '' : String(own),
  };
  if (steps.length > 1) {
    const nearest = active === undefined || active === null ? steps[0].value : snapSettingValue(device, field, active);
    return { ...common, kind: 'choice', options: steps, text: textOf(active), value: (steps.find(step => valuesEqual(step.value, nearest)) ?? steps[0]).valueStr };
  }
  if (range) return { ...common, kind: 'range', options: [], text: textOf(active), value: isSet ? textOf(saved) && String(saved) : '' };
  if (!steps.length && isSet && !valuesEqual(saved, own)) {
    // An older version let any number be typed. It counts until the user goes back to the device's own.
    return { ...common, kind: 'choice', text: textOf(saved), value: String(saved), options: [{ valueStr: common.defaultValue, label: `${textOf(own) || 'Not set'} (the device’s own)` }, { valueStr: String(saved), label: `${textOf(saved)} (set in this project)` }] };
  }
  return { ...common, kind: 'fixed', options: [], text: textOf(steps[0]?.value ?? own), value: '' };
}

/** "63 to 80 A" @param {NonNullable<SettingField['range']>} range */
export const rangeText = ({ min, max, unit, step }) => `${formatSettingValue(min)} to ${formatSettingValue(max)}${unit ? ` ${unit}` : ''}${step ? `, in steps of ${formatSettingValue(step)}` : ''}`;

/**
 * Why a typed value can't be used, or ''. A blank one is the device's own.
 * @param {SettingField} setting @param {string} text
 */
export function refuseTypedSetting(setting, text) {
  const { range } = setting;
  if (!range || String(text).trim() === '') return '';
  const value = Number(text);
  const name = setting.label.replace(/\s*\(.*\)$/, '');
  if (!Number.isFinite(value)) return `${name} has to be a number.`;
  if (value < range.min || value > range.max) return `${name} goes from ${rangeText({ ...range, step: null })} on this device. ${formatSettingValue(value)} is not used.`;
  // A range that starts between two steps, such as 0.067 s, takes the round ones as well.
  const { step } = range;
  const isOnStep = (/** @type {number} */ from) => !step || Math.abs((value - from) / step - Math.round((value - from) / step)) <= 1e-6;
  if (!isOnStep(range.min) && !isOnStep(0)) return `${name} goes in steps of ${formatSettingValue(step)} from ${formatSettingValue(range.min)} on this device. ${formatSettingValue(value)} is not used.`;
  return '';
}

/**
 * The line above the settings of a device, or ''.
 * @param {any} device @param {SettingField[]} fields
 */
export function settingsNote(device, fields) {
  // A record of the index knows only that its full record, still to be loaded, has a curve.
  if (device?.hasCurve === true && !fields.length) return '';
  if (!deviceHasCurveData(device)) return 'This device has no curve data, so it is not on the chart.';
  if (!fields.some(field => field.kind !== 'fixed' && field.moves)) return 'The curve of this device is fixed. There is nothing to set.';
  return String(device?.settingsNote || '');
}

/** The settings of a device, in its own order. @param {any} device @param {Record<string, any>} [saved] */
export function describeSettingFields(device, saved = {}) {
  const fields = Object.keys(device?.settings || {}).map(field => describeSettingField(device, field, saved?.[field]));
  // The maker's label of a fuse often only repeats its rating.
  const rating = fields.find(item => item.field === 'ampRating')?.text;
  return fields.filter(item => item.text || item.kind !== 'fixed').filter(item => !(item.field === 'ratingLabel' && item.kind === 'fixed' && item.text === rating));
}
