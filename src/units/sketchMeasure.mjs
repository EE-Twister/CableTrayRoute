/**
 * For an input sketch field that follows the Units setting: the drawing gets the base number, and prints it in the unit
 * that is on screen.
 *
 *   fields: { width: { input: '#tray-width', label: 'Tray width', ...inBase('in') } }
 *   onUnitsChange(() => sketch.refresh());
 */
import { formatMeasure, unitLabel } from './unitLayer.mjs';

/** @param {string} base unit key, such as 'in' */
export const inBase = base => ({ unit: () => unitLabel(base), text: value => formatMeasure(value, base) });
