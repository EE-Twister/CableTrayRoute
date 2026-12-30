// @ts-check
/** The parts of a library record that every maker's trip chart fills in the same way. Used by the importers of the readings. */
import { tripUnitBand } from '../analysis/tripUnitCurve.mjs';

/**
 * What one chart gives to a record.
 * @typedef {{
 *   settings: Record<string, any>, settingOptions: Record<string, any>, tripModel: any, note: string | null,
 *   curveNote?: string, tripTimeOnly?: boolean, evidence: any, basis: string, source: any
 * }} TripChart
 */
/** @typedef {{ id: string, vendor: string, series: string, name: string, tripUnitModel: string, region: string[], standards: string[], poles: number[], ratingA: number, frameA: number, lowest: number[], ratingBasis: string, missing: string }} Breaker */

export const EXTRACTION = 'vector lines of the manufacturer PDF, read against its printed axes';
const NO_CHECK = 'The band is computed from the readings of the chart and its printed tolerances. No independent check was made.';

/** @param {number[]} range @param {string} unit @param {number} [step] */
export const dial = ([min, max], unit, step) => ({ min, max, ...(step && { step }), unit });
export const ampere = (/** @type {number} */ value) => value.toLocaleString('en-US');
/** Times below the 0.01 s at the bottom of the chart are not used. The last one is held up to the highest rating. @param {number[][]} line */
export const aboveChartFloor = line => line.map(([current, time]) => [current, Math.max(time, 0.01)]);
const round = (/** @type {number} */ value) => Number(value.toPrecision(5));

/** @param {TripChart} chart */
function chartFields({ settings, settingOptions, tripModel, note, curveNote, tripTimeOnly, evidence, basis }) {
  const { minCurve, maxCurve } = tripUnitBand({ settings, settingOptions, tripModel });
  const points = (/** @type {any[]} */ curve) => curve.map(point => ({ current: round(point.current), time: round(point.time) }));
  return {
    settings, settingOptions, tripModel,
    settingsNote: note,
    curveNote: curveNote ?? null, tripTimeOnly: tripTimeOnly ?? null,
    curve: points(maxCurve),
    curveProfiles: [
      { id: 'total_clearing', name: tripTimeOnly ? 'Maximum trip time' : 'Maximum clearing time', role: 'clearing', curve: points(maxCurve), curveEvidence: evidence },
      { id: 'minimum_trip', name: 'Minimum trip', role: 'melting', curve: points(minCurve), curveEvidence: evidence }
    ],
    curveEvidence: { ...evidence, scalingBasis: basis }
  };
}

/** The breaker that a chart was drawn for. @param {Breaker} breaker @param {TripChart} chart */
export function tripChartRecord(breaker, chart) {
  const { source } = chart;
  const sourced = ['/type', '/vendor', '/series', '/tripUnitModel', '/region', '/standards', '/poles', '/ratedVoltageVac', '/continuousCurrentA', '/frameA', '/tripRatingA',
    '/interruptingRatings', '/settings', '/settingOptions', '/curve', '/curveProfiles', '/curveEvidence'];
  const unknown = ['/catalogNumber', '/lifecycleStatus', '/frequencyHz', '/ratedVoltageVdc', '/sensorA', '/makingCapacityKApeak', '/shortTimeWithstand', '/protectionSettings', '/curveValidation', '/openingTime'];
  return {
    id: breaker.id,
    type: 'breaker', subtype: 'molded_case_circuit_breaker', voltageClass: 'LV', vendor: breaker.vendor, manufacturer: breaker.vendor, series: breaker.series,
    name: breaker.name,
    catalogNumber: null, tripUnitModel: breaker.tripUnitModel, lifecycleStatus: null, region: breaker.region, standards: breaker.standards, frequencyHz: [], poles: breaker.poles,
    ratedVoltageVac: 600, ratedVoltageVdc: null, maximumVoltageVac: 600, continuousCurrentA: breaker.ratingA, frameA: breaker.frameA, sensorA: null, tripRatingA: breaker.ratingA,
    interruptRating: breaker.lowest[1],
    interruptingRatings: [240, 480, 600].map((voltageVac, i) => ({ voltageVac, currentKA: breaker.lowest[i], currentType: 'AC', ratingType: 'interrupting rating', standard: 'UL 489', basis: breaker.ratingBasis, sourceId: source.id })),
    makingCapacityKApeak: null, withstandRatingKA: null, withstandCycles: null, shortTimeWithstand: [],
    ...chartFields(chart), protectionSettings: {},
    curveValidation: { spotChecks: [], notes: NO_CHECK }, openingTime: null,
    sourceUrls: [source.url], sourceDocuments: [source],
    fieldSources: Object.fromEntries(sourced.map(path => [path, [source.id]])),
    fieldStatus: { ...Object.fromEntries(sourced.map(path => [path, 'verified'])), ...Object.fromEntries(unknown.map(path => [path, 'not_found'])) },
    lastVerified: source.accessedOn,
    missingForProduction: [breaker.missing, 'independent engineering review'],
    researchStatus: 'candidate', libraryStatus: 'screening',
    review: { reviewer: null, reviewedOn: null, notes: 'Candidate only. Read from the maker\'s chart; no independent engineering review performed.' }
  };
}

