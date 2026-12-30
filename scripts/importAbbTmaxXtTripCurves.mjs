// @ts-check
/**
 * Puts ABB's Tmax XT charts of data/abbTmaxXtTripCurves.json into data/protectiveDevices.json: one breaker for each
 * rating and trip unit, and the same curve on the breakers of the library whose order number is listed with a chart.
 * Run it again after a change to the readings: node scripts/importAbbTmaxXtTripCurves.mjs
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ampere, dial, EXTRACTION, tripChartRecord, withChartRecords, withTripChart } from './tripChartRecords.mjs';

const readingsUrl = new URL('../data/abbTmaxXtTripCurves.json', import.meta.url);
const libraryUrl = new URL('../data/protectiveDevices.json', import.meta.url);

/** @typedef {'dip' | 'touch'} Unit */
/** @type {Record<Unit, string>} */
const LABELS = { dip: 'Ekip Dip', touch: 'Ekip Touch/Hi-Touch' };

/** The steps of the Ekip Dip in multiples of In. The XT7 has its own. */
const OVERLOAD_PICKUPS = Array.from({ length: 31 }, (_, i) => (40 + 2 * i) / 100);
const TRIP_PICKUPS = [1, 1.5, 2, 2.5, 3, 3.5, 4.5, 5.5, 6.5, 7, 7.5, 8, 8.5, 9, 10];
const SHORT_TIME_DELAYS = [0.05, 0.1, 0.2, 0.4];

const amps = (/** @type {number} */ value) => Number(value.toFixed(1));

/** The dials of a trip unit: steps on the Ekip Dip, ranges on the Ekip Touch. @param {any} chart @param {number} ratingA */
function dials(chart, ratingA) {
  if (chart.unit === 'touch') {
    const range = (/** @type {number} */ lowest) => dial([amps(lowest * ratingA), 10 * ratingA], 'A', amps(ratingA / 10));
    return {
      pickup: dial([amps(0.4 * ratingA), ratingA], 'A', ratingA / 1000), longTimeDelay: dial(chart.overloadDelayS, 's', 1),
      shortTimePickup: range(0.6), shortTimeDelay: dial(chart.shortTimeDelayS, 's', 0.01), instantaneous: range(1.5)
    };
  }
  const steps = (/** @type {number[]} */ multiples) => multiples.map(multiple => ({ value: amps(multiple * ratingA), label: `${ampere(amps(multiple * ratingA))} (${multiple} × In)` }));
  return {
    pickup: steps(chart.overloadPickupIn ?? OVERLOAD_PICKUPS), longTimeDelay: chart.overloadDelayS,
    shortTimePickup: steps(chart.shortTimePickupIn ?? TRIP_PICKUPS), shortTimeDelay: chart.shortTimeDelayS ?? SHORT_TIME_DELAYS, instantaneous: steps(chart.instantaneousIn ?? TRIP_PICKUPS)
  };
}

/** @param {any} readings @param {any} chart @param {number} ratingA @returns {import('./tripChartRecords.mjs').TripChart} */
function tripChart(readings, chart, ratingA) {
  const bands = readings.bands[chart.unit];
  const { minimum, maximum } = readings.instantaneousTimeS;
  const { highestKA } = readings.ratings.frames[chart.frame];
  const [lowest, highest] = chart.overrideBand;
  const id = `abb_${chart.number.toLowerCase()}`;
  const title = `Time current curve Tmax ${chart.frame} with ${LABELS[/** @type {Unit} */ (chart.unit)]} LSI/LSIG`;
  return {
    settings: { pickup: ratingA, longTimeDelay: 12, shortTimePickup: amps((chart.unit === 'dip' && chart.frame !== 'XT7' ? 4.5 : 5) * ratingA), shortTimeDelay: 0.2, instantaneous: 10 * ratingA },
    settingOptions: dials(chart, ratingA),
    tripModel: {
      endA: highestKA * 1000,
      longTime: { delayMultiple: 3, pickupBand: bands.overloadPickup, currentBand: [1, 1], timeBand: bands.overloadTime, notBelowShortTime: true },
      shortTime: { pickupBand: bands.shortTimePickup, delayLines: readings.shortTimeDelay },
      instantaneous: {
        pickupBand: bands.instantaneousPickup, minimum: [[ratingA, minimum]], maximum: [[ratingA, maximum]],
        override: { minimum: [[amps(lowest * chart.overrideA), minimum]], maximum: chart.longestOverride }
      }
    },
    note: `The overload delay is the time at 3 × the overload pickup. Set the short-time pickup below the instantaneous one, or the trip unit shows an error. The breaker also trips at once from ${ampere(chart.overrideA)} A (${ampere(Math.round(lowest * chart.overrideA))} to ${ampere(Math.round(highest * chart.overrideA))} A), whatever is set. The curve is for I²t overload and flat short-time trips; the OFF positions, ${chart.unit === 'touch' ? 'the other overload curves, ' : ''}I²t short-time and ground-fault trips are not in it.${chart.unit === 'touch' && chart.frame === 'XT5' ? ' The ground-fault trip has its own, under Ground Fault.' : ''}`,
    evidence: {
      document: `ABB ${chart.number}, Tmax ${chart.frame} ${LABELS[/** @type {Unit} */ (chart.unit)]}`, revision: 'April 2023', date: '2023-04', curveNumber: null, page: '1',
      representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readings.readOn, sourceId: id, reviewer: null
    },
    basis: `Overload pickup ${bands.overloadPickup[0]} to ${bands.overloadPickup[1]} x the setting; overload delay +/-20%; short-time pickup +/-10%; short delay from 0.8 x the setting - 0.02 s to 1.2 x + 0.025 s; instantaneous pickup +/-15%, cleared in ${maximum} s; override as printed. The stored points are for the settings of this record. Above the end of the chart the last time is held to ${highestKA} kA, the highest 480 V rating of the frame.`,
    source: {
      id, sourceType: 'manufacturer', purposes: ['technical_data', 'curve_data'], publisher: 'ABB',
      title, url: chart.url, documentNumber: chart.number, revision: 'April 2023', date: '2023-04', accessedOn: readings.readOn
    }
  };
}

