// @ts-check
/**
 * Numbers with more digits than anybody typed. 3 m is kept as 9.84251968504 ft, so that it comes back as 3 m.
 * In US units its field shows 9.84252 and still holds every digit (see unitLayer.mjs).
 */

const NUMBER = /[-+]?(?:\d+\.\d+|\.\d+)(?:[eE][-+]?\d+)?/g;
/** Converted values are kept to 12 digits. A person hardly types ten. */
const LONG = 10;

/** @param {string} number */
const isLong = number => number.replace(/[eE].*$/, '').replace(/[^\d]/g, '').replace(/^0+/, '').length >= LONG;

/** @param {any} text */
export const hasLongNumber = text => typeof text === 'string' && text.length > LONG && (text.match(NUMBER) || []).some(isLong);

/** Six digits, or two decimals where the whole part is longer. Other numbers stay as they are. @param {string} text */
export const shortenNumbers = text => text.replace(NUMBER, number => {
  if (!isLong(number)) return number;
  const value = Number(number);
  const whole = String(Math.trunc(Math.abs(value))).length;
  return String(Number(value.toPrecision(Math.max(6, whole + 2))));
});
