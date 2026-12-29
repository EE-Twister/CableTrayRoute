// @ts-check
/**
 * Puts the charts of data/thermalMagneticTripCurves.json into data/protectiveDevices.json: one breaker for each rating
 * of the ABB Tmax XT breakers with a TMA trip unit and of the thermal-magnetic Schneider PowerPacT J-frame, and the
 * same curve on the breakers of the library whose order number belongs to one. Run it again after a change to the
 * readings: node scripts/importThermalMagneticTripCurves.mjs
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ampere, dial, EXTRACTION, tripChartRecord, withChartRecords, withTripChart } from './tripChartRecords.mjs';

const readingsUrl = new URL('../data/thermalMagneticTripCurves.json', import.meta.url);
const libraryUrl = new URL('../data/protectiveDevices.json', import.meta.url);

const amps = (/** @type {number} */ value) => Number(value.toFixed(1));
const sourceId = (/** @type {string} */ maker, /** @type {string} */ number) => `${maker.split(' ')[0].toLowerCase()}_${number.toLowerCase()}`;
const percent = (/** @type {number} */ share) => `${share < 1 ? '-' : '+'}${Math.round(Math.abs(share - 1) * 100)}%`;
const isAbb = (/** @type {any} */ chart) => chart.maker === 'ABB';
const family = (/** @type {any} */ chart) => (isAbb(chart) ? `Tmax ${chart.frame}` : `PowerPacT ${chart.frame}`);
const label = (/** @type {any} */ chart) => (isAbb(chart) ? 'TMA' : 'thermal-magnetic');

/** @param {any} readings @param {any} chart @param {number} ratingA @returns {import('./tripChartRecords.mjs').TripChart} */
function tripChart({ readOn }, chart, ratingA) {
  const [low, high] = chart.magneticIn;
  const [slowest, fastest] = [chart.overload.maximum, chart.overload.minimum];
  const { highestKA } = chart.ratings;
  const id = sourceId(chart.maker, chart.number);
  return {
    settings: { pickup: ratingA, instantaneous: high * ratingA },
    settingOptions: {
      ...(chart.overloadDial && { pickup: chart.overloadDial.map((/** @type {number} */ share) => ({ value: amps(share * ratingA), label: `${ampere(amps(share * ratingA))} (${share} × In)` })) }),
      instantaneous: dial([low * ratingA, high * ratingA], 'A')
    },
    tripModel: {
      endA: highestKA * 1000,
      longTime: { edges: { minimum: fastest, maximum: slowest }, pickupBand: chart.overloadPickup, currentBand: [1, 1], timeBand: [1, 1], minimumTimeS: [0.01, chart.longestMagnetic.at(-1)[1]] },
      instantaneous: {
        pickupBand: chart.magneticPickup, minimum: [[low * ratingA, 0.01]], maximumInPickup: chart.longestMagnetic,
        ...(chart.longestAbove && { override: { minimum: [[chart.longestAbove[0][0], 0.01]], maximum: chart.longestAbove } })
      }
    },
    note: `The magnetic trip can be set from ${low} to ${high} × In (${ampere(low * ratingA)} to ${ampere(high * ratingA)} A). ${chart.overloadDial ? 'The overload dial goes from 70 to 100% of In.' : 'The overload trip is fixed.'} The curve is for a cold start at 40 °C.${chart.overloadDial ? ' The chart ends at 1,000 s, so slower overload trips are not shown.' : ''}`,
    evidence: {
      document: `${chart.maker} ${chart.number}, ${family(chart)} ${label(chart)}`, revision: chart.revision, date: chart.date, curveNumber: chart.curveNumber ?? null, page: chart.page,
      representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readOn, sourceId: id, reviewer: null
    },
    basis: `Cold start at 40 C. Both edges of the overload trip are read from the chart, in multiples of the overload setting. Magnetic pickup ${percent(chart.magneticPickup[0])}/${percent(chart.magneticPickup[1])}, read from the lines. The stored points are for the settings of this record. Above the end of the chart the last time is held to ${highestKA} kA, the highest 480 V rating of the frame.`,
    source: {
      id, sourceType: 'manufacturer', purposes: ['technical_data', 'curve_data'], publisher: chart.maker,
      title: chart.title, url: chart.url, documentNumber: chart.number, revision: chart.revision, date: chart.date, accessedOn: readOn
    }
  };
}

