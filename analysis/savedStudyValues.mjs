// @ts-check
/**
 * Values one page takes from another page's saved study: the fault level at a location from Short Circuit or
 * IEC 60909, and the solved network from Load Flow. Every reader goes through here, so a study that is
 * missing, out of date or incomplete gives a reason to show, never a number.
 */

import { governingFault } from './governingFault.mjs';
import { describeStudyChanges } from './studyChanges.mjs';

/** @typedef {{ usable: boolean, state: 'current' | 'missing' | 'stale' | 'incomplete', reason: string }} SavedStudyState */

const STUDY_NAMES = /** @type {Record<string, string>} */ ({
  shortCircuit: 'Short Circuit', iec60909: 'IEC 60909', loadFlow: 'Load Flow', arcFlash: 'Arc Flash', motorStart: 'Motor Start',
  batterySizing: 'Battery Sizing', demandSchedule: 'Demand Schedule', groundGrid: 'Ground Grid', voltageDropStudy: 'Voltage Drop',
  supportSpan: 'Support Span',
});
const FAULT_STUDIES = ['shortCircuit', 'iec60909'];
// Short Circuit and IEC 60909 save threePhaseKA. The other names are from imported and older results.
const FAULT_FIELDS = ['threePhaseKA', 'availableFaultKa', 'availableFaultKA', 'faultCurrentKA', 'faultKa', 'ikssKA', 'ikKA'];
const XR_FIELDS = ['asymXR', 'xrRatio', 'xOverR'];

/** @param {any} value */
const key = value => String(value ?? '').trim().toLowerCase();

/** @param {any} record @param {string[]} fields @returns {number | null} first positive number */
function firstPositive(record, fields) {
  for (const field of fields) {
    const number = Number(record?.[field]);
    if (record?.[field] !== null && record?.[field] !== '' && Number.isFinite(number) && number > 0) return number;
  }
  return null;
}

/**
 * Whether a saved study can be relied on now, and if not, why, in words for the page.
 * @param {string} studyKey
 * @param {any} studies
 * @param {Record<string, any>} [assessments] from getStudyAssessments()
 * @param {{ allowUnassessed?: boolean }} [options] accept a study that has no assessment (REST API and tests)
 * @returns {SavedStudyState}
 */
export function savedStudyState(studyKey, studies, assessments = {}, { allowUnassessed = false } = {}) {
  const name = STUDY_NAMES[studyKey] || studyKey;
  const study = studies?.[studyKey];
  if (!study || typeof study !== 'object' || !Object.keys(study).some(field => !field.startsWith('_'))) {
    return { usable: false, state: 'missing', reason: `No ${name} study is saved.` };
  }
  const assessment = assessments?.[studyKey];
  if (!assessment && allowUnassessed) return { usable: true, state: 'current', reason: '' };
  const validity = assessment?.validity?.state || assessment?.validity;
  if (assessment?.eligible === true && assessment.freshness === 'current' && validity === 'evaluated') {
    return { usable: true, state: 'current', reason: '' };
  }
  if (assessment?.freshness === 'current') {
    return { usable: false, state: 'incomplete', reason: `The saved ${name} study is incomplete, so its values are not used.` };
  }
  const { state, first, moreText } = describeStudyChanges(assessment || { present: true }, { limit: 1 });
  const why = [...first, moreText].filter(Boolean).join(' ');
  const what = state === 'stale' ? 'is out of date' : 'is not confirmed';
  return { usable: false, state: 'stale', reason: `The saved ${name} study ${what}, so its values are not used.${why ? ` ${why}` : ''}` };
}

/**
 * @typedef {{
 *   kA: number | null, earthKA: number | null, prefaultKV: number | null, supplyR: number | null, supplyX: number | null, highestKA: number | null, highestKind: string, xrRatio: number | null, supplyKva: number | null, supplyXr: number | null,
 *   supplyReason: string, withMotors: boolean, location: string, studyKey: string, studyName: string, reason: string
 * }} SavedFault
 * `earthKA` is the line-to-ground fault.
 * `highestKA` is the largest of the three-phase and earth faults, for whatever has to withstand the current; a
 * transformer secondary can see more to ground than between phases.
 * `kA` and `xrRatio` are as Short Circuit reports them, for a fault: running motors included (`withMotors`), cables cool.
 * `supplyR`, `supplyX`, `supplyKva` and `supplyXr` are for what a voltage does: the sources and the way from them alone,
 * with cables at running temperature. Where a study of this app doesn't hold them, `supplyReason` says what to do.
 */

/**
 * The three-phase fault level at a location of the project.
 * @param {any} studies
 * @param {any[]} locations component ids or equipment tags, the first one with a result is used
 * @param {{ assessments?: Record<string, any>, allowUnassessed?: boolean, name?: string }} [options] `name` is what people call the place, for the reason; without it the study's own tag or the first location is used
 * @returns {SavedFault}
 */
