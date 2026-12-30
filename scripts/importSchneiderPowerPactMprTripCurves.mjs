// @ts-check
/**
 * Puts Schneider Electric's PowerPacT M, P and R charts of data/schneiderPowerPactMprTripCurves.json into
 * data/protectiveDevices.json: one breaker for each rating, trip unit and pair of interrupting classes, and the same
 * curve on the breakers of the library whose order number belongs to one. Run it again after a change to the readings:
 * node scripts/importSchneiderPowerPactMprTripCurves.mjs
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ampere, dial, EXTRACTION, tripChartRecord, withChartRecords, withTripChart } from './tripChartRecords.mjs';

const readingsUrl = new URL('../data/schneiderPowerPactMprTripCurves.json', import.meta.url);
const libraryUrl = new URL('../data/protectiveDevices.json', import.meta.url);

/** @typedef {'et1' | 'et1Adjustable' | 'et1i' | 'ml3' | 'ml56'} Unit */
/** @type {Record<Unit, string>} */
const LABELS = { et1: 'ET1.0', et1Adjustable: 'ET1.0 adjustable', et1i: 'ET1.0I', ml3: 'MicroLogic 3.0', ml56: 'MicroLogic 5.0/6.0' };
/** The trip unit that the U and two digits in an order number stand for. @type {Record<string, Unit>} */
const ORDER_UNITS = { 31: 'ml3', 41: 'ml3', 33: 'ml56', 43: 'ml56', 44: 'ml56', 63: 'ml56', 64: 'ml56', 73: 'ml56', 74: 'ml56' };

