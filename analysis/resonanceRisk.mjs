// @ts-check
/**
 * One rule for how near a parallel resonance is to trouble, for Capacitor Bank, Frequency Scan and Harmonics: only the
 * harmonic orders that the loads make count. Within half an order of one is danger, within one order caution.
 */
export const RESONANCE_DANGER = 0.5;
export const RESONANCE_CAUTION = 1;
/** The orders that 6, 12 and 24-pulse drives and rectifiers make, 6k ± 1, up to the 25th. */
export const DRIVE_ORDERS = Object.freeze([5, 7, 11, 13, 17, 19, 23, 25]);

export const RESONANCE_RULE = `Danger within ${RESONANCE_DANGER} of an order that is present, caution within ${RESONANCE_CAUTION}.`;

/**
 * @param {number} order of the resonance @param {readonly number[]} [present] orders that the loads make
 * @returns {{ risk: 'danger' | 'caution' | 'low' | 'unjudged', nearest: number | null, distance: number | null }} 'unjudged' when no order is given
 */
export function judgeResonance(order, present = DRIVE_ORDERS) {
  if (!present.length) return { risk: 'unjudged', nearest: null, distance: null };
  const nearest = [...present].sort((a, b) => Math.abs(order - a) - Math.abs(order - b))[0];
  const distance = Math.abs(order - nearest);
  return { risk: distance <= RESONANCE_DANGER ? 'danger' : distance <= RESONANCE_CAUTION ? 'caution' : 'low', nearest, distance };
}

/** 5th, 23rd. @param {number} order */
export const orderName = order => `${order}${{ 1: 'st', 2: 'nd', 3: 'rd' }[order % 100 > 10 && order % 100 < 14 ? 0 : order % 10] || 'th'}`;

/** "5, 7; 11" as numbers, without repeats and in order. Null when something in it isn't an order above 1. @param {any} text */
export function parseOrders(text) {
  const parts = String(text ?? '').split(/[,;\s]+/).filter(Boolean).map(Number);
  if (parts.some(order => !Number.isInteger(order) || order < 2 || order > 50)) return null;
  return [...new Set(parts)].sort((a, b) => a - b);
}