export function savedFaultAt(studies, locations, { assessments = {}, allowUnassessed = false, name = '' } = {}) {
  const wanted = (Array.isArray(locations) ? locations : [locations]).map(value => String(value ?? '').trim()).filter(Boolean);
  const nothing = { kA: null, earthKA: null, prefaultKV: null, supplyR: null, supplyX: null, highestKA: null, highestKind: '', xrRatio: null, supplyKva: null, supplyXr: null, supplyReason: '', withMotors: false, location: wanted[0] || '', studyKey: '', studyName: '', reason: '' };
  const states = FAULT_STUDIES.map(studyKey => ({ studyKey, ...savedStudyState(studyKey, studies, assessments, { allowUnassessed }) }));
  const usable = states.filter(state => state.usable);
  const act = 'Run Short Circuit, or enter the available fault current.';
  if (!usable.length) return { ...nothing, reason: `${(states.find(state => state.state !== 'missing') || states[0]).reason} ${act}` };

  let known = name;
  for (const { studyKey } of usable) {
    const study = studies[studyKey];
    /** @type {Array<[string, any]>} */
    const rows = [
      ...Object.entries(study),
      ...[study.buses, study.results].flatMap(list => (Array.isArray(list) ? list.map(row => /** @type {[string, any]} */ (['', row])) : [])),
    ].filter(([id, row]) => !id.startsWith('_') && row && typeof row === 'object');
    for (const location of wanted) {
      const match = rows.find(([id, row]) => [id, row.equipmentTag, row.id, row.tag, row.label].some(name => key(name) === key(location)));
      const kA = match ? firstPositive(match[1], FAULT_FIELDS) : null;
      const tag = String(match?.[1].equipmentTag || location);
      if (match) known ||= tag;
      if (!match || kA === null) continue;
      const governing = governingFault(match[1]);
      return { ...nothing, kA, earthKA: firstPositive(match[1], ['lineToGroundKA', 'ik1KA']), prefaultKV: firstPositive(match[1], ['prefaultKV']), highestKA: Math.max(kA, governing?.kA ?? 0), highestKind: governing?.kind ?? '', xrRatio: firstPositive(match[1], XR_FIELDS), ...supplyLevel(match[1], STUDY_NAMES[studyKey], tag), location: tag, studyKey, studyName: STUDY_NAMES[studyKey] };
    }
    // One figure for the whole project, as an imported result can hold.
    const kA = firstPositive(study, FAULT_FIELDS);
    if (kA !== null) return { ...nothing, kA, highestKA: kA, xrRatio: firstPositive(study, XR_FIELDS), location: '', studyKey, studyName: STUDY_NAMES[studyKey] };
  }
  const where = wanted.length ? `at ${known || wanted[0]}` : 'for this location';
  return { ...nothing, reason: `The ${STUDY_NAMES[usable[0].studyKey]} study has no fault current ${where}. Check that it is on the One-Line, or enter the available fault current.` };
}

/**
 * What stands behind the voltage at a location: V² / |Z| of the supply that the study saves with its cables at running
 * temperature. The impedance of the fault itself is not used in its place, because its cool cables hide part of a dip.
 * A result that doesn't say how it was worked out, such as an imported one, gives its reported level only.
 * @param {any} row @param {string} studyName @param {string} location
 */
function supplyLevel(row, studyName, location) {
  const impedance = row?.provenance?.impedance;
  const known = { withMotors: Boolean(impedance?.network?.motors) };
  if (!impedance) return known;
  const r = Number(impedance.supply?.r);
  const x = Number(impedance.supply?.x);
  const size = Math.hypot(r, x);
  if (!(size > 0)) {
    return { ...known, supplyReason: impedance.supply === null
      ? `The ${studyName} study has no supply impedance at ${location}.`
      : `The saved ${studyName} study is out of date, so its supply impedance is not used. It was saved before the study worked that out with cables at running temperature. Run ${studyName} again.` };
  }
  const kV = Number(row?.prefaultKV);
  return { ...known, supplyR: r, supplyX: x, supplyKva: kV > 0 ? (kV * kV * 1000) / size : null, supplyXr: r > 0 && x > 0 ? x / r : null };
}

/**
 * The saved Load Flow result when it can be relied on now.
 * @param {any} studies
 * @param {Record<string, any>} [assessments]
 * @returns {{ result: any, reason: string }}
 */
export function savedLoadFlow(studies, assessments = {}) {
  const state = savedStudyState('loadFlow', studies, assessments);
  if (!state.usable) return { result: null, reason: state.reason };
  if (studies.loadFlow.converged !== true) return { result: null, reason: 'The saved Load Flow study did not converge, so its values are not used.' };
  return { result: studies.loadFlow, reason: '' };
}

/**
 * A saved study of any kind when it can be relied on now, or the reason why not.
 * @param {string} studyKey @param {any} studies @param {Record<string, any>} [assessments] @param {{ allowUnassessed?: boolean }} [options]
 * @returns {{ result: any, name: string, reason: string }}
 */
export function savedStudyResult(studyKey, studies, assessments = {}, options = {}) {
  const state = savedStudyState(studyKey, studies, assessments, options);
  return { result: state.usable ? studies[studyKey] : null, name: STUDY_NAMES[studyKey] || studyKey, reason: state.reason };
}
