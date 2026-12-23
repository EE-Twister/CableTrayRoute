// @ts-check
// Short-circuit ratings of a one-line component, read from every name they are saved under.
//
// The One-Line stores ratings in snake_case on the component and in its props; older projects and
// other pages used camelCase names. Two breaker fields hold the same quantity
// (`interrupt_rating_ka` and `interrupting_rating_ka`, both filled from the library), and a linked
// protective device can carry its own rating. Where these differ the lowest is used, so that a
// library default left in one field cannot hide the real rating entered in another.

/** Interrupting rating of a breaker, fuse, recloser or other protective device (kA). */
export const DEVICE_INTERRUPTING_FIELDS = Object.freeze(['interrupt_rating_ka', 'interrupting_rating_ka', 'interruptRatingKA', 'interruptRating']);
/** Interrupting rating of a switchboard, panel or busway (kA). */
export const ENCLOSURE_INTERRUPTING_FIELDS = Object.freeze(['interrupting_ka', 'main_interrupting_ka', 'interrupting_rating_ka', 'interrupt_rating_ka', 'interruptRatingKA']);
export const SCCR_FIELDS = Object.freeze(['sccr_ka', 'sccrKA']);
export const ONE_SECOND_WITHSTAND_FIELDS = Object.freeze(['withstand_1s_ka']);
export const WITHSTAND_FIELDS = Object.freeze(['short_time_withstand_ka', 'withstandRatingKA']);
export const WITHSTAND_CYCLES_FIELDS = Object.freeze(['short_time_withstand_cycles', 'withstandCycles']);

/** A rating covers a system a little above its nameplate voltage (rounding), not one class higher. */
const VOLTAGE_TOLERANCE = 0.02;

/** @param {unknown} value @returns {number | null} null when blank, zero or not a number */
export function positiveNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * Every value entered under the given names, on the component and in its props.
 * @param {any} component
 * @param {readonly string[]} fields
 * @returns {number[]} distinct values, lowest first
 */
export function enteredValues(component, fields) {
  const values = fields.flatMap(field => [component?.[field], component?.props?.[field]])
    .map(positiveNumber)
    .filter(value => value !== null);
  return [...new Set(/** @type {number[]} */ (values))].sort((a, b) => a - b);
}

/**
 * The interrupting rating entered on the One-Line, or null.
 * @param {any} component
 */
export function enteredInterruptingRatingKA(component) {
  return enteredValues(component, [...DEVICE_INTERRUPTING_FIELDS, ...ENCLOSURE_INTERRUPTING_FIELDS])[0] ?? null;
}

const DRAWN_RATING_FIELDS = Object.freeze(['interrupting_rating_ka', 'interrupt_rating_ka', 'main_interrupting_ka', 'sccr_ka']);

/**
 * The interrupting rating (or, without one, the SCCR) the One-Line compares with the fault current. A
 * component whose first rating field holds 0 has no rating. Where the interrupting fields differ the
 * lowest is used, as in Equipment Evaluation.
 *
 * @param {any} component
 * @returns {number | null}
 */
export function componentInterruptingRatingKA(component) {
  const first = DRAWN_RATING_FIELDS.flatMap(field => [component?.[field], component?.props?.[field]]).map(Number).find(Number.isFinite);
  if (first === undefined || !(first > 0)) return null;
  return Math.min(first, enteredValues(component, DRAWN_RATING_FIELDS.slice(0, 3))[0] ?? first);
}

const RATED_KV_FIELDS = Object.freeze(['rated_voltage_kv', 'ac_voltage_kv', 'kV', 'baseKV']);
const RATED_V_FIELDS = Object.freeze(['rated_voltage', 'voltage']);
/** A smaller number in a volts field is a voltage in kV, which the kV fields hold as well. */
const MIN_RATED_V = 50;
/** Above this ratio of system to rated voltage the device is on the wrong voltage, not on a prefault factor. */
const OVERVOLTAGE_RATIO = 1.1;

/**
 * Why an entered interrupting rating or SCCR does not count at the system voltage, or '' when it does. A
 * rating is given at a voltage, so a rating with no voltage, or a lower one, does not cover this circuit. A saved
 * study that holds no system voltage (an imported one can lack it) leaves that open, so nothing passes on it.
 * @param {any} component
 * @param {number | null | undefined} systemKV from the Short Circuit study
 * @returns {string}
 */
