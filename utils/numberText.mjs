// @ts-check
/** Numbers as people write them. */

/**
 * The text without the marks between thousands: '1,200' and '1 200' are 1200. A mark counts only before exactly
 * three digits, so '1 1/2' and '4 95' stay as they are.
 * @param {any} value @returns {string}
 */
export function withoutThousandsMarks(value) {
  return String(value ?? '').replace(/(\d)[, \u00a0\u2009\u202f](?=\d{3}(?!\d))/g, '$1');
}

/**
 * The same for a voltage, where a space can also stand between two voltages: '13 800' and '13,800' are 13800, and
 * '480 277' stays two numbers. So a space counts only after one or two digits.
 * @param {any} value @returns {string}
 */
export function withoutVoltageMarks(value) {
  return String(value ?? '').replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/((?:^|[^\d.])\d{1,2})[ \u00a0\u2009\u202f](?=\d{3}(?!\d))/g, '$1');
}
