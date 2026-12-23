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
/** @typedef {{ motor: string, startKw: number, startKva: number, restKw: number, peakKw: number }} StartingPeak `motor` is '' where the study names none */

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
 * @returns {StartingPeak | null} the start that gives the highest sum
 */
export function startingPeak(motorStart, served, serves) {
  const demand = served.reduce((sum, load) => sum + load.kw * load.demandFactor, 0);
  const peaks = startedMotors(motorStart).filter(serves).map(motor => {
    const names = [motor.id, motor.label].map(value => words(value).toLowerCase()).filter(Boolean);
    const isIt = (/** @type {unknown} */ value) => Boolean(words(value)) && names.includes(words(value).toLowerCase());
    const row = served.find(load => isIt(load.id) || isIt(load.tag)) || served.find(load => isIt(load.equipmentId) || isIt(load.label));
    const restKw = Math.max(0, demand - (row ? row.kw * row.demandFactor : 0));
    const startKw = above0(motor.startingKw);
    return { motor: words(motor.label || motor.id), startKw, startKva: above0(motor.startingKva), restKw: Number(restKw.toFixed(3)), peakKw: Number((startKw + restKw).toFixed(3)) };
  });
  return peaks.reduce((highest, peak) => (!highest || peak.peakKw > highest.peakKw ? peak : highest), /** @type {StartingPeak | null} */ (null));
}

/** @param {number} value */
const kw = value => `${Number(value.toFixed(2))} kW`;

/** The sum, for the page. @param {StartingPeak | null | undefined} peak */
export const startingPeakWords = peak => (peak
  ? `${kw(peak.startKw)} while ${peak.motor || 'the largest motor'} starts + ${kw(peak.restKw)} for everything else that runs = ${kw(peak.peakKw)}.`
  : '');
