// @ts-check
/**
 * Puts the Siemens 3VA charts of data/siemens3vaTripCurves.json into data/protectiveDevices.json: one breaker for each
 * chart, and the same curve on the breakers of the library whose order number belongs to a chart. Run it again after a
 * change to the readings: node scripts/importSiemens3vaTripCurves.mjs
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tripUnitBand } from '../analysis/tripUnitCurve.mjs';

const readingsUrl = new URL('../data/siemens3vaTripCurves.json', import.meta.url);
const libraryUrl = new URL('../data/protectiveDevices.json', import.meta.url);
const EXTRACTION = 'vector lines of the manufacturer PDF, read against its printed axes';

/** UL 489 interrupting ratings in kA at 240, 480 and 600 V that the charts print, lowest class first. `highest480` is of any class. @type {Record<string, any>} */
const RATINGS = {
  '3VA51': { frameA: 125, lowest: ['S', 65, 25, 14], highest480: 65 },
  '3VA52': { frameA: 250, lowest: ['M', 85, 35, 18], highest480: 100 },
  '3VA53': { frameA: 400, lowest: ['M', 85, 35, 18], highest480: 100 },
  '3VA54': { frameA: 600, lowest: ['M', 85, 35, 18], highest480: 100 },
  '3VA55': { frameA: 800, lowest: ['M', 85, 35, 18], highest480: 100 },
  '3VA57': { frameA: 1200, lowest: ['M', 85, 35, 25], highest480: 100 },
  '3VA58': { frameA: 1600, lowest: ['M', 85, 35, 25], highest480: 100 },
  '3VA59': { frameA: 2000, lowest: ['M', 85, 35, 25], highest480: 100 },
  '3VA61': { frameA: 150, lowest: ['M', 100, 35, 18], highest480: 200 },
  '3VA62': { frameA: 250, lowest: ['M', 100, 35, 18], highest480: 200 },
  '3VA63': { frameA: 400, lowest: ['M', 100, 35, 18], highest480: 200 },
  '3VA64': { frameA: 600, lowest: ['M', 100, 35, 18], highest480: 200 },
  '3VA67': { frameA: 1200, lowest: ['M', 85, 35, 25], highest480: 100 },
  '3VA69': { frameA: 2000, lowest: ['M', 85, 35, 25], highest480: 100 }
};
/** The trip unit that the letters of an order number stand for, and the dials that it has. @type {Record<string, { kind: string, dials?: string[] }>} */
const ORDER_CODES = {
  ED: { kind: 'thermalMagnetic', dials: [] },
  EC: { kind: 'thermalMagnetic', dials: ['instantaneous'] },
  EF: { kind: 'thermalMagnetic', dials: ['pickup', 'instantaneous'] },
  HN: { kind: 'etu350' },
  JP: { kind: 'etu5and8' }, JQ: { kind: 'etu5and8' }, JT: { kind: 'etu5and8' },
  KP: { kind: 'etu5and8' }, KQ: { kind: 'etu5and8' }, KT: { kind: 'etu5and8' }
};

/** @param {number[]} range @param {string} unit @param {number} [step] */
const dial = ([min, max], unit, step) => ({ min, max, ...(step && { step }), unit });
const ampere = (/** @type {number} */ value) => value.toLocaleString('en-US');
/** Times below the 0.01 s at the bottom of the chart are not used. The last one is held up to the highest rating. @param {number[][]} line */
const aboveChartFloor = line => line.map(([current, time]) => [current, Math.max(time, 0.01)]);

const ELECTRONIC_LONG_TIME = { delayMultiple: 6, pickupBand: [1.05, 1.2], currentBand: [0.9, 1.1], timeBand: [0.83, 1.23], minimumTimeS: [0.45, 0.55] };
const ELECTRONIC_SHORT_TIME = { delayMultiple: 8, pickupBand: [0.9, 1.1], inverseUpper: 1.3, leastAllowanceS: 0.03 };
const ELECTRONIC_BASIS = 'Overload pickup +5% to +20% of Ir; overload delay at 6 x Ir, -17% to +23% in time and +/-10% in current, at least 0.5 s +/-0.05 s; short-time pickup +/-10%; instantaneous pickup +/-10%.';