const OVERLOAD_PICKUPS = [0.4, 0.45, 0.5, 0.6, 0.63, 0.7, 0.8, 0.9, 1];
const ADJUSTABLE_RATINGS_A = [300, 350, 400, 450, 500, 600, 700, 800];
const OVERLOAD_DELAYS = [0.5, 1, 2, 4, 8, 12, 16, 20, 24];
const SHORT_TIME_PICKUPS = [1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
const FLAT_DELAYS = [0, 0.1, 0.2, 0.3, 0.4];
const INVERSE_DELAYS = [0.1, 0.2, 0.3, 0.4];
/** @type {Record<Unit, number[]>} */
const INSTANTANEOUS = { et1: [2, 3, 4, 5, 6, 8, 10], et1Adjustable: [2, 10], et1i: [1.5, 2, 3, 4, 5, 6, 8, 10, 12], ml3: [1.5, 2, 3, 4, 5, 6, 8, 10, 12], ml56: [2, 3, 4, 6, 8, 10, 12, 15] };
/** Schneider gives the override in kA peak, and divides it by this for the RMS current. */
const PEAK_TO_RMS = 2.1;
/** The ET1.0 chart draws trips down to 0.01 s from this multiple of the rating, and to 0.02 s below it. */
const M_FASTEST_FROM_IN = 8.96;

const isEt = (/** @type {Unit} */ unit) => unit.startsWith('et1');
const chartKey = (/** @type {Unit} */ unit) => (unit === 'et1Adjustable' ? 'et1' : unit);
const steps = (/** @type {number[]} */ multiples, /** @type {number} */ ratingA) => multiples.map(multiple => {
  const value = Number((multiple * ratingA).toFixed(1));
  return { value, label: `${ampere(value)} (${multiple} × In)` };
});

/** @param {number} ratingA @param {Unit} unit */
function dials(ratingA, unit) {
  if (unit === 'et1Adjustable') return { pickup: ADJUSTABLE_RATINGS_A, instantaneous: dial([2 * ADJUSTABLE_RATINGS_A[0], 10 * ratingA], 'A') };
  const instantaneous = steps(INSTANTANEOUS[unit], ratingA);
  if (isEt(unit)) return { instantaneous };
  return {
    pickup: steps(OVERLOAD_PICKUPS, ratingA), longTimeDelay: OVERLOAD_DELAYS,
    ...(unit === 'ml56' && { shortTimePickup: SHORT_TIME_PICKUPS, shortTimeDelay: FLAT_DELAYS, shortTimeCurve: [{ value: 'Flat', label: 'Flat (I²t off)' }, { value: 'I2t', label: 'I²t on' }] }),
    instantaneous
  };
}

/** The fixed trip of the breaker itself, for the lowest and the highest of the classes. @param {any} readings @param {string} letter @param {number} ratingA @param {string[]} classes */
function override({ overridePeakKA }, letter, ratingA, classes) {
  const values = overridePeakKA[`${letter}${ratingA}`] ?? overridePeakKA[letter];
  const amps = (/** @type {number} */ sign) => classes.map(name => Math.round(values[name][0] * (1 + sign * values[name][1]) * 1000 / PEAK_TO_RMS));
  return { minimum: [[Math.min(...amps(-1)), 0.01]], maximum: [[Math.max(...amps(1)), 0.025]] };
}

/** @param {any} readings @param {Unit} unit */
function longTimeModel({ overload, fixedOverload }, unit) {
  const { pickupBand, minimum, maximum } = isEt(unit) ? fixedOverload[chartKey(unit)] : { pickupBand: [1.04, 1.2], ...overload };
  return { edges: { minimum, maximum }, pickupBand, currentBand: [1, 1], timeBand: [1, 1], minimumTimeS: [0.01, unit === 'ml56' ? 0.08 : 0.0588] };
}

/** @type {Record<Unit, string>} */
const NOTES = {
  et1: 'The overload trip is fixed.',
  et1Adjustable: 'The magnetic trip is 2 to 10 times the overload pickup. Set it in A.',
  et1i: 'The overload trip is fixed.',
  ml3: 'The overload delay is the time at 6 × Ir. The dials are those of the standard rating plug A.',
  ml56: 'The overload delay is the time at 6 × Ir. I²t on has short-time delays of 0.1 to 0.4 s. The dials are those of the standard rating plug A. Instantaneous OFF and the other overload curves of the P and H units are not in this curve. The ground-fault trip of the MicroLogic 6.0 has its own, under Ground Fault.'
};

/**
 * @param {any} readings @param {any} frame @param {number} ratingA @param {Unit} unit @param {string[]} classes
 * @returns {import('./tripChartRecords.mjs').TripChart}
 */
function tripChart(readings, frame, ratingA, unit, classes) {
  const { catalog, readOn, shortTime: { pickupBand, flat, onset, inverse } } = readings;
  const highestKA = Math.max(...classes.map(name => frame.interruptingKA[name][1]));
  const instantaneous = INSTANTANEOUS[unit];
  const trip = override(readings, frame.frame, ratingA, classes);
  const id = 'schneider_0612ct0101';
  const key = chartKey(unit);
  return {
    settings: {
      pickup: ratingA,
      ...(!isEt(unit) && { longTimeDelay: 8 }),
      ...(unit === 'ml56' && { shortTimePickup: 5, shortTimeDelay: 0.1, shortTimeCurve: 'Flat' }),
      instantaneous: 10 * ratingA
    },
    settingOptions: dials(ratingA, unit),
    tripModel: {
      endA: highestKA * 1000,
      longTime: longTimeModel(readings, unit),
      ...(unit === 'ml56' && { shortTime: { pickupBand, pickupInIr: true, drawn: { flat, onset, inverse }, delaysByCurve: { Flat: FLAT_DELAYS, I2t: INVERSE_DELAYS } } }),
      instantaneous: {
        pickupBand: readings.instantaneous.pickupBand[key],
        ...(unit === 'et1Adjustable' && { pickupMultiples: [2, 10] }),
        minimum: [[instantaneous[0] * ratingA * 0.5, 0.02]],
        maximumInPickup: readings.instantaneous.longest[frame.frame === 'M' ? 'M' : 'PR'],
        override: key === 'et1' ? { ...trip, minimum: [[Math.min(trip.minimum[0][0], M_FASTEST_FROM_IN * ratingA), 0.01]] } : trip
      }
    },
    note: `${NOTES[unit]} The breaker also trips at once from ${ampere(trip.minimum[0][0])} to ${ampere(trip.maximum[0][0])} A, whatever is set.`,
    evidence: {
      document: `Schneider Electric ${catalog.number}, PowerPacT M, P and R catalog`, revision: catalog.revision, date: catalog.date, curveNumber: `${LABELS[unit]}, ${ratingA} A ${frame.frame}-frame`,
      page: readings.pages[key].join(', '), representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readOn, sourceId: id, reviewer: null
    },
    basis: `Each edge is the outermost of the charts ${isEt(unit) ? 'of the trip unit' : 'at all the settings of a dial'}. The fixed trip is ${classes.map(name => `${(readings.overridePeakKA[`${frame.frame}${ratingA}`] ?? readings.overridePeakKA[frame.frame])[name][0]} kA peak for class ${name}`).join(' and ')}, divided by ${PEAK_TO_RMS} for the RMS current at the X/R of the test, 4.9. It clears in 25 ms or less.${ratingA === 3000 ? ' The catalog lists it up to 2,500 A, and the 3,000 A breaker is taken to have the same.' : ''} The stored points are for the settings of this record. Above the end of the chart the last time is held to ${highestKA} kA, the highest 480 V rating of ${classes.length > 1 ? 'the classes' : 'the class'}.`,
    source: {
      id, sourceType: 'manufacturer', purposes: ['technical_data', 'curve_data'], publisher: 'Schneider Electric',
      title: 'PowerPacT M-, P- and R-Frame and ComPacT NS630b-NS3200 Circuit Breakers catalog', url: catalog.url, documentNumber: catalog.number, revision: catalog.revision, date: catalog.date, accessedOn: readOn
    }
  };
}

/** @param {any} readings @param {any} frame @param {number} ratingA @param {Unit} unit @param {string} pair */
function chartRecord(readings, frame, ratingA, unit, pair) {
  const classes = [...pair];
  const isM = frame.frame === 'M';
  return tripChartRecord({
    id: `schneider_powerpact_${frame.frame.toLowerCase()}_${ratingA}_${unit === 'et1Adjustable' ? 'et1_adjustable' : unit}${isM ? '' : `_${pair.toLowerCase()}`}`,
    vendor: 'Schneider Electric', series: `PowerPacT ${frame.frame}-frame`,
    name: `Schneider PowerPacT ${frame.frame} ${ampere(ratingA)}A ${LABELS[unit]}${isM ? '' : ` (class ${classes.join(' or ')})`}`,
    tripUnitModel: LABELS[unit], region: ['US'], standards: ['UL 489', 'IEC 60947-2'], poles: isEt(unit) ? [2, 3] : [3, 4],
    ratingA, frameA: { M: 800, P: 1200, R: 3000 }[/** @type {'M' | 'P' | 'R'} */ (frame.frame)], lowest: frame.interruptingKA[classes[0]],
    ratingBasis: `Class ${classes[0]}. Class ${classes[1]} goes to ${frame.interruptingKA[classes[1]][1]} kA at 480 V.`,
    missing: 'exact order number with its interrupting class'
  }, tripChart(readings, frame, ratingA, unit, classes));
}

/** The chart that the order number of a record belongs to, such as PJL36080U44A. @param {any} readings @param {any} record */
export function chartOfOrderNumber(readings, record) {
  const catalogNumber = /^Schneider|^Square D/.test(record.vendor) ? record.catalogNumber || '' : '';
  const [, letter, name, digits, code] = /^([PR])([GJKL])[A-Z][234][46](\d{3})C?(?:U(\d\d)A[A-Z0-9]*)?$/.exec(catalogNumber) || [];
  const [, mName, mDigits] = /^M([GJ])[A-Z][23]6([46]00)$/.exec(catalogNumber) || [];
  const [frameLetter, className, ratingA, unit] = letter ? [letter, name, Number(digits) * 10, code ? ORDER_UNITS[code] : 'et1i'] : ['M', mName, Number(mDigits), 'et1'];
  const frame = readings.frames.find((/** @type {any} */ item) => item.frame === frameLetter);
  return className && frame.ratingsA[unit]?.includes(ratingA) ? { frame, ratingA, unit: /** @type {Unit} */ (unit), className } : null;
}

/** @param {any[]} devices @param {any} readings @returns {any[]} */
export function withSchneiderPowerPactMprCurves(devices, readings) {
  const added = readings.frames.flatMap((/** @type {any} */ frame) => Object.entries(frame.ratingsA).flatMap(([unit, ratings]) =>
    /** @type {number[]} */ (ratings).flatMap(ratingA => frame.classes.map((/** @type {string} */ pair) => chartRecord(readings, frame, ratingA, /** @type {Unit} */ (unit), pair)))));
  return withChartRecords(devices, added, device => {
    const match = chartOfOrderNumber(readings, device);
    return match ? withTripChart(device, tripChart(readings, match.frame, match.ratingA, match.unit, [match.className]), `Schneider PowerPacT ${match.frame.frame} ${LABELS[match.unit]} characteristic`) : device;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const readings = JSON.parse(fs.readFileSync(readingsUrl, 'utf8'));
  const devices = JSON.parse(fs.readFileSync(libraryUrl, 'utf8'));
  const result = withSchneiderPowerPactMprCurves(devices, readings);
  fs.writeFileSync(libraryUrl, `${JSON.stringify(result, null, 2)}\n`);
  const linked = result.filter(device => chartOfOrderNumber(readings, device));
  console.log(`${result.length - devices.length} breakers added, ${linked.length} order numbers given a curve: ${linked.map(device => device.catalogNumber).join(', ')}`);
}
