// @ts-check
/**
 * Puts the ground-fault charts of data/groundFaultTripCurves.json into data/protectiveDevices.json, as the `groundTrip`
 * of the breakers whose trip unit has that protection. Run it after the importers of the phase curves:
 * node scripts/importGroundFaultTripCurves.mjs
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chartOfOrderNumber } from './importEatonPowerDefenseTripCurves.mjs';
import { ampere, dial, EXTRACTION, withGroundTrip } from './tripChartRecords.mjs';

const eatonUrl = new URL('../data/eatonPowerDefenseTripCurves.json', import.meta.url);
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
const steps = (/** @type {number[]} */ multiples, /** @type {number} */ ratingA, base = 'In') => multiples.map(multiple => ({ value: amps(multiple * ratingA), label: `${ampere(amps(multiple * ratingA))} (${multiple} × ${base})` }));
const CURVES = [{ value: 'Flat', label: 'Flat (I²t off)' }, { value: 'I2t', label: 'I²t on' }];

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
      settingOptions: { pickup, shortTimeDelay: FLAT_DELAYS, shortTimeCurve: CURVES },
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

/** The Siemens sheet of a breaker whose trip unit can have ground-fault protection. An order number has to be one that the sheet is for. @param {any} siemens @param {any} record */
function siemensChart(siemens, record) {
  if (record.vendor !== 'Siemens' || !/ETU[58]/.test(record.tripUnitModel || '') || !record.tripModel) return null;
  const chart = siemens.charts.find((/** @type {any} */ item) => record.curveEvidence?.document === `Siemens tripping curve ${item.code}`);
  return chart && (!record.catalogNumber || /^3VA6\d{3}-\d(JQ|JT|KM|KQ|KT)/.test(record.catalogNumber)) ? chart : null;
}

/** @param {any} readings @param {any} chart @param {any} record */
function siemensTrip({ siemens, readOn }, chart, record) {
  const id = `siemens_tcc_${chart.code.toLowerCase()}_ground`;
  const { flat, inverse } = siemens.delayBand;
  const [on, off] = chart.drawings;
  const curveNumber = `${on} and ${off.split(' ').slice(-2).join(' ')}`;
  return {
    trip: {
      settings: { pickup: chart.pickupA[1], shortTimeDelay: 0.1, shortTimeCurve: 'Flat' },
      settingOptions: { pickup: dial(chart.pickupA, 'A', 1), shortTimeDelay: dial(siemens.delayS, 's', 0.01), shortTimeCurve: CURVES },
      tripModel: {
        endA: record.tripModel.endA,
        ground: { pickupBand: siemens.pickupBand, delayMultiple: siemens.delayMultiple, delayBands: [{ from: siemens.delayS[0], flat, inverse, inverseEnd: flat }], leastAllowanceS: siemens.leastAllowanceS }
      },
      note: 'The ground-fault trip of the ETU556, ETU560, ETU856 and ETU860 (JQ, JT, KQ or KT in the order number); the ETU550 and ETU850 have none. With I²t on, the delay is the time at 2 × Ig, and the trip is flat from there.',
      basis: 'Ground-fault pickup +/-10%; delay -0% to +10% (flat) or +30% (I2t), and at least +30 ms, as printed on the sheet. Above the end of the chart the last time is held.',
      evidence: {
        document: `Siemens tripping curve ${chart.code}, ground fault`, revision: chart.revision, date: chart.approved, curveNumber, page: '1, 2',
        representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readOn, sourceId: id, reviewer: null
      },
      sourceUrls: [chart.url]
    },
    sources: [{
      id, sourceType: 'manufacturer', purposes: ['technical_data', 'curve_data'], publisher: 'Siemens', title: `Tripping curve ground fault ${chart.code} (ETU556/560/830/856/860)`, url: chart.url,
      documentNumber: curveNumber, revision: chart.revision, date: chart.approved, accessedOn: readOn
    }]
  };
}

/** The Eaton charts of a breaker, if its trip unit can have ground-fault protection: in an order number that is style 3 or 5. @param {any} eaton @param {any} phase the readings of the phase curves @param {any} record */
function eatonChart(eaton, phase, record) {
  const frameNumber = /^Eaton TD\d+EN, Power Defense frame (\d)$/.exec(record.curveEvidence?.document || '')?.[1];
  const frame = frameNumber && eaton.frames.find((/** @type {any} */ item) => String(item.frame) === frameNumber);
  if (!frame) return null;
  if (!record.catalogNumber) return { frame, unit: record.tripUnitModel === 'PXR 20' ? 'pxr20' : 'pxr25' };
  const match = chartOfOrderNumber(phase, record);
  return match && /^PD[GF]\d\d[A-Z]H?\d{3,4}[EDP][35]/.test(record.catalogNumber) ? { frame, unit: match.unit } : null;
}