export function ratingVoltageGap(component, systemKV) {
  const system = positiveNumber(systemKV);
  if (system === null) return 'The saved fault study gives no system voltage here, and a short-circuit rating holds only up to its rated voltage. Run Short Circuit again.';
  // A symbol holds the voltage under several names, and the drawn system voltage can sit beside a lower rating.
  const rated = Math.min(...enteredValues(component, RATED_KV_FIELDS), ...enteredValues(component, RATED_V_FIELDS).filter(volts => volts >= MIN_RATED_V).map(volts => volts / 1000));
  if (!Number.isFinite(rated)) return 'The rated voltage is not entered, and a short-circuit rating holds only up to that voltage.';
  return system > rated * OVERVOLTAGE_RATIO
    ? `The device is rated ${rated} kV on a ${system} kV system, so its short-circuit rating does not apply.`
    : '';
}

/**
 * The rows of a rating table that apply at the system voltage: those of the lowest rated voltage that
 * covers it. Without a system voltage every AC row applies, and the caller takes the lowest.
 * @param {any} rows
 * @param {number | null} systemKV
 */
function rowsAtVoltage(rows, systemKV) {
  const ac = (Array.isArray(rows) ? rows : []).filter(row => positiveNumber(row?.currentKA) !== null && positiveNumber(row?.voltageVac) !== null);
  if (systemKV === null) return ac;
  const covering = ac.filter(row => Number(row.voltageVac) * (1 + VOLTAGE_TOLERANCE) >= systemKV * 1000);
  const lowest = Math.min(...covering.map(row => Number(row.voltageVac)));
  return covering.filter(row => Number(row.voltageVac) === lowest);
}

/**
 * Interrupting rating of a protective-device library record at the system voltage.
 * @param {any} device
 * @param {number | null} systemKV
 * @returns {{ ratingKA: number | null, notRatedForVoltage: boolean }}
 */
export function deviceInterruptingRating(device, systemKV) {
  const rows = rowsAtVoltage(device?.interruptingRatings, systemKV);
  if (rows.length) return { ratingKA: Math.min(...rows.map(row => Number(row.currentKA))), notRatedForVoltage: false };
  const single = positiveNumber(device?.interruptRating);
  if (single !== null) return { ratingKA: single, notRatedForVoltage: false };
  return { ratingKA: null, notRatedForVoltage: systemKV !== null && rowsAtVoltage(device?.interruptingRatings, null).length > 0 };
}

/**
 * Short-time withstand of a library record: the current (kA) and its duration in 60 Hz cycles.
 * @param {any} device
 * @param {number | null} systemKV
 * @returns {{ ratingKA: number, cycles: number | null } | null}
 */
export function deviceWithstand(device, systemKV) {
  const single = positiveNumber(device?.withstandRatingKA);
  if (single !== null) return { ratingKA: single, cycles: positiveNumber(device?.withstandCycles) };
  const rows = rowsAtVoltage(device?.shortTimeWithstand, systemKV).filter(row => positiveNumber(row?.durationSeconds) !== null);
  if (!rows.length) return null;
  const row = rows.reduce((lowest, item) => (Number(item.currentKA) < Number(lowest.currentKA) ? item : lowest));
  return { ratingKA: Number(row.currentKA), cycles: Number(row.durationSeconds) * 60 };
}

/**
 * The rating to check: the lowest of the entered values and the linked device's own rating.
 * @param {number[]} entered from enteredValues()
 * @param {{ ratingKA: number | null, notRatedForVoltage: boolean } | null} linked
 * @returns {{ ratingKA: number | null, note: string }}
 */
export function governingRating(entered, linked) {
  const linkedKA = linked?.ratingKA ?? null;
  const all = linkedKA === null ? entered : [...entered, linkedKA];
  const ratingKA = all.length ? Math.min(...all) : null;
  const parts = [];
  if (linked?.notRatedForVoltage) parts.push('The linked device has no interrupting rating at this voltage.');
  if (ratingKA !== null && all.some(value => value !== ratingKA)) {
    const sources = [`entered ${entered.join(' and ')} kA`, linkedKA === null ? '' : `linked device ${linkedKA} kA`].filter((text, index) => text && (index || entered.length));
    parts.push(`Ratings differ (${sources.join(', ')}); the lowest is used.`);
  }
  return { ratingKA, note: parts.join(' ') };
}
