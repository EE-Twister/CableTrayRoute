// @ts-check
/**
 * Puts Schneider Electric's PowerPacT H, J and L charts of data/schneiderPowerPactTripCurves.json into
 * data/protectiveDevices.json: one breaker for each rating and kind of MicroLogic trip unit, and the same curve on the
 * breakers of the library whose order number belongs to one. Run it again after a change to the readings:
 * node scripts/importSchneiderPowerPactTripCurves.mjs
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ampere, dial, EXTRACTION, tripChartRecord, withChartRecords, withTripChart } from './tripChartRecords.mjs';

const readingsUrl = new URL('../data/schneiderPowerPactTripCurves.json', import.meta.url);
const libraryUrl = new URL('../data/protectiveDevices.json', import.meta.url);

/** @typedef {'ml3' | 'ml3s' | 'ml56'} Unit */
/** UL 489 interrupting ratings in kA at 240, 480 and 600 V of class D, the lowest, from page 11 of the catalog. */
const LOWEST = [25, 18, 14];
/** The 480 V rating of class R, the highest. */
const HIGHEST_KA = 200;
/** The trip unit that the number in an order number stands for. @type {Record<string, Unit>} */
const ORDER_UNITS = { 31: 'ml3', 33: 'ml3s', 43: 'ml56', 53: 'ml56', 44: 'ml56', 54: 'ml56' };

const OVERLOAD_DELAYS = [0.5, 1, 2, 4, 8, 16];
const FIXED_OVERLOAD_DELAY = 16;
const SHORT_TIME_PICKUPS = [1.5, 2, 3, 4, 5, 6, 7, 8, 10];
const FLAT_DELAYS = [0, 0.1, 0.2, 0.3, 0.4];
const INVERSE_DELAYS = [0.1, 0.2, 0.3, 0.4];

/** The last digit of a trip unit is that of the frame: 2 for H and J, 3 for L. @param {string} frame @param {Unit} unit */
function label(frame, unit) {
  const size = frame === 'L' ? 3 : 2;
  return unit === 'ml56' ? `MicroLogic 5.${size}/6.${size}` : `MicroLogic 3.${size}${unit === 'ml3s' ? 'S' : ''}`;
}

/** The dials: steps on the MicroLogic 3. The keypad of the 5 and 6 also sets Ir in steps of 1 A. @param {any} frame @param {Unit} unit */
function dials({ ratingA, overloadPickupA, instantaneousIn }, unit) {
  const instantaneous = instantaneousIn.map((/** @type {number} */ multiple) => ({ value: multiple * ratingA, label: `${ampere(multiple * ratingA)} (${multiple} × In)` }));
  if (unit === 'ml3') return { pickup: overloadPickupA, longTimeDelay: OVERLOAD_DELAYS, instantaneous };
  if (unit === 'ml3s') return { pickup: overloadPickupA, shortTimePickup: SHORT_TIME_PICKUPS, instantaneous };
  return {
    pickup: dial([overloadPickupA[0], ratingA], 'A', 1), longTimeDelay: OVERLOAD_DELAYS, shortTimePickup: dial([1.5, 10], '× Ir', 0.5), shortTimeDelay: FLAT_DELAYS,
    shortTimeCurve: [{ value: 'Flat', label: 'Flat (I²t off)' }, { value: 'I2t', label: 'I²t on' }], instantaneous
  };
}

/** @param {any} readings @param {Unit} unit */
function shortTimeModel({ shortTime: { flat, onset, inverse } }, unit) {
  const common = { pickupBand: [0.9, 1.12], pickupInIr: true };
  if (unit === 'ml3s') return { ...common, drawn: { flat: { 0: flat[0] }, onset } };
  return { ...common, drawn: { flat, onset, inverse }, delaysByCurve: { Flat: FLAT_DELAYS, I2t: INVERSE_DELAYS } };
}

/** @type {Record<Unit, string>} */
const NOTES = {
  ml3: 'The overload delay is the time at 6 × Ir.',
  ml3s: 'The overload delay is fixed at 16 s at 6 × Ir, and the short-time trip has no added delay.',
  ml56: 'The overload delay is the time at 6 × Ir. I²t on has short-time delays of 0.1 to 0.4 s. The ground-fault trip of the MicroLogic 6 has its own, under Ground Fault.'
};

