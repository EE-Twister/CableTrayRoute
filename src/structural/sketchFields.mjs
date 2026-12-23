/**
 * Inputs of a sketch in the units the person chose. The field itself always holds the base unit (src/units/unitLayer.mjs),
 * so the drawing calculates in base units and only its words change.
 */
import { formatMeasure, onUnitsChange, unitLabel } from '../units/unitLayer.mjs';

/** A measure as a person writes it: "36 in" and not "36.00 in". @param {number} value @param {string} base @param {{ digits?: number, other?: string }} [options] */
export const tidyText = (value, base, options) => formatMeasure(value, base, options).replace(/(\d)\.0+(?= |$)/, '$1').replace(/(\.\d*[1-9])0+(?= |$)/, '$1');

/**
 * A number with a unit: measured('#span', 'Span', 'ft', { digits: 1, min: 1, max: 40 }).
 * `min` and `max` are in the base unit, as the limits of the input itself are.
 * @param {string} input @param {string} label @param {string} base
 * @param {{ digits?: number, optional?: boolean, min?: number, max?: number }} [options]
 */
export const measured = (input, label, base, { digits = 1, ...more } = {}) => ({
  input, label, unit: () => unitLabel(base), text: value => tidyText(value, base, { digits }), ...more,
});

/** Draws a sketch again when the units change, since that is no input event. */
export const followUnits = sketch => { onUnitsChange(() => sketch.refresh()); return sketch; };