/** What each kind of chart gives: the starting settings, the dials and the numbers of the trip model. @type {Record<string, (chart: any, endA: number) => any>} */
const KINDS = {
  thermalMagnetic: (chart, endA) => {
    const [lowest, rating] = chart.overloadPickupA;
    return {
      label: chart.tripUnits,
      settings: { pickup: rating, instantaneous: chart.instantaneousPickupA[1] },
      settingOptions: { ...(lowest < rating && { pickup: dial(chart.overloadPickupA, 'A') }), instantaneous: dial(chart.instantaneousPickupA, 'A') },
      tripModel: {
        endA,
        longTime: { line: chart.overloadLine, lineAt: rating, pickupBand: [1.05, 1.3], currentBand: [0.7, 1.3], timeBand: [0.59, 2.04], pickupTimeS: chart.pickupTimeS },
        instantaneous: { pickupBand: [0.8, 1.2], minimum: aboveChartFloor(chart.fastestTrip), maximum: aboveChartFloor(chart.longestClearing) }
      },
      note: [
        lowest < rating ? 'Ir can be set on the TM240 only.' : '',
        `Ii can be set on the TM230${/240/.test(chart.tripUnits) ? ' and TM240' : ''}.`,
        /210/.test(chart.tripUnits) ? 'Leave a TM210 at the highest settings, where both are fixed.' : ''
      ].filter(Boolean).join(' '),
      basis: `Cold start at 40 C. Overload pickup +5% to +30% of Ir within ${chart.pickupTimeS / 3600} h; overload +/-30% in current or -41% to +104% in time; instantaneous pickup +/-20%.`,
      poles: [3, 4]
    };
  },
  etu350: (chart, endA) => {
    const [low, high] = chart.shortTimePickupMultiples;
    return {
      label: 'ETU350',
      settings: { pickup: chart.ratingA, longTimeDelay: 10, shortTimePickup: 5 * chart.ratingA, shortTimeDelay: 0.15, shortTimeCurve: 'I2t', instantaneous: chart.instantaneousPickupA },
      settingOptions: {
        pickup: chart.overloadPickupA, longTimeDelay: chart.overloadDelayS,
        shortTimePickup: dial([low * chart.overloadPickupA[0], high * chart.ratingA], 'A'), shortTimeDelay: chart.shortTimeDelayS
      },
      tripModel: {
        endA,
        longTime: ELECTRONIC_LONG_TIME,
        shortTime: { ...ELECTRONIC_SHORT_TIME, flatUpper: 1, fastestS: chart.shortTimeFastestS, pickupMultiples: [low, high] },
        instantaneous: { pickupBand: [0.9, 1.1], minimum: chart.fastestTrip, maximum: chart.longestTrip }
      },
      note: `The short-time pickup is ${low} to ${high} × Ir and is held to that. The delays are the times at 6 × Ir and 8 × Ir.`,
      basis: `${ELECTRONIC_BASIS} Short-time delay at 8 x Ir on an I2t line, -0% to +30% and at least +30 ms. Instantaneous fixed; its longest time is held flat above the pickup.`,
      curveNote: 'Siemens gives tripping (opening) times on this chart, not clearing times.',
      tripTimeOnly: true,
      poles: [3, 4]
    };
  },
  etu5and8: (chart, endA) => ({
    label: chart.tripUnits,
    settings: {
      pickup: chart.ratingA, longTimeDelay: 10, shortTimePickup: 5 * chart.ratingA, shortTimeDelay: 0.15, shortTimeCurve: chart.shortTimeCurves[0],
      instantaneous: Math.min(10 * chart.ratingA, chart.instantaneousPickupA[1])
    },
    settingOptions: {
      pickup: dial(chart.overloadPickupA, 'A', 1), longTimeDelay: dial(chart.overloadDelayS, 's', 0.1),
      shortTimePickup: dial(chart.shortTimePickupA, 'A', 1), shortTimeDelay: dial(chart.shortTimeDelayS, 's', 0.01),
      ...(chart.shortTimeCurves.length > 1 && { shortTimeCurve: [{ value: 'Flat', label: 'Flat (I²t off)' }, { value: 'I2t', label: 'I²t on' }] }),
      instantaneous: dial(chart.instantaneousPickupA, 'A', 1)
    },
    tripModel: {
      endA,
      longTime: ELECTRONIC_LONG_TIME,
      shortTime: { ...ELECTRONIC_SHORT_TIME, flatUpper: 1.1, fastestS: 0.02 },
      instantaneous: { pickupBand: [0.9, 1.1], minimum: chart.fastestTrip, maximum: aboveChartFloor(chart.longestClearing) }
    },
    note: `The overload delay is the time at 6 × Ir${chart.shortTimeCurves.includes('I2t') ? '. With I²t, the short-time delay is the time at 8 × Ir' : ''}. Ground fault trips are not in this curve.`,
    basis: `${ELECTRONIC_BASIS} Short-time delay -0% to +10% (flat) or +30% (I2t), and at least +30 ms.`,
    poles: [3, 4]
  })
};