/** @param {any} readings @param {any} phase @param {{ frame: any, unit: string }} chart @param {any} record */
function eatonTrip({ eaton, readOn }, phase, { frame, unit }, record) {
  const book = phase.books[frame.frame];
  const id = `eaton_${book.number.toLowerCase()}`;
  const baseA = frame.ratingBaseA ?? record.continuousCurrentA;
  const base = frame.ratingBaseA ? `${ampere(baseA)} A` : 'In';
  const { pickupIn, flatDelays, inverseDelays } = eaton[unit];
  const { figures, pages, delayBands } = frame[unit];
  const isStepped = unit === 'pxr20';
  const range = (/** @type {number[]} */ [min, max]) => ({ min, max });
  const url = book.url;
  return {
    trip: {
      settings: { pickup: baseA, shortTimeDelay: 0.1, shortTimeCurve: 'Flat' },
      settingOptions: {
        pickup: isStepped ? steps(pickupIn, baseA, base) : dial([amps(pickupIn[0] * baseA), amps(pickupIn[1] * baseA)], 'A', Number((baseA / 100).toFixed(2))),
        shortTimeDelay: isStepped ? [...new Set([...flatDelays, ...inverseDelays])].sort((a, b) => a - b) : dial([inverseDelays[0], flatDelays[1]], 's', 0.01),
        shortTimeCurve: CURVES
      },
      tripModel: {
        endA: record.tripModel.endA,
        ground: {
          pickupBand: eaton.pickupBand, referenceA: baseA, delayBands,
          delaysByCurve: isStepped ? { Flat: flatDelays, I2t: inverseDelays } : { Flat: range(flatDelays), I2t: range(inverseDelays) }
        }
      },
      note: `The ground-fault trip of the trip units with ground-fault protection (LSIG, 3 or 5 after the letter of the trip unit in the order number); the others have none. It is for residual sensing. With I²t, the delay is the time at 1 × ${base}, and the trip is flat from there. It is held to ${isStepped ? '0.067, 0.15 or 0.3 s' : '0.067 to 0.3 s'} with I²t and to 0.1 to 1 s without.${frame.ratingBaseA ? ' Eaton gives the pickup in multiples of 1,200 A for every rating of this frame.' : ''}`,
      basis: `Ground-fault pickup +/-10%; the shortest and longest times are those that Eaton ${isStepped ? 'draws' : 'prints, or draws where that is wider'}, from +0/-10% of the delay for long ones to +20/-50% for short ones. Above the end of the chart the last time is held.`,
      evidence: {
        document: `Eaton ${book.number}, Power Defense frame ${frame.frame}, ground fault`, revision: book.effective, date: book.date, curveNumber: `Figures ${figures.join(' and ')}`, page: pages.join(', '),
        representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readOn, sourceId: id, reviewer: null
      },
      sourceUrls: [url]
    },
    // The book is on the record already, for the phase curves.
    sources: record.sourceDocuments.filter((/** @type {any} */ item) => item.id === id)
  };
}

/** @param {any} readings @param {any} phase @param {any} record */
function groundTripOf(readings, phase, record) {
  const schneider = schneiderChart(readings, record);
  if (schneider) return schneiderTrip(readings, schneider, record);
  if (isAbbChart(readings.abb, record)) return abbTrip(readings, record);
  const siemens = siemensChart(readings.siemens, record);
  if (siemens) return siemensTrip(readings, siemens, record);
  const eaton = eatonChart(readings.eaton, phase, record);
  return eaton && eatonTrip(readings, phase, eaton, record);
}

/** @param {any[]} devices @param {any} readings @param {any} eatonPhase the readings of Eaton's phase curves, with its books and order numbers @returns {any[]} */
export function withGroundFaultTrips(devices, readings, eatonPhase) {
  return devices.map(device => {
    const found = groundTripOf(readings, eatonPhase, device);
    return found ? withGroundTrip(device, found.trip, found.sources) : device;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const read = (/** @type {URL} */ url) => JSON.parse(fs.readFileSync(url, 'utf8'));
  const devices = withGroundFaultTrips(read(libraryUrl), read(readingsUrl), read(eatonUrl));
  fs.writeFileSync(libraryUrl, `${JSON.stringify(devices, null, 2)}\n`);
  const listed = devices.filter(device => device.groundTrip && device.catalogNumber);
  console.log(`${devices.filter(device => device.groundTrip).length} breakers with a ground-fault trip, ${listed.length} of them order numbers: ${listed.map(device => device.catalogNumber).join(', ')}`);
}
