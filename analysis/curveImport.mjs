// @ts-check
// Turns manufacturer curve tables plus a hand-written manifest into a governed research-candidate batch
// (purpose "protective_device_research_candidates") for the existing review and promotion workflow.
//
// What it does: reads the published points exactly (no reduction), converts units, records where every
// point came from, runs automated spot checks against the bounded curve evaluator, and fills the
// provenance fields it can prove from the manifest. What it never does: invent a value, mark a field
// verified without a source document, or set any review state. Every record leaves as
// `researchStatus: "candidate"` and `libraryStatus: "screening"`, with the reviewer fields empty, and
// "independent engineering review" always listed as missing. See docs/protective-device-curve-import.md.

import { evaluateTimeCurrentCurve } from './timeCurrentCurve.mjs';
import { RESEARCH_STATUS_PATHS, getProtectiveDeviceProductionMissing } from './protectiveDeviceValidation.mjs';

/**
 * @typedef {{ level: 'error' | 'warning', path: string, message: string }} ImportIssue
 * @typedef {{ current: number, time: number, ref: string }} RawPoint
 * @typedef {(request: { device: any, profile: any, table: any }) => { points: RawPoint[], errors: string[], range?: string }} ProfileReader
 */

const CURRENT_UNITS = Object.freeze({ A: 1, kA: 1000, mA: 0.001 });
const TIME_UNITS = Object.freeze({ s: 1, ms: 0.001, min: 60, h: 3600 });
/** Fields only a human review can set: a manifest that tries to set them is rejected. */
const REVIEW_OWNED = Object.freeze(['researchStatus', 'libraryStatus', 'review', 'lastVerified', 'missingForProduction']);
const REQUIRED_EVIDENCE = Object.freeze(['document', 'date', 'curveNumber', 'page', 'representation', 'extractionMethod', 'sourceId']);
const SPOT_CHECK_TOLERANCE = 1e-9;