const round = (/** @type {number} */ value) => Number(value.toPrecision(5));

/** The part of a record that comes from the chart. @param {string} kind @param {any} chart @param {string} readOn @param {string[]} [dials] the dials of one trip unit */
function chartFields(kind, chart, readOn, dials) {
  const { highest480 } = RATINGS[chart.code.slice(0, 5)];
  const { settings, settingOptions, tripModel, note, basis, curveNote, tripTimeOnly } = KINDS[kind](chart, highest480 * 1000);
  const offered = Object.fromEntries(Object.entries(settingOptions).filter(([field]) => !dials || dials.includes(field)));
  const document = `Siemens tripping curve ${chart.code}`;
  const evidence = {
    document, revision: chart.revision, date: chart.approved, curveNumber: chart.drawing, page: chart.page ? String(chart.page) : null,
    representation: 'tolerance_band', currentUnit: 'A', timeUnit: 's', extractionMethod: EXTRACTION, extractionDate: readOn, sourceId: sourceId(kind, chart), reviewer: null
  };
  const { minCurve, maxCurve } = tripUnitBand({ settings, settingOptions: offered, tripModel });
  const points = (/** @type {any[]} */ curve) => curve.map(point => ({ current: round(point.current), time: round(point.time) }));
  return {
    settings, settingOptions: offered, tripModel,
    settingsNote: dials ? null : note,
    curveNote: curveNote ?? null, tripTimeOnly: tripTimeOnly ?? null,
    curve: points(maxCurve),
    curveProfiles: [
      { id: 'total_clearing', name: tripTimeOnly ? 'Maximum trip time' : 'Maximum clearing time', role: 'clearing', curve: points(maxCurve), curveEvidence: evidence },
      { id: 'minimum_trip', name: 'Minimum trip', role: 'melting', curve: points(minCurve), curveEvidence: evidence }
    ],
    curveEvidence: { ...evidence, scalingBasis: `${basis} The stored points are for the settings of this record. Above the end of the chart the last time is held to ${highest480} kA, the highest 480 V rating of the frame.` }
  };
}

const sourceId = (/** @type {string} */ kind, /** @type {any} */ chart) => `siemens_tcc_${chart.code.toLowerCase()}_${kind.toLowerCase()}`;

/** @param {string} kind @param {any} chart @param {string} readOn */
const sourceDocument = (kind, chart, readOn) => ({
  id: sourceId(kind, chart), sourceType: 'manufacturer', purposes: ['technical_data', 'curve_data'], publisher: 'Siemens',
  title: `Tripping curve ${chart.code} (${KINDS[kind](chart, 1).label})`, url: chart.url, documentNumber: chart.drawing, revision: chart.revision, date: chart.approved, accessedOn: readOn
});

/** @param {string} kind @param {any} chart @param {string} readOn */
function chartRecord(kind, chart, readOn) {
  const { frameA, lowest: [letter, ...lowest], highest480 } = RATINGS[chart.code.slice(0, 5)];
  const { label, poles } = KINDS[kind](chart, 1);
  const id = sourceId(kind, chart);
  const sourced = ['/type', '/vendor', '/series', '/tripUnitModel', '/region', '/standards', '/poles', '/ratedVoltageVac', '/continuousCurrentA', '/frameA', '/tripRatingA',
    '/interruptingRatings', '/settings', '/settingOptions', '/curve', '/curveProfiles', '/curveEvidence'];
  const unknown = ['/catalogNumber', '/lifecycleStatus', '/frequencyHz', '/ratedVoltageVdc', '/sensorA', '/makingCapacityKApeak', '/shortTimeWithstand', '/protectionSettings', '/curveValidation', '/openingTime'];
  return {
    id: `siemens_${chart.code.toLowerCase()}_${chart.ratingA}_${kind === 'thermalMagnetic' ? 'tm' : kind === 'etu350' ? 'etu350' : 'etu5_8'}`,
    type: 'breaker', subtype: 'molded_case_circuit_breaker', voltageClass: 'LV', vendor: 'Siemens', manufacturer: 'Siemens', series: chart.code.slice(0, 4),
    name: `Siemens ${chart.code} ${ampere(chart.ratingA)}A ${label}`,
    catalogNumber: null, tripUnitModel: label, lifecycleStatus: null, region: ['US'], standards: ['UL 489'], frequencyHz: [], poles,
    ratedVoltageVac: 600, ratedVoltageVdc: null, maximumVoltageVac: 600, continuousCurrentA: chart.ratingA, frameA, sensorA: null, tripRatingA: chart.ratingA,
    interruptRating: lowest[1],
    interruptingRatings: [240, 480, 600].map((voltageVac, i) => ({ voltageVac, currentKA: lowest[i], currentType: 'AC', ratingType: 'interrupting rating', standard: 'UL 489', basis: `Class ${letter}, the lowest on the chart. Higher classes go to ${highest480} kA at 480 V.`, sourceId: id })),
    makingCapacityKApeak: null, withstandRatingKA: null, withstandCycles: null, shortTimeWithstand: [],
    ...chartFields(kind, chart, readOn), protectionSettings: {},
    curveValidation: { spotChecks: [], notes: 'The band is computed from the readings of the chart and its printed tolerances. No independent check was made.' }, openingTime: null,
    sourceUrls: [chart.url], sourceDocuments: [sourceDocument(kind, chart, readOn)],
    fieldSources: Object.fromEntries(sourced.map(path => [path, [id]])),
    fieldStatus: { ...Object.fromEntries(sourced.map(path => [path, 'verified'])), ...Object.fromEntries(unknown.map(path => [path, 'not_found'])) },
    lastVerified: readOn,
    missingForProduction: ['exact order number with its interrupting class', 'independent engineering review'],
    researchStatus: 'candidate', libraryStatus: 'screening',
    review: { reviewer: null, reviewedOn: null, notes: 'Candidate only. Read from the maker\'s chart; no independent engineering review performed.' }
  };
}

