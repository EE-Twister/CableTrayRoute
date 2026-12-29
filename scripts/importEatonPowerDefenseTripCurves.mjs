// @ts-check
/**
 * Puts Eaton's Power Defense charts of data/eatonPowerDefenseTripCurves.json into data/protectiveDevices.json: one
 * breaker for each frame and trip unit, and the same curve on the breakers of the library whose order number belongs to
 * one. Run it again after a change to the readings: node scripts/importEatonPowerDefenseTripCurves.mjs
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { aboveChartFloor, ampere, dial, EXTRACTION, tripChartRecord, withChartRecords, withTripChart } from './tripChartRecords.mjs';

const readingsUrl = new URL('../data/eatonPowerDefenseTripCurves.json', import.meta.url);
const libraryUrl = new URL('../data/protectiveDevices.json', import.meta.url);

/** UL 489 interrupting ratings in kA at 240, 480 and 600 V of the lowest class of each frame, from the same books. @type {Record<string, any[]>} */
const LOWEST = { 2: ['F', 35, 25, 14], 3: ['F', 35, 25, 14], 5: ['K', 85, 50, 25], 6: ['M', 125, 65, 35] };
/** The highest 480 V rating of every one of these frames. */
const HIGHEST_KA = 100;
/** The letter of the trip unit in an order number. @type {Record<string, 'pxr20' | 'pxr25'>} */
const ORDER_LETTERS = { E: 'pxr20', D: 'pxr25', P: 'pxr25' };
const LABELS = { pxr20: 'PXR 20', pxr25: 'PXR 20D/25' };

const OVERLOAD_DELAYS = [0.5, 1, 2, 4, 7, 10, 12, 15, 20, 24];
const SHORT_TIME_PICKUPS = [1.5, 2, 3, 4, 5, 6, 8, 10, 12];
const FLAT_DELAYS = [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5];
const INVERSE_DELAYS = [0.067, 0.15, 0.3];
const CURVES = [{ value: 'Flat', label: 'Flat' }, { value: 'I2t', label: 'I²t' }];

/** Eaton's tolerances of the short delay. The frame 3 book prints +0% for the PXR 20D and 25 where the others have +20%. @param {any} frame @param {string} unit */
const delayBands = ({ frame }, unit) => [
  { from: 0.05, flat: [0.5, frame === 3 ? 1 : 1.2], inverse: [0.5, 1], inverseEnd: [0.5, 1] },
  { from: 0.1, flat: [0.6, 1], inverse: [0.6, 1], inverseEnd: [0.6, 1] },
  { from: 0.16, flat: [0.7, 1], inverse: [0.7, 1], inverseEnd: [0.7, 1] },
  { from: 0.2, flat: [0.8, 1], inverse: [0.7, 1], inverseEnd: [0.8, 1] }
];

const amps = (/** @type {number} */ value) => Number(value.toFixed(1));

/** The dials of a trip unit: steps on the PXR 20, ranges on the others. @param {any} frame @param {'pxr20' | 'pxr25'} unit */
function dials({ ratingA, pxr20, pxr25 }, unit) {
  if (unit === 'pxr20') {
    return {
      pickup: pxr20.overloadPickupA, longTimeDelay: pxr20.overloadDelayS ?? OVERLOAD_DELAYS, shortTimePickup: pxr20.shortTimePickupIr ?? SHORT_TIME_PICKUPS,
      shortTimeDelay: [...new Set([...FLAT_DELAYS, ...INVERSE_DELAYS])].sort((a, b) => a - b), shortTimeCurve: CURVES,
      instantaneous: pxr20.instantaneousIn.map((/** @type {number} */ multiple) => ({ value: amps(multiple * ratingA), label: `${ampere(amps(multiple * ratingA))} (${multiple} × In)` }))
    };
  }
  return {
    pickup: dial(pxr25.overloadPickupA, 'A', pxr25.overloadPickupStepA ?? 1), longTimeDelay: dial([0.5, pxr25.overloadDelayMaxS ?? 24], 's', 0.1),
    shortTimePickup: dial([1.5, pxr25.shortTimePickupMaxIr ?? 12], '× Ir', 0.1), shortTimeDelay: dial([0.05, 0.5], 's', 0.01), shortTimeCurve: CURVES,
    instantaneous: dial([2 * ratingA, amps(pxr25.instantaneousMaxIn * ratingA)], 'A', amps(ratingA / 10))
  };
}

