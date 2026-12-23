/**
 * The first number above 0 in a value, or null: 12, '12', '12 in'.
 * @param {any} value
 * @returns {number|null}
 */
export function parsePositiveNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const text = String(value ?? '').trim();
  if (!text) return null;
  const direct = Number.parseFloat(text);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const match = text.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
