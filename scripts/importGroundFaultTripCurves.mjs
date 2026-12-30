// @ts-check
/**
 * Puts the ground-fault charts of data/groundFaultTripCurves.json into data/protectiveDevices.json, as the `groundTrip`
 * of the breakers whose trip unit has that protection. Run it after the importers of the phase curves:
 * node scripts/importGroundFaultTripCurves.mjs
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ampere, EXTRACTION, withGroundTrip } from './tripChartRecords.mjs';

const readingsUrl = new URL('../data/groundFaultTripCurves.json', import.meta.url);
const libraryUrl = new URL('../data/protectiveDevices.json', import.meta.url);

const FLAT_DELAYS = [0, 0.1, 0.2, 0.3, 0.4];
const INVERSE_DELAYS = [0.1, 0.2, 0.3, 0.4];
/** Schneider's catalogs, and the digits after the U in the order numbers of their trip units with ground-fault protection. @type {Record<string, { title: string, name: string, revision: string, date: string, order: RegExp, codes: string }>} */
const CATALOGS = {
  '0611CT1001': { title: 'PowerPacT H-, J- and L-Frame Circuit Breakers catalog', name: 'PowerPacT H, J and L catalog', revision: 'R09/24', date: '2024-09', order: /^[HJL][DGJLR][A-Z][34]6\d{3}[A-Z]{0,2}U[45]4X/, codes: 'U44 or U54' },
  '0612CT0101': { title: 'PowerPacT M-, P- and R-Frame and ComPacT NS630b-NS3200 Circuit Breakers catalog', name: 'PowerPacT M, P and R catalog', revision: '08/2022', date: '2022-08', order: /^[PR][GJKL][A-Z]\d{5}C?U[467]4A/, codes: 'U44, U64 or U74' }
};

const amps = (/** @type {number} */ value) => Number(value.toFixed(1));
const steps = (/** @type {number[]} */ multiples, /** @type {number} */ ratingA) => multiples.map(multiple => ({ value: amps(multiple * ratingA), label: `${ampere(amps(multiple * ratingA))} (${multiple} × In)` }));

/** The Schneider chart of a breaker, if its trip unit has ground-fault protection. @param {any} readings @param {any} record */
function schneiderChart(readings, record) {
  if (!/^Schneider/.test(record.vendor || '') || !record.tripModel?.shortTime?.drawn?.inverse) return null;
  const chart = readings.schneider.charts.find((/** @type {any} */ item) => record.continuousCurrentA >= item.ratingsA[0] && record.continuousCurrentA <= item.ratingsA[1]
    && item.frames.some((/** @type {string} */ frame) => new RegExp(`PowerPacT ${frame}\\b`).test(record.series || '')));
  // A breaker without an order number stands for the trip units with and without it.
  return chart && (!record.catalogNumber || CATALOGS[chart.catalog].order.test(record.catalogNumber)) ? chart : null;
}

/** @param {any} readings @param {any} chart @param {any} record */
function schneiderTrip(readings, chart, record) {
  const ratingA = record.continuousCurrentA;
  const catalog = CATALOGS[chart.catalog];
  const id = `schneider_${chart.catalog.toLowerCase()}`;
  const url = `https://download.se.com/files?p_Doc_Ref=${chart.catalog}&p_enDocType=Catalog&p_File_Name=${chart.catalog}.pdf`;
  const pickup = chart.pickupA || steps(chart.pickupIn, ratingA);
  const [low, high] = chart.pickupBand;
  return {
    trip: {
      settings: { pickup: chart.pickupA ? chart.pickupA.at(-1) : ratingA, shortTimeDelay: 0.1, shortTimeCurve: 'Flat' },
      settingOptions: { pickup, shortTimeDelay: FLAT_DELAYS, shortTimeCurve: [{ value: 'Flat', label: 'Flat (I²t off)' }, { value: 'I2t', label: 'I²t on' }] },
      tripModel: {
        endA: record.tripModel.endA,
        ground: {
          pickupBand: chart.pickupBand,
          drawn: { flat: readings.schneider.flat, flatOnset: chart.flatOnset, inverse: chart.inverse, inverseOnset: chart.inverseOnset, referenceA: chart.referenceA || ratingA },
          delaysByCurve: { Flat: FLAT_DELAYS, I2t: INVERSE_DELAYS }
        }
      },
      note: `The ground-fault trip of the MicroLogic 6 (${catalog.codes} in the order number); the MicroLogic 5 has none. I²t on has delays of 0.1 to 0.4 s.`,
      basis: `Ground-fault pickup ${low} to ${high} x the setting: the catalog prints +/-10%, and the chart draws a little more. Flat delays are the outermost of the charts and the printed table. Above the end of the chart, at 10 x In, the last time is held.`,
      evidence: {
        document: `Schneider Electric ${chart.catalog}, ${catalog.name}`, revision: catalog.revision, date: catalog.date, curveNumber: chart.curve, page: chart.pages,
        representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readings.readOn, sourceId: id, reviewer: null
      },
      sourceUrls: [url]
    },
    sources: [{
      id, sourceType: 'manufacturer', purposes: ['technical_data', 'curve_data'], publisher: 'Schneider Electric', title: catalog.title, url,
      documentNumber: chart.catalog, revision: catalog.revision, date: catalog.date, accessedOn: readings.readOn
    }]
  };
}

