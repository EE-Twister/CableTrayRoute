// @ts-check
import { showFieldMessage } from '../components/fieldMessage.js';

/**
 * Reads a number field, and says beside it what is wrong.
 * @param {any} field @param {{ min?: number, max?: number, above?: number, whole?: boolean, unit?: string }} [limits] `above` is a limit that itself doesn't count
 * @returns {number | null}
 */
export function readNumberField(field, { min, max, above, whole = false, unit = '' } = {}) {
  const text = String(field?.value ?? '').trim();
  const value = Number(text);
  const suffix = unit ? ` ${unit}` : '';
  const wrong = !text || !Number.isFinite(value) || (whole && !Number.isInteger(value))
    || (min !== undefined && value < min) || (max !== undefined && value > max) || (above !== undefined && value <= above);
  if (!wrong) return value;
  const kind = whole ? 'a whole number' : 'a number';
  const range = min !== undefined && max !== undefined ? ` from ${min} to ${max}${suffix}` : above !== undefined ? ` above ${above}${suffix}` : min !== undefined ? ` of ${min}${suffix} or more` : max !== undefined ? ` of ${max}${suffix} or less` : '';
  showFieldMessage(field, `Enter ${kind}${range}.`);
  return null;
}
