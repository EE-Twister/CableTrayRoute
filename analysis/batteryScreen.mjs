// @ts-check
/** What the energy screen of Battery Sizing covers. Kept small, because pages that only read a saved bank ask it too. */

/**
 * The shortest discharge the energy screen covers. It takes the same kWh out of a battery at any rate, and a battery
 * gives far less when it is emptied fast. C&D's UPS12-350MR, 12 V and 93.2 Ah at 20 h, gives 619, 440, 350, 216 and
 * 123 W per cell for 5, 10, 15, 30 and 60 minutes to 1.67 V: 28, 39, 47, 58 and 66% of its 20 h energy.
 * https://mitsubishicritical.com/wp-content/uploads/2025/02/cd-12_1029_0915-brochure.pdf
 * 100 kW with 1.25 for aging and 1.10 margin then needs 41, 58, 73, 119 and 208 kWh. The screen gives 17, 34, 51, 101
 * and 202 kWh.
 */
export const SHORTEST_SCREEN_HOURS = 1;

/**
 * Whether the energy screen may size this bank. A saved result from before the limit is judged on its runtime.
 * @param {any} result a result or its inputs
 */
export function energyScreenCovers(result) {
  if (result?.sizingMethod === 'manufacturer-duty-cycle') return true;
  return Number(result?.dischargeHours ?? result?.runtimeHours) >= SHORTEST_SCREEN_HOURS;
}

/**
 * A saved result without the bank that the screen may not size, as a new run would leave it. One without a runtime
 * comes from elsewhere and stays as it is.
 * @param {any} result @returns {any}
 */
export function withCheckedBank(result) {
  if (!(Number(result?.runtimeHours) > 0) || energyScreenCovers(result)) return result;
  return { ...result, selectedBankKwh: null, kwhFinal: null, rackLayoutSummary: null };
}