/** Whether a breaker has the Ekip Touch that ABB's chart is for. An order number has to be one with the G. @param {any} abb @param {any} record */
const isAbbChart = (abb, record) => record.vendor === 'ABB' && Boolean(record.tripModel) && record.curveEvidence?.document?.includes(`Tmax ${abb.frame} Ekip Touch`) && /LSIG/.test(record.tripUnitModel || '');

/** @param {any} readings @param {any} record */
function abbTrip({ abb, readOn }, record) {
  const ratingA = record.continuousCurrentA;
  const { manual } = abb;
  const range = (/** @type {number[]} */ [low, high], /** @type {number} */ step) => Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => Number((low + i * step).toFixed(2)));
  const [id, manualId] = [abb.number, manual.number].map(number => `abb_${number.toLowerCase()}`);
  const common = { sourceType: 'manufacturer', publisher: 'ABB', accessedOn: readOn };
  return {
    trip: {
      settings: { pickup: ratingA, shortTimeDelay: 0.1 },
      settingOptions: { pickup: steps(range(abb.pickupIn, abb.pickupStepIn), ratingA), shortTimeDelay: range(abb.delayS, abb.delayStepS) },
      tripModel: {
        endA: record.tripModel.endA,
        ground: { pickupBand: abb.pickupBand, delayLines: abb.delayLines, inhibitedAboveA: abb.inhibitedAboveIn.map((/** @type {number[]} */ pair) => pair.map(multiple => amps(multiple * ratingA))) }
      },
      note: 'The ground-fault trip of the LSIG trip units. The curve ends where ABB switches it off: above 2, 4, 6 or 8 × In, by the pickup. The phase trips take over there. The INST delay, the I²t curve and pickups between the steps are not in it.',
      basis: `Ground-fault pickup ${abb.pickupBand[0]} to ${abb.pickupBand[1]} x the setting; delay from 0.8 x the setting - 0.02 s to 1.2 x + 0.025 s, as drawn. The chart refers to ABB's catalog for the current above which the trip is off; it is from ${manual.number}, page ${manual.page}.`,
      evidence: {
        document: `ABB ${abb.number}, Tmax ${abb.frame} Ekip Touch/Hi-Touch ground fault`, revision: abb.revision, date: abb.date, curveNumber: null, page: '1',
        representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readOn, sourceId: id, reviewer: null
      },
      sourceUrls: [abb.url, manual.url]
    },
    sources: [
      { ...common, id, purposes: ['technical_data', 'curve_data'], title: `Time current curve Tmax ${abb.frame} with Ekip Touch/Hi-Touch LSI/LSIG, ground fault`, url: abb.url, documentNumber: abb.number, revision: abb.revision, date: abb.date },
      { ...common, id: manualId, purposes: ['technical_data'], title: manual.title, url: manual.url, documentNumber: manual.number, revision: manual.revision, date: manual.date }
    ]
  };
}

/** @param {any[]} devices @param {any} readings @returns {any[]} */
export function withGroundFaultTrips(devices, readings) {
  return devices.map(device => {
    const chart = schneiderChart(readings, device);
    const found = chart ? schneiderTrip(readings, chart, device) : isAbbChart(readings.abb, device) ? abbTrip(readings, device) : null;
    return found ? withGroundTrip(device, found.trip, found.sources) : device;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const devices = withGroundFaultTrips(JSON.parse(fs.readFileSync(libraryUrl, 'utf8')), JSON.parse(fs.readFileSync(readingsUrl, 'utf8')));
  fs.writeFileSync(libraryUrl, `${JSON.stringify(devices, null, 2)}\n`);
  const listed = devices.filter(device => device.groundTrip && device.catalogNumber);
  console.log(`${devices.filter(device => device.groundTrip).length} breakers with a ground-fault trip, ${listed.length} of them order numbers: ${listed.map(device => device.catalogNumber).join(', ')}`);
}
