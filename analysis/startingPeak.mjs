// @ts-check
/**
 * The peak a UPS has to carry while its largest motor starts: the start of that one motor plus everything else that
 * runs at the time.
 *
 * The start is the saved starting kVA times the running power factor (summarizeMotorStartDemand), which is above the
 * real power of the first moment. Only the running load of a motor that is found in the Load List is left out of the
 * rest; where it isn't found, the whole demand counts, so the sum stays on the high side.
 */

/** @typedef {{ id: string, equipmentId: string, tag: string, label: string, kw: number, demandFactor: number }} LoadRow */
/** @typedef {{ motor: string, startKw: number, startKva: number, restKw: number, peakKw: number, leftOut?: { motor: string, hp: number } }} StartingPeak `motor` is '' where the study names none; `leftOut` is a larger motor that the study doesn't start */

/** @param {unknown} value */
const words = value => String(value ?? '').trim();
/** @param {unknown} value */
const above0 = value => (Number(value) > 0 ? Number(value) : 0);

/** @param {any} motorStart the saved study @returns {any[]} */
function startedMotors(motorStart) {
  const each = Array.isArray(motorStart?.motorDemandSummaries) ? motorStart.motorDemandSummaries.filter((/** @type {any} */ motor) => above0(motor?.startingKw)) : [];
  if (each.length) return each;
  const startingKw = ['peakLoadKw', 'startingKw', 'maximumKw', 'peakKw'].map(key => above0(motorStart?.[key])).find(Boolean) || 0;
  return startingKw ? [{ startingKva: motorStart.startingKva, ...motorStart.controllingMotor, startingKw }] : [];
}

/**
 * @param {any} motorStart the saved Motor Starting study
 * @param {LoadRow[]} served the loads on this UPS
 * @param {(motor: any) => boolean} serves whether a motor of the study is on it
 * @param {{ id: string, label: string, tag?: string, hp: number } | null} [largest] the largest motor on this UPS, studied or not
 * @returns {StartingPeak | null} the start that gives the highest sum
 */
export function startingPeak(motorStart, served, serves, largest = null) {
  const demand = served.reduce((sum, load) => sum + load.kw * load.demandFactor, 0);
  const peaks = startedMotors(motorStart).filter(serves).map(motor => {
    const names = [motor.id, motor.label].map(value => words(value).toLowerCase()).filter(Boolean);
    const isIt = (/** @type {unknown} */ value) => Boolean(words(value)) && names.includes(words(value).toLowerCase());
    const row = served.find(load => isIt(load.id) || isIt(load.tag)) || served.find(load => isIt(load.equipmentId) || isIt(load.label));
    const restKw = Math.max(0, demand - (row ? row.kw * row.demandFactor : 0));
    const startKw = above0(motor.startingKw);
    return { motor: words(motor.label || motor.id), startKw, startKva: above0(motor.startingKva), restKw: Number(restKw.toFixed(3)), peakKw: Number((startKw + restKw).toFixed(3)) };
  });
  const highest = peaks.reduce((top, peak) => (!top || peak.peakKw > top.peakKw ? peak : top), /** @type {StartingPeak | null} */ (null));
  return highest && largest && isLeftOut(motorStart, largest) ? { ...highest, leftOut: { motor: words(largest.tag || largest.label), hp: largest.hp } } : highest;
}

/**
 * Whether the study leaves out a motor larger than any it started, for want of its inertia for example.
 * @param {any} motorStart @param {{ id: string, label: string, tag?: string, hp: number } | null | undefined} largest
 */
export function isLeftOut(motorStart, largest) {
  const studied = startedMotors(motorStart);
  if (!largest || !studied.length) return false;
  const names = [largest.id, largest.tag, largest.label].map(value => words(value).toLowerCase()).filter(Boolean);
  const known = studied.some(motor => [motor.id, motor.label].some(value => names.includes(words(value).toLowerCase())));
  const top = Math.max(...studied.map(motor => above0(motor.hp)));
  return !known && top > 0 && above0(largest.hp) > top;
}

/** @param {number} value */
const kw = value => `${Number(value.toFixed(2))} kW`;

/** The sum, for the page. @param {StartingPeak | null | undefined} peak */
export const startingPeakWords = peak => (peak
  ? `${kw(peak.startKw)} while ${peak.motor || 'the largest motor'} starts + ${kw(peak.restKw)} for everything else that runs = ${kw(peak.peakKw)}.`
  : '');
