// @ts-check
/**
 * The project's design criteria as values with their source. They are set on the Dashboard under Design Basis, and
 * every page that sizes or checks something starts from them. With none saved, the built-in ones read "Default".
 */
import { DEFAULT_DESIGN_BASIS, normalizeDesignBasis } from './designBasis.mjs';
import { defaultValue, projectValue } from './valueRecord.mjs';

/** @typedef {import('./valueRecord.mjs').ValueRecord} ValueRecord */

const SOURCE = 'Design basis';
/** NEC 210.19 and 215.2 informational notes: 3% for a feeder or branch circuit, 5% for both together. */
const COMBINED_DROP_LIMIT_PCT = 5;

/** @type {Array<['sizingDefaults'|'routingDefaults', string, string]>} */
const CRITERIA = [
  ['sizingDefaults', 'conductorMaterial', ''],
  ['sizingDefaults', 'insulationType', ''],
  ['sizingDefaults', 'temperatureRatingC', '°C'],
  ['sizingDefaults', 'installationType', ''],
  ['sizingDefaults', 'defaultPowerFactor', ''],
  ['sizingDefaults', 'voltageDropLimitPct', '%'],
  ['sizingDefaults', 'continuousLoadPolicy', ''],
  ['routingDefaults', 'fillLimitPct', '%'],
  ['routingDefaults', 'supportSpacingFt', 'ft'],
  ['routingDefaults', 'defaultLengthFt', 'ft'],
  ['routingDefaults', 'defaultTrayWidthIn', 'in'],
  ['routingDefaults', 'defaultTrayDepthIn', 'in'],
];

/**
 * @param {any} designBasis as getDesignBasis() returns it, or null
 * @returns {Record<string, ValueRecord>} by name: conductorMaterial, insulationType, temperatureRatingC,
 *   installationType, defaultPowerFactor, voltageDropLimitPct, continuousLoadPolicy, fillLimitPct, supportSpacingFt, ...
 */
export function designLimits(designBasis) {
  const basis = /** @type {any} */ (normalizeDesignBasis(designBasis));
  return Object.fromEntries(CRITERIA.map(([group, name, unit]) => {
    const saved = designBasis?.[group]?.[name];
    const entered = saved !== undefined && saved !== null && String(saved).trim() !== '';
    return [name, entered
      ? projectValue(basis[group][name], unit, SOURCE, 'Set for the project on the Dashboard.')
      : defaultValue(/** @type {any} */ (DEFAULT_DESIGN_BASIS)[group][name], unit, 'The built-in value. Set your own under Design Basis on the Dashboard.', SOURCE)];
  }));
}

/**
 * The voltage-drop limits for a run of the study: the project's own for a feeder and for a branch circuit, and
 * 5% for the two together, or the project's limit where that is higher.
 * @param {any} designBasis the saved design basis, or null when none was saved
 * @returns {import('./voltageDropStudy.mjs').VoltageDropLimits}
 */
export function voltageDropLimits(designBasis) {
  const { value, state } = designLimits(designBasis).voltageDropLimitPct;
  const each = Number(value);
  return { feeder: each, branch: each, combined: Math.max(COMBINED_DROP_LIMIT_PCT, each), source: state === 'project' ? 'project' : 'default' };
}
