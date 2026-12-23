/** The voltage range the year and chance studies check against, and how an hour is named. Apart, so an answer can be shown without the solver. */

/** ANSI C84.1 Range A upper voltage limit (pu). */
export const VOLTAGE_HIGH_PU = 1.05;

/** ANSI C84.1 Range A lower voltage limit (pu). */
export const VOLTAGE_LOW_PU = 0.95;

/** Marginal upper band start (pu) — warn before hitting hard limit. */
export const VOLTAGE_WARN_HIGH_PU = 1.03;

/** Marginal lower band end (pu) — warn before hitting hard limit. */
export const VOLTAGE_WARN_LOW_PU = 0.97;

/** An hour with at most two decimals, for quarter hours and minutes. @param {number} hour */
const tidyHour = hour => Number(hour.toFixed(2));

/** "hour 14", "hour 14.25", or "day 3, hour 14" in a profile longer than two days. @param {number} hour @param {number} [last] the last hour */
export const hourText = (hour, last = hour) => (last > 48 ? `day ${Math.floor(hour / 24) + 1}, hour ${tidyHour(hour % 24)}` : `hour ${tidyHour(hour)}`);