/** @param {any} readings @param {any} frame @param {Unit} unit @returns {import('./tripChartRecords.mjs').TripChart} */
function tripChart(readings, frame, unit) {
  const { catalog, readOn } = readings;
  const { ratingA } = frame;
  const { fastest, longest } = readings.instantaneous[frame.frame === 'H' ? 'H' : 'JL'];
  const id = 'schneider_0611ct1001';
  return {
    settings: {
      pickup: ratingA, longTimeDelay: unit === 'ml3s' ? FIXED_OVERLOAD_DELAY : 8,
      ...(unit !== 'ml3' && { shortTimePickup: 5, shortTimeDelay: unit === 'ml3s' ? 0 : 0.1, shortTimeCurve: 'Flat' }),
      instantaneous: 10 * ratingA
    },
    settingOptions: dials(frame, unit),
    tripModel: {
      endA: HIGHEST_KA * 1000,
      longTime: { edges: unit === 'ml3s' ? readings.fixedOverload : readings.overload, pickupBand: [1.05, 1.2], currentBand: [1, 1], timeBand: [1, 1], minimumTimeS: [0.01, 0.08] },
      ...(unit !== 'ml3' && { shortTime: shortTimeModel(readings, unit) }),
      instantaneous: { pickupBand: [0.85, 1.18], minimum: fastest.map((/** @type {number[]} */ [multiple, time]) => [multiple * ratingA, time]), maximumInPickup: longest }
    },
    note: NOTES[unit],
    evidence: {
      document: `Schneider Electric ${catalog.number}, PowerPacT H, J and L catalog`, revision: catalog.revision, date: catalog.date, curveNumber: `${label(frame.frame, unit)}, ${ratingA} A ${frame.frame}-frame`,
      page: frame.pages[unit].join(', '), representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readOn, sourceId: id, reviewer: null
    },
    basis: `Overload pickup +5% to +20% of Ir. Each edge of the overload trip is the outermost of the charts of all the frames${unit === 'ml3s' ? '' : ' and delays'}, and its longest time is not below 0.08 s, where the charts end. ${unit === 'ml3' ? '' : 'Short-time pickup -10% to +12%. '}Instantaneous pickup -15% to +18%. The catalog prints +/-10% and +/-15%, and the charts draw the upper edges a little higher. The stored points are for the settings of this record. Above the end of the chart the last time is held to ${HIGHEST_KA} kA, the highest 480 V rating of the frame.`,
    source: {
      id, sourceType: 'manufacturer', purposes: ['technical_data', 'curve_data'], publisher: 'Schneider Electric',
      title: 'PowerPacT H-, J- and L-Frame Circuit Breakers catalog', url: catalog.url, documentNumber: catalog.number, revision: catalog.revision, date: catalog.date, accessedOn: readOn
    }
  };
}

/** @param {any} readings @param {any} frame @param {Unit} unit */
function chartRecord(readings, frame, unit) {
  const name = label(frame.frame, unit);
  return tripChartRecord({
    id: `schneider_powerpact_${frame.frame.toLowerCase()}_${frame.ratingA}_${unit}`,
    vendor: 'Schneider Electric', series: `PowerPacT ${frame.frame}-frame`, name: `Schneider PowerPacT ${frame.frame} ${ampere(frame.ratingA)}A ${name}`,
    tripUnitModel: name, region: ['US'], standards: ['UL 489', 'CSA C22.2 No. 5', 'IEC 60947-2'], poles: frame.frame === 'L' ? [3, 4] : [3],
    ratingA: frame.ratingA, frameA: { H: 150, J: 250, L: 600 }[/** @type {'H' | 'J' | 'L'} */ (frame.frame)], lowest: LOWEST,
    ratingBasis: `Class D, the lowest of the frame. Higher classes go to ${HIGHEST_KA} kA at 480 V.`,
    missing: 'exact order number with its interrupting class'
  }, tripChart(readings, frame, unit));
}

/** The chart that the order number of a record belongs to, such as JGL36250U43X. @param {any} readings @param {any} record */
export function chartOfOrderNumber(readings, record) {
  const [, letter, ratingA, code] = /^([HJL])[DGJLR][A-Z][34]6(\d{3})[A-Z]{0,2}U(\d\d)X/.exec(/^Schneider/.test(record.vendor) ? record.catalogNumber || '' : '') || [];
  const unit = ORDER_UNITS[code];
  const frame = readings.frames.find((/** @type {any} */ item) => item.frame === letter && item.ratingA === Number(ratingA));
  return unit && frame?.pages[unit] ? { frame, unit } : null;
}

/** @param {any[]} devices @param {any} readings @returns {any[]} */
export function withSchneiderPowerPactCurves(devices, readings) {
  const added = readings.frames.flatMap((/** @type {any} */ frame) => /** @type {Unit[]} */ (Object.keys(frame.pages)).map(unit => chartRecord(readings, frame, unit)));
  return withChartRecords(devices, added, device => {
    const match = chartOfOrderNumber(readings, device);
    return match ? withTripChart(device, tripChart(readings, match.frame, match.unit), `Schneider PowerPacT ${match.frame.frame} ${label(match.frame.frame, match.unit)} characteristic`) : device;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const readings = JSON.parse(fs.readFileSync(readingsUrl, 'utf8'));
  const devices = JSON.parse(fs.readFileSync(libraryUrl, 'utf8'));
  const result = withSchneiderPowerPactCurves(devices, readings);
  fs.writeFileSync(libraryUrl, `${JSON.stringify(result, null, 2)}\n`);
  const linked = result.filter(device => chartOfOrderNumber(readings, device));
  console.log(`${result.length - devices.length} breakers added, ${linked.length} order numbers given a curve: ${linked.map(device => device.catalogNumber).join(', ')}`);
}