const isObject = (/** @type {unknown} */ value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * @param {any} base
 * @param {any} overlay
 * @returns {any}
 */
function merge(base, overlay) {
  if (!isObject(base) || !isObject(overlay)) return overlay === undefined ? base : structuredClone(overlay);
  const out = { ...structuredClone(base) };
  for (const [key, value] of Object.entries(overlay)) out[key] = isObject(value) && isObject(out[key]) ? merge(out[key], value) : structuredClone(value);
  return out;
}

/** A record with every research field present and empty, as docs/protective-device-research-template.json. */
function emptyRecord() {
  return {
    id: null, type: 'fuse', subtype: null, voltageClass: null, vendor: null, manufacturer: null, series: null, name: null,
    catalogNumber: null, tripUnitModel: null, lifecycleStatus: 'unknown', region: ['US'], standards: [], frequencyHz: [60], poles: [],
    ratedVoltageVac: null, ratedVoltageVdc: null, maximumVoltageVac: null, continuousCurrentA: null, frameA: null, sensorA: null,
    tripRatingA: null, interruptRating: null, interruptingRatings: [], makingCapacityKApeak: null, withstandRatingKA: null,
    withstandCycles: null, shortTimeWithstand: [], installationRequirement: null, settings: {}, settingOptions: {}, protectionSettings: {},
    curve: null, curveProfiles: [], curveEvidence: null, curveValidation: { spotChecks: [], notes: null }, curveReduction: null,
    tolerance: null, letThrough: null, openingTime: null, formula: null, iec60255: null, curveFamily: null, groundFault: null,
    sensorType: null, nec230_95: null, zoneType: null, harmonicRestraint: null, sourceUrls: [], sourceDocuments: [], fieldSources: {},
    fieldStatus: Object.fromEntries(RESEARCH_STATUS_PATHS.map(path => [path, 'not_found'])), lastVerified: null,
    missingForProduction: [], researchStatus: 'candidate', libraryStatus: 'screening', review: { reviewer: null, reviewedOn: null, notes: null }
  };
}

/**
 * @param {RawPoint[]} points
 * @param {number} currentFactor
 * @param {number} timeFactor
 */
const convert = (points, currentFactor, timeFactor) => points.map(point => ({ current: point.current * currentFactor, time: point.time * timeFactor }));

/**
 * Spot checks: the first, middle and last source point, evaluated by the same bounded evaluator the
 * application uses, on the boundary the profile is used for. At a duplicate current the boundary decides
 * which time is expected (lower: the shortest, upper: the longest), as the governance document says.
 *
 * @param {string} profileId
 * @param {string} sourceId
 * @param {Array<{ current: number, time: number }>} curve
 * @param {'lower' | 'upper'} boundary
 */
function spotChecks(profileId, sourceId, curve, boundary) {
  const indices = [...new Set([0, Math.floor((curve.length - 1) / 2), curve.length - 1])];
  return indices.map(index => {
    const { current } = curve[index];
    const same = curve.filter(point => point.current === current).map(point => point.time);
    const expectedTime = boundary === 'upper' ? Math.max(...same) : Math.min(...same);
    const actual = evaluateTimeCurrentCurve(curve, current, { boundary }).time;
    const actualTime = actual === null ? null : actual;
    const relativeError = actualTime === null ? Infinity : Math.abs(actualTime - expectedTime) / expectedTime;
    return { profileId, current, expectedTime, actualTime, relativeError, sourceId };
  });
}

/**
 * @param {any} manifest
 * @param {ProfileReader} readProfile
 * @returns {{ ok: boolean, batch: any | null, issues: ImportIssue[], devices: Array<{ id: string, profiles: Array<{ id: string, points: number, maxSpotCheckError: number }>, missingForProduction: string[] }> }}
 */
export function buildCandidateBatch(manifest, readProfile) {
  /** @type {ImportIssue[]} */
  const issues = [];
  const error = (/** @type {string} */ path, /** @type {string} */ message) => issues.push({ level: 'error', path, message });
  const warn = (/** @type {string} */ path, /** @type {string} */ message) => issues.push({ level: 'warning', path, message });
  const failed = () => ({ ok: false, batch: null, issues, devices: [] });

  if (!isObject(manifest) || manifest.schemaVersion !== 1 || manifest.purpose !== 'protective_device_curve_import') {
    error('/', 'The manifest must use schemaVersion 1 and purpose "protective_device_curve_import".');
    return failed();
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(manifest.researchedOn || ''))) error('/researchedOn', 'researchedOn must be a YYYY-MM-DD date.');
  const sources = Array.isArray(manifest.sourceDocuments) ? manifest.sourceDocuments : [];
  if (!sources.length) error('/sourceDocuments', 'List the source documents (manufacturer curve publications) the points come from.');
  const sourceIds = new Set(sources.map((/** @type {any} */ source) => source?.id));
  const devices = Array.isArray(manifest.devices) ? manifest.devices : [];
  if (!devices.length) error('/devices', 'The manifest lists no devices.');
  if (issues.some(item => item.level === 'error')) return failed();

  for (const section of ['common', ...devices.map((/** @type {any} */ _, /** @type {number} */ index) => `devices/${index}`)]) {
    const holder = section === 'common' ? manifest.common : devices[Number(section.split('/')[1])];
    for (const key of REVIEW_OWNED) {
      if (isObject(holder) && key in holder) error(`/${section}/${key}`, `${key} is set only by a qualified human review, never by the importer.`);
    }
  }

  /** @type {any[]} */
  const records = [];
  /** @type {Array<{ id: string, profiles: Array<{ id: string, points: number, maxSpotCheckError: number }>, missingForProduction: string[] }>} */
  const summary = [];
  const seenIds = new Set();
  devices.forEach((/** @type {any} */ device, /** @type {number} */ deviceIndex) => {
    const at = `/devices/${deviceIndex}`;
    if (!isObject(device) || !device.id) { error(at, 'Each device needs an id.'); return; }
    if (seenIds.has(device.id)) error(`${at}/id`, `Duplicate device id ${device.id}.`);
    seenIds.add(device.id);
    const { profiles: profileSpecs = [], ...deviceFields } = device;
    /** @type {any} */
    const record = merge(merge(emptyRecord(), manifest.common || {}), deviceFields);
    // sourceDocuments is filled in below with only the documents this record actually uses.
    record.fieldSources = merge(manifest.common?.fieldSources || {}, deviceFields.fieldSources || {});

    if (!Array.isArray(profileSpecs) || !profileSpecs.length) error(`${at}/profiles`, 'Each device needs at least one curve profile.');
    /** @type {Array<{ id: string, points: number, maxSpotCheckError: number }>} */
    const profileSummary = [];
    const checks = [];
    const profileIds = new Set();
    /** @type {any[]} */
    const curveProfiles = [];
    (Array.isArray(profileSpecs) ? profileSpecs : []).forEach((/** @type {any} */ profile, /** @type {number} */ profileIndex) => {
      const pat = `${at}/profiles/${profileIndex}`;
      if (!profile?.id) { error(pat, 'Each profile needs an id.'); return; }
      if (profileIds.has(profile.id)) error(`${pat}/id`, `Duplicate profile id ${profile.id} on ${device.id}.`);
      profileIds.add(profile.id);
      const table = manifest.tables?.[profile.table];
      if (!table) { error(`${pat}/table`, `Profile ${profile.id} names the table "${profile.table}", which is not in the manifest.`); return; }
      const evidence = profile.evidence || {};
      for (const key of REQUIRED_EVIDENCE) if (!String(evidence[key] ?? '').trim()) error(`${pat}/evidence/${key}`, `Profile ${profile.id} needs evidence.${key} (the source of these points).`);
      if (evidence.sourceId && !sourceIds.has(evidence.sourceId)) error(`${pat}/evidence/sourceId`, `evidence.sourceId "${evidence.sourceId}" is not one of the manifest's source documents.`);
      const boundary = profile.operationalBoundary === 'upper' ? 'upper' : 'lower';
      if (!['upper', 'lower'].includes(profile.operationalBoundary)) error(`${pat}/operationalBoundary`, `Profile ${profile.id} must say whether it is the "lower" or "upper" operational boundary.`);

      const currentUnit = profile.currentUnit || table.currentUnit || 'A';
      const timeUnit = profile.timeUnit || table.timeUnit || 's';
      const currentFactor = /** @type {Record<string, number>} */ (CURRENT_UNITS)[currentUnit];
      const timeFactor = /** @type {Record<string, number>} */ (TIME_UNITS)[timeUnit];
      if (!currentFactor) error(`${pat}/currentUnit`, `Unknown current unit "${currentUnit}" (use A, kA or mA).`);
      if (!timeFactor) error(`${pat}/timeUnit`, `Unknown time unit "${timeUnit}" (use s, ms, min or h).`);
      if (!currentFactor || !timeFactor) return;

      const read = readProfile({ device, profile, table });
      // A badly laid-out range makes every cell fail; show the first few and count the rest.
      read.errors.slice(0, 5).forEach(message => error(pat, `${profile.id}: ${message}`));
      if (read.errors.length > 5) error(pat, `${profile.id}: ...and ${read.errors.length - 5} more cells that are not numbers.`);
      if (read.errors.length) return;
      if (read.points.length < 2) { error(pat, `${profile.id}: a curve needs at least two points (found ${read.points.length}).`); return; }
      const curve = convert(read.points, currentFactor, timeFactor);
      curve.forEach((point, index) => {
        if (!(point.current > 0) || !(point.time > 0)) error(pat, `${profile.id}: point ${index + 1} (${read.points[index].ref}) must have a positive current and time.`);
      });
      if (curve.some((point, index) => index > 0 && point.current < curve[index - 1].current)) {
        warn(pat, `${profile.id}: source order is not ascending in current; points are kept in source order and the evaluator sorts them.`);
      }
      const profileChecks = spotChecks(profile.id, evidence.sourceId, curve, boundary);
      profileChecks.forEach(check => { if (!(check.relativeError <= SPOT_CHECK_TOLERANCE)) error(pat, `${profile.id}: spot check at ${check.current} A returned ${check.actualTime} s, expected ${check.expectedTime} s.`); });
      checks.push(...profileChecks);
      const converted = [];
      if (currentFactor !== 1) converted.push(`current from ${currentUnit} to A (x${currentFactor})`);
      if (timeFactor !== 1) converted.push(`time from ${timeUnit} to s (x${timeFactor})`);
      curveProfiles.push({
        id: profile.id,
        name: profile.name || profile.id,
        role: profile.role || null,
        curve,
        curveEvidence: {
          document: evidence.document,
          date: evidence.date,
          curveNumber: evidence.curveNumber,
          page: evidence.page,
          representation: evidence.representation,
          currentUnit: 'A',
          timeUnit: 's',
          frequencyHz: evidence.frequencyHz ?? null,
          referenceAmbientC: evidence.referenceAmbientC ?? null,
          scalingBasis: `${evidence.scalingBasis || (converted.length ? `Converted ${converted.join(' and ')}.` : 'No scaling.')} Every source point is kept in source order; no curve reduction.`,
          extractionMethod: evidence.extractionMethod,
          extractionDate: manifest.researchedOn,
          sourceId: evidence.sourceId,
          reviewer: null
        },
        settings: {
          ...(record.settings || {}),
          sourceRange: read.range || read.points[0].ref,
          sourcePointCount: curve.length,
          operationalBoundary: boundary,
          duplicateCurrentPolicy: boundary === 'upper' ? 'select longest time' : 'select shortest time'
        }
      });
      profileSummary.push({ id: profile.id, points: curve.length, maxSpotCheckError: Math.max(...profileChecks.map(check => check.relativeError)) });
    });

    // Record-level evidence is only a summary of the profiles' own evidence.
    const unique = (/** @type {string} */ key) => [...new Set(curveProfiles.map(profile => String(profile.curveEvidence[key] ?? '')).filter(Boolean))];
    record.curve = null;
    record.curveProfiles = curveProfiles;
    record.curveEvidence = curveProfiles.length ? {
      document: unique('document').join(' / '),
      date: unique('date').join(' / '),
      curveNumber: unique('curveNumber').join(' / '),
      page: unique('page').join(' / '),
      representation: curveProfiles.length > 1 ? 'tolerance_band' : curveProfiles[0].curveEvidence.representation,
      currentUnit: 'A',
      timeUnit: 's',
      frequencyHz: null,
      referenceAmbientC: curveProfiles.find(profile => profile.curveEvidence.referenceAmbientC !== null)?.curveEvidence.referenceAmbientC ?? null,
      scalingBasis: unique('scalingBasis').join(' '),
      extractionMethod: unique('extractionMethod').join('; '),
      extractionDate: manifest.researchedOn,
      sourceId: curveProfiles.at(-1)?.curveEvidence.sourceId ?? null,
      reviewer: null
    } : null;
    record.curveValidation = {
      spotChecks: checks,
      notes: `${checks.length} automated source-point checks (first, middle and last point of each profile) against the bounded curve evaluator. These are extraction and software checks, not independent engineering review.`
    };
    record.curveReduction = curveProfiles.length ? {
      method: 'none_full_source_geometry',
      interpolation: 'bounded log-current/log-time; extrapolation rejected',
      profiles: Object.fromEntries(curveProfiles.map(profile => [profile.id, { sourcePoints: profile.curve.length, retainedPoints: profile.curve.length }]))
    } : null;
    if (isObject(record.tolerance) && Array.isArray(record.tolerance.profileSemantics)) {
      record.tolerance.profileSemantics.forEach((/** @type {any} */ entry, /** @type {number} */ index) => {
        if (!profileIds.has(entry?.profileId)) error(`${at}/tolerance/profileSemantics/${index}`, `Tolerance entry names profile "${entry?.profileId}", which this device does not have.`);
      });
    }

    // Provenance: a path is "verified" or "derived" only when the manifest gives it a source document.
    const profileSourceIds = [...new Set(curveProfiles.map(profile => profile.curveEvidence.sourceId))];
    for (const path of ['/curveProfiles', '/curveEvidence', '/curveValidation']) {
      record.fieldSources[path] = profileSourceIds;
      record.fieldStatus[path] = curveProfiles.length ? 'verified' : 'not_found';
    }
    record.fieldStatus['/curve'] = curveProfiles.length ? 'not_applicable' : 'not_found';
    for (const [path, status] of Object.entries(record.fieldStatus)) {
      if (status !== 'verified' && status !== 'derived') continue;
      const ids = record.fieldSources[path];
      if (!Array.isArray(ids) || !ids.length) error(`${at}/fieldStatus${path}`, `${path} is marked ${status} but has no source document in fieldSources.`);
      else ids.filter((/** @type {string} */ id) => !sourceIds.has(id)).forEach((/** @type {string} */ id) => error(`${at}/fieldSources${path}`, `${path} cites "${id}", which is not one of the manifest's source documents.`));
    }
    // A record lists only the source documents it cites: in a field source, a profile's evidence, a
    // tolerance entry, or a `sourceDocumentIds` list on the device.
    const used = new Set([
      ...Object.values(record.fieldSources).flat(),
      ...curveProfiles.map(profile => profile.curveEvidence.sourceId),
      ...(Array.isArray(record.tolerance?.profileSemantics) ? record.tolerance.profileSemantics.map((/** @type {any} */ entry) => entry?.sourceId) : []),
      ...(Array.isArray(device.sourceDocumentIds) ? device.sourceDocumentIds : [])
    ].filter(Boolean));
    record.sourceDocuments = structuredClone(sources.filter((/** @type {any} */ source) => used.has(source?.id)));
    record.sourceUrls = record.sourceDocuments.map((/** @type {any} */ source) => source?.url).filter(Boolean);
    delete record.sourceDocumentIds;
    record.lastVerified = manifest.researchedOn;
    record.review = { reviewer: null, reviewedOn: null, notes: record.review?.notes ?? 'Candidate for qualified human review. Automated checks are not independent engineering review.' };
    const missing = new Set(getProtectiveDeviceProductionMissing(record));
    missing.add('independent engineering review');
    record.missingForProduction = [...missing];
    records.push(record);
    summary.push({ id: String(device.id), profiles: profileSummary, missingForProduction: record.missingForProduction });
  });

  const ok = !issues.some(item => item.level === 'error');
  return {
    ok,
    issues,
    devices: summary,
    batch: ok ? { schemaVersion: 1, purpose: 'protective_device_research_candidates', researchedOn: manifest.researchedOn, scope: manifest.scope || 'Curve import', records } : null
  };
}
