/** Fields of an input sketch that follow the Units setting: their inputs hold the base unit, the words show the chosen one. */
import { measure, unitLabel } from '../units/unitLayer.mjs';

/** "3.05 m", without zeros at the end. @param {number} value @param {string} base unit key */
export const shortMeasure = (value, base) => {
  const { text, label } = measure(value, base);
  return `${text.includes('.') ? text.replace(/\.?0+$/, '') : text} ${label}`;
};

/** @param {string} input selector @param {string} label @param {string} base unit key @param {object} [more] */
export const measured = (input, label, base, more = {}) => ({
  input, label, unit: () => unitLabel(base), text: value => shortMeasure(value, base), ...more,
});
