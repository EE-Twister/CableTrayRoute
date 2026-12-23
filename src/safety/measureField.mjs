/**
 * Fields of an input sketch that follow the Units setting. The page's script and the drawing's geometry keep the base
 * unit; only the words in the drawing change (src/components/inputSketch.mjs, src/units/unitLayer.mjs).
 *
 *   createInputSketch({ fields: { depth: measured('#burial-depth', 'Burial depth', 'ft') }, ... })
 */
import { withUnit } from '../../analysis/answerModel.mjs';
import { inUnits, unitLabel } from '../units/unitLayer.mjs';
import { unitOf } from '../units/unitTable.mjs';

/** "3 m" or "9.84 ft", without zeros that say nothing. @param {number} value @param {string} base */
export const sayMeasure = (value, base) => inUnits(withUnit(value, unitOf(base).label), base);

/**
 * @param {string|HTMLElement} input selector or element
 * @param {string} label
 * @param {string} base unit the field is stored in, a key of src/units/unitTable.mjs
 * @param {{ optional?: boolean, min?: number, max?: number }} [options] limits in the base unit
 */
export const measured = (input, label, base, options = {}) => ({
  input, label, unit: () => unitLabel(base), read: element => element?.value ?? '', text: value => sayMeasure(Number(value), base), ...options,
});