/** @param {any} readings @param {any} chart @param {number} ratingA */
function chartRecord(readings, chart, ratingA) {
  const { frames, ...guide } = readings.ratings;
  const { lowestClass, lowestKA, highestKA } = frames[chart.frame];
  const unit = /** @type {Unit} */ (chart.unit);
  const record = tripChartRecord({
    id: `abb_tmax_${chart.frame.toLowerCase()}_${ratingA}_ekip_${unit}`,
    vendor: 'ABB', series: `Tmax ${chart.frame}`, name: `ABB Tmax ${chart.frame} ${ampere(ratingA)}A ${LABELS[unit]}`,
    tripUnitModel: `${LABELS[unit]} LSI/LSIG`, region: ['US'], standards: ['UL 489', 'CSA C22.2 No. 5'], poles: [3, 4],
    ratingA, frameA: { XT4: 250, XT5: ratingA > 400 ? 600 : 400, XT6: 800, XT7: 1200 }[/** @type {string} */ (chart.frame)] ?? ratingA, lowest: lowestKA,
    ratingBasis: `Class ${lowestClass}, the lowest of the frame. Higher classes go to ${highestKA} kA at 480 V.`,
    missing: 'exact order number with its interrupting class'
  }, tripChart(readings, chart, ratingA));
  const guideId = `abb_${guide.number.toLowerCase()}`;
  return {
    ...record,
    interruptingRatings: record.interruptingRatings.map(row => ({ ...row, sourceId: guideId })),
    sourceUrls: [...record.sourceUrls, guide.url],
    sourceDocuments: [...record.sourceDocuments, {
      id: guideId, sourceType: 'manufacturer', purposes: ['technical_data'], publisher: 'ABB', title: guide.title, url: guide.url,
      documentNumber: guide.number, revision: guide.revision, date: guide.date, accessedOn: readings.readOn
    }],
    fieldSources: { ...record.fieldSources, ...Object.fromEntries(['/standards', '/poles', '/frameA', '/interruptingRatings'].map(path => [path, [guideId]])) }
  };
}

/** The chart that the order number of a record is listed with. @param {any} readings @param {any} record */
export function chartOfOrderNumber(readings, record) {
  const listed = record.vendor === 'ABB' && record.catalogNumber ? readings.orderNumbers[record.catalogNumber] : null;
  const chart = listed && readings.charts.find((/** @type {any} */ item) => item.frame === listed.frame && item.unit === listed.unit && item.ratingsA.includes(listed.ratingA));
  return chart ? { chart, ratingA: listed.ratingA } : null;
}

/** @param {any[]} devices @param {any} readings @returns {any[]} */
export function withAbbTmaxXtCurves(devices, readings) {
  const added = readings.charts.flatMap((/** @type {any} */ chart) => chart.ratingsA.map((/** @type {number} */ ratingA) => chartRecord(readings, chart, ratingA)));
  return withChartRecords(devices, added, device => {
    const match = chartOfOrderNumber(readings, device);
    return match ? withTripChart(device, tripChart(readings, match.chart, match.ratingA), `ABB Tmax ${match.chart.frame} ${LABELS[/** @type {Unit} */ (match.chart.unit)]} characteristic`) : device;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const readings = JSON.parse(fs.readFileSync(readingsUrl, 'utf8'));
  const devices = JSON.parse(fs.readFileSync(libraryUrl, 'utf8'));
  const result = withAbbTmaxXtCurves(devices, readings);
  fs.writeFileSync(libraryUrl, `${JSON.stringify(result, null, 2)}\n`);
  const linked = result.filter(device => chartOfOrderNumber(readings, device));
  console.log(`${result.length - devices.length} breakers added, ${linked.length} order numbers given a curve: ${linked.map(device => device.catalogNumber).join(', ')}`);
}