/** A record whose interrupting ratings come from another document than its curve. @param {any} record @param {any} readings @param {any} guide @param {string} maker */
function withRatingsSource(record, { readOn }, guide, maker) {
  const id = sourceId(maker, guide.number);
  return {
    ...record,
    interruptingRatings: record.interruptingRatings.map((/** @type {any} */ row) => ({ ...row, sourceId: id })),
    sourceUrls: [...record.sourceUrls, guide.url],
    sourceDocuments: [...record.sourceDocuments, {
      id, sourceType: 'manufacturer', purposes: ['technical_data'], publisher: maker, title: guide.title, url: guide.url,
      documentNumber: guide.number, revision: guide.revision, date: guide.date, accessedOn: readOn
    }],
    fieldSources: { ...record.fieldSources, ...Object.fromEntries(['/standards', '/poles', '/frameA', '/interruptingRatings'].map(path => [path, [id]])) }
  };
}

/** @param {any} readings @param {any} chart @param {number} ratingA */
function chartRecord(readings, chart, ratingA) {
  const { class: lowestClass, lowestKA, highestKA } = chart.ratings;
  const guide = readings.ratingsSource[chart.maker];
  const record = tripChartRecord({
    id: isAbb(chart) ? `abb_tmax_${chart.frame.toLowerCase()}_${ratingA}_tma` : `schneider_powerpact_${chart.frame.toLowerCase()}_${ratingA}_tm`,
    vendor: chart.maker, series: isAbb(chart) ? family(chart) : `${family(chart)}-frame`, name: `${chart.maker.split(' ')[0]} ${family(chart)} ${ampere(ratingA)}A ${label(chart)}`,
    tripUnitModel: label(chart), region: ['US'], standards: ['UL 489', 'CSA C22.2 No. 5'], poles: isAbb(chart) ? [3, 4] : [2, 3],
    ratingA, frameA: chart.frameA, lowest: lowestKA,
    ratingBasis: `Class ${lowestClass}, the lowest of the frame. Higher classes go to ${highestKA} kA at 480 V.`,
    missing: 'exact order number with its interrupting class'
  }, tripChart(readings, chart, ratingA));
  return guide ? withRatingsSource(record, readings, guide, chart.maker) : record;
}

/** The chart that the order number of a record belongs to, such as JGL36250. The electronic trip units have a U and two digits. @param {any} readings @param {any} record */
export function chartOfOrderNumber(readings, record) {
  const [, letter, rating] = /^(J)[DGJLR][A-Z][23]6(\d{3})C?$/.exec(/^Schneider/.test(record.vendor) ? record.catalogNumber || '' : '') || [];
  const ratingA = Number(rating);
  const chart = readings.charts.find((/** @type {any} */ item) => item.maker === 'Schneider Electric' && item.frame === letter && item.ratingsA.includes(ratingA));
  return chart ? { chart, ratingA } : null;
}

/** @param {any[]} devices @param {any} readings @returns {any[]} */
export function withThermalMagneticCurves(devices, readings) {
  const added = readings.charts.flatMap((/** @type {any} */ chart) => chart.ratingsA.map((/** @type {number} */ ratingA) => chartRecord(readings, chart, ratingA)));
  return withChartRecords(devices, added, device => {
    const match = chartOfOrderNumber(readings, device);
    return match ? withTripChart(device, tripChart(readings, match.chart, match.ratingA), `${match.chart.maker} ${family(match.chart)} ${label(match.chart)} characteristic`) : device;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const readings = JSON.parse(fs.readFileSync(readingsUrl, 'utf8'));
  const devices = JSON.parse(fs.readFileSync(libraryUrl, 'utf8'));
  const result = withThermalMagneticCurves(devices, readings);
  fs.writeFileSync(libraryUrl, `${JSON.stringify(result, null, 2)}\n`);
  const linked = result.filter(device => chartOfOrderNumber(readings, device));
  console.log(`${result.length - devices.length} breakers added, ${linked.length} order numbers given a curve: ${linked.map(device => device.catalogNumber).join(', ')}`);
}