/** @param {any} readings @param {any} frame @param {'pxr20' | 'pxr25'} unit @returns {import('./tripChartRecords.mjs').TripChart} */
function tripChart(readings, frame, unit) {
  const { ratingA, overrideA, [unit]: chart } = frame;
  const book = readings.books[frame.frame];
  const settingOptions = dials(frame, unit);
  const highest = unit === 'pxr20' ? chart.instantaneousIn.at(-1) : chart.instantaneousMaxIn;
  const id = `eaton_${book.number.toLowerCase()}`;
  const [flat, inverse, instantaneous] = chart.figures;
  return {
    settings: { pickup: ratingA, longTimeDelay: 10, shortTimePickup: 5, shortTimeDelay: 0.15, shortTimeCurve: 'Flat', instantaneous: amps(Math.min(10, highest) * ratingA) },
    settingOptions,
    tripModel: {
      endA: HIGHEST_KA * 1000,
      longTime: { delayMultiple: 6, pickupBand: [1.05, 1.15], currentBand: [1, 1], timeBand: [0.7, 1], notBelowShortTime: true },
      shortTime: {
        delayMultiple: 8, pickupBand: [0.95, 1.05], pickupInIr: true, delayBands: delayBands(frame, unit),
        delaysByCurve: unit === 'pxr20' ? { Flat: FLAT_DELAYS, I2t: INVERSE_DELAYS } : { Flat: { min: 0.05, max: 0.5 }, I2t: { min: 0.067, max: 0.3 } }
      },
      instantaneous: {
        pickupBand: [0.9, 1.1], minimum: [[2 * ratingA, 0.02]], maximum: [[2 * ratingA, 0.05]],
        override: { minimum: aboveChartFloor(chart.fastestOverride), maximum: aboveChartFloor(chart.longestOverride) }
      }
    },
    note: `The overload delay is the time at 6 × Ir. With I²t, the short-time delay is the time at 8 × Ir and is held to ${unit === 'pxr20' ? '0.067, 0.15 or 0.3 s' : '0.067 to 0.3 s'}; ${unit === 'pxr20' ? '0.067 s is for I²t only' : 'the flat one goes from 0.05 to 0.5 s'}. The breaker also trips at once from ${ampere(overrideA)} A ±15%, whatever is set. Ground fault trips and maintenance mode are not in this curve.`,
    evidence: {
      document: `Eaton ${book.number}, Power Defense frame ${frame.frame}`, revision: book.effective, date: book.date, curveNumber: `Figures ${flat}, ${inverse} and ${instantaneous}`, page: chart.pages.join(', '),
      representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readings.readOn, sourceId: id, reviewer: null
    },
    basis: `Overload pickup 110% of Ir +/-5%; overload delay at 6 x Ir, +0/-30% and never below the short delay; short-time pickup +/-5%; short delay +0/-20% to +0/-50%, wider for short ones; instantaneous pickup +/-10%; override ${ampere(overrideA)} A +/-15%. The stored points are for the settings of this record. Above the end of the chart the last time is held to ${HIGHEST_KA} kA, the highest 480 V rating of the frame.`,
    source: {
      id, sourceType: 'manufacturer', purposes: ['technical_data', 'curve_data'], publisher: 'Eaton',
      title: `Time current curves Power Defense MCCB, frame ${frame.frame}`, url: book.url, documentNumber: book.number, revision: book.effective, date: book.date, accessedOn: readings.readOn
    }
  };
}

/** @param {any} readings @param {any} frame @param {'pxr20' | 'pxr25'} unit */
function chartRecord(readings, frame, unit) {
  const [letter, ...lowest] = LOWEST[frame.frame];
  const highOverride = frame.code.startsWith('H');
  return tripChartRecord({
    id: `eaton_pdg${frame.frame}_${highOverride ? frame.code.toLowerCase() : frame.ratingA}_${unit}`,
    vendor: 'Eaton', series: `PDG${frame.frame}`,
    name: `Eaton Power Defense PDG${frame.frame} ${ampere(frame.ratingA)}A ${highOverride ? 'high override ' : ''}${LABELS[unit]}`,
    tripUnitModel: LABELS[unit], region: ['US', 'global'], standards: ['UL 489', 'CSA C22.2 No. 5', 'IEC 60947-2'], poles: frame.poles ?? [3, 4],
    ratingA: frame.ratingA, frameA: frame.ratingA, lowest,
    ratingBasis: `Class ${letter}, the lowest of the frame. Higher classes go to ${HIGHEST_KA} kA at 480 V.`,
    missing: 'exact order number with its interrupting class'
  }, tripChart(readings, frame, unit));
}

/** The chart that the order number of a record belongs to, such as PDG33M0400E2MJ. @param {any} readings @param {any} record */
export function chartOfOrderNumber(readings, record) {
  const [, frameNumber, poles, code, letter] = /^PD[GF](\d)(\d)[A-Z](H?\d{3,4})([EDP])\d/.exec(/^Eaton/.test(record.vendor) ? record.catalogNumber || '' : '') || [];
  const unit = ORDER_LETTERS[letter];
  const frame = readings.frames.find((/** @type {any} */ item) => String(item.frame) === frameNumber && item.code === code);
  return unit && frame?.[unit] && (frame.poles ?? [3, 4]).includes(Number(poles)) ? { frame, unit } : null;
}

/** @param {any[]} devices @param {any} readings @returns {any[]} */
export function withEatonPowerDefenseCurves(devices, readings) {
  const units = /** @type {const} */ (['pxr20', 'pxr25']);
  const added = readings.frames.flatMap((/** @type {any} */ frame) => units.filter(unit => frame[unit]).map(unit => chartRecord(readings, frame, unit)));
  return withChartRecords(devices, added, device => {
    const match = chartOfOrderNumber(readings, device);
    return match ? withTripChart(device, tripChart(readings, match.frame, match.unit), `Eaton Power Defense frame ${match.frame.frame} ${LABELS[match.unit]} characteristic`) : device;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const readings = JSON.parse(fs.readFileSync(readingsUrl, 'utf8'));
  const devices = JSON.parse(fs.readFileSync(libraryUrl, 'utf8'));
  const result = withEatonPowerDefenseCurves(devices, readings);
  fs.writeFileSync(libraryUrl, `${JSON.stringify(result, null, 2)}\n`);
  const linked = result.filter(device => chartOfOrderNumber(readings, device));
  console.log(`${result.length - devices.length} breakers added, ${linked.length} order numbers given a curve: ${linked.map(device => device.catalogNumber).join(', ')}`);
}