/** The chart that the order number of a record belongs to. @param {any} readings @param {any} record */
export function chartOfOrderNumber(readings, record) {
  const [, code, letters, poles] = /^(3VA\d{4})-\d([A-Z]{2})(\d)/.exec(record.vendor === 'Siemens' ? record.catalogNumber || '' : '') || [];
  const unit = ORDER_CODES[letters];
  const chart = unit && readings[unit.kind].find((/** @type {any} */ item) => item.code === code);
  return chart && KINDS[unit.kind](chart, 1).poles.includes(Number(poles)) ? { ...unit, chart } : null;
}

/** @param {any} record @param {{ kind: string, chart: any, dials?: string[] }} match @param {string} readOn */
function withChart(record, { kind, chart, dials }, readOn) {
  const id = sourceId(kind, chart);
  const others = (/** @type {any[]} */ list, /** @type {(item: any) => boolean} */ isOurs) => (list || []).filter(item => !isOurs(item));
  const paths = ['/settings', '/settingOptions', '/curve', '/curveProfiles', '/curveEvidence'];
  return {
    ...record, ...chartFields(kind, chart, readOn, dials),
    curveFamily: `Siemens ${chart.code} ${KINDS[kind](chart, 1).label} characteristic`,
    curveValidation: { ...record.curveValidation, notes: 'The band is computed from the readings of the chart and its printed tolerances. No independent check was made.' },
    // The curve's own source comes first, where the app shows it.
    sourceUrls: [chart.url, ...others(record.sourceUrls, url => url === chart.url)],
    sourceDocuments: [...others(record.sourceDocuments, item => item.id === id), sourceDocument(kind, chart, readOn)],
    fieldSources: { ...record.fieldSources, ...Object.fromEntries(paths.map(path => [path, [id]])) },
    fieldStatus: { ...record.fieldStatus, ...Object.fromEntries(paths.map(path => [path, 'verified'])) },
    missingForProduction: others(record.missingForProduction, text => /curve points|setting ranges/.test(text))
  };
}

/** @param {any[]} devices @param {any} readings @returns {any[]} */
export function withSiemens3vaCurves(devices, readings) {
  const added = Object.keys(KINDS).flatMap(kind => readings[kind].map((/** @type {any} */ chart) => chartRecord(kind, chart, readings.readOn)));
  const ids = new Set(added.map(record => record.id));
  return [
    ...devices.filter(device => !ids.has(device.id)).map(device => {
      const match = chartOfOrderNumber(readings, device);
      return match ? withChart(device, match, readings.readOn) : device;
    }),
    ...added
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const readings = JSON.parse(fs.readFileSync(readingsUrl, 'utf8'));
  const devices = JSON.parse(fs.readFileSync(libraryUrl, 'utf8'));
  const result = withSiemens3vaCurves(devices, readings);
  fs.writeFileSync(libraryUrl, `${JSON.stringify(result, null, 2)}\n`);
  const linked = result.filter(device => chartOfOrderNumber(readings, device));
  console.log(`${result.length - devices.length} breakers added, ${linked.length} order numbers given a curve: ${linked.map(device => device.catalogNumber).join(', ')}`);
}