/** A record of the library with the curve of the chart that its order number belongs to. @param {any} record @param {TripChart} chart @param {string} curveFamily */
export function withTripChart(record, chart, curveFamily) {
  const { source } = chart;
  const others = (/** @type {any[]} */ list, /** @type {(item: any) => boolean} */ isOurs) => (list || []).filter(item => !isOurs(item));
  const paths = ['/settings', '/settingOptions', '/curve', '/curveProfiles', '/curveEvidence'];
  return {
    ...record, ...chartFields(chart),
    // This is the curve of the phase trips. The ground-fault trip has its own in `groundTrip`.
    ...(record.groundFault && { groundFault: false }),
    curveFamily,
    curveValidation: { ...record.curveValidation, notes: NO_CHECK },
    // The curve's own source comes first, where the app shows it.
    sourceUrls: [source.url, ...others(record.sourceUrls, url => url === source.url)],
    sourceDocuments: (record.sourceDocuments || []).some((/** @type {any} */ item) => item.id === source.id)
      ? record.sourceDocuments.map((/** @type {any} */ item) => (item.id === source.id ? source : item))
      : [...(record.sourceDocuments || []), source],
    fieldSources: { ...record.fieldSources, ...Object.fromEntries(paths.map(path => [path, [source.id]])) },
    fieldStatus: { ...record.fieldStatus, ...Object.fromEntries(paths.map(path => [path, 'verified'])) },
    missingForProduction: others(record.missingForProduction, text => /curve points|setting ranges/.test(text))
  };
}

/** @param {any} record @param {any} before the same record as the library had it */
function withGroundTripOf(record, before) {
  if (!before.groundTrip) return record;
  const ids = before.fieldSources['/groundTrip'];
  return withGroundTrip(record, before.groundTrip, before.sourceDocuments.filter((/** @type {any} */ source) => ids.includes(source.id)));
}

/**
 * A record with a ground-fault trip, and the documents that it is from.
 * @param {any} record @param {any} groundTrip @param {any[]} sources
 */
export function withGroundTrip(record, groundTrip, sources) {
  const own = sources.filter(source => groundTrip.sourceUrls.includes(source.url));
  const added = own.filter(source => !record.sourceDocuments.some((/** @type {any} */ item) => item.id === source.id));
  return {
    ...record, groundTrip,
    sourceUrls: [...new Set([...record.sourceUrls, ...groundTrip.sourceUrls])],
    sourceDocuments: [...record.sourceDocuments, ...added],
    fieldSources: { ...record.fieldSources, '/groundTrip': own.map(source => source.id) },
    fieldStatus: { ...record.fieldStatus, '/groundTrip': 'verified' }
  };
}

/**
 * The library with the records of the charts in it, each in the place that it already had, or else at the end. A record
 * keeps the ground-fault trip that importGroundFaultTripCurves.mjs gave it.
 * @param {any[]} devices @param {any[]} records @param {(device: any) => any} update for the other devices @returns {any[]}
 */
export function withChartRecords(devices, records, update) {
  const byId = new Map(records.map(record => [record.id, record]));
  const listed = new Set(devices.map(device => device.id));
  return [...devices.map(device => withGroundTripOf(byId.get(device.id) ?? update(device), device)), ...records.filter(record => !listed.has(record.id))];
}
