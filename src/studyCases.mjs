// @ts-check
/**
 * Named cases of a study, such as GEN-1 and GEN-2.
 *
 * `studyResults[studyKey]`, its provenance, its review and the page's own
 * settings always belong to the active case, so everything that reads a study
 * goes on working. What the other cases hold is kept here, in the project
 * setting `studyCases`. A study with one case has no record: it reads as
 * "Case 1".
 *
 * The cases belong to a page, not to one study key: Harmonics saves three
 * results from one set of inputs, and they switch together. The set is named
 * after the page's first study key.
 *
 * This module changes plain objects only. dataStore.mjs stores them and
 * src/studyCaseStore.mjs is what pages use.
 */
import { STUDY_ROUTE_METADATA } from './components/studyLifecycleMetadata.js';

export const STUDY_CASES_VERSION = 1;
export const FIRST_CASE = Object.freeze({ id: 'case-1', name: 'Case 1', note: '' });
export const CASE_NAME_MAX_LENGTH = 60;

/** @typedef {{key: string, value: string|boolean|number, linked?: boolean}} CaseField */
/** @typedef {{fields: CaseField[], changedStudies: string[], savedAt: string}} CaseInputs What was typed on the page. `changedStudies`: those whose result belongs to earlier inputs. */
/** @typedef {{studies: Object<string, any>, provenance: Object<string, any>, approvals: Object<string, any>, settings: Object<string, any>}} StudyState */
/** @typedef {{id: string, name: string, note: string, createdAt?: string, inputs?: CaseInputs, held?: StudyState}} StudyCase `held` is what an inactive case keeps. */
/** @typedef {{active: string, cases: StudyCase[]}} CaseSet */
/** @typedef {{id: string, href: string, label: string, studyKeys: readonly string[], settings: readonly string[], keepsFields: boolean, kind: 'case'|'condition'}} CaseSetDefinition */

// Pages that can't read back everything typed from their own result. Their fields are kept with it, also for a study with one case.
const RESULT_LACKS_INPUTS = new Set(['motorStart.html', 'probabilisticloadflow.html', 'dcshortcircuit.html', 'generatorsizing.html']);
// Studies that already cover the whole network or hold a list of their own: a case there is an operating condition.
const WHOLE_NETWORK_PAGES = new Set([
  'loadFlow.html', 'voltagedropstudy.html', 'shortCircuit.html', 'iec60909.html', 'arcFlash.html', 'contingency.html',
  'motorStart.html', 'reliability.html', 'quasidynamic.html', 'probabilisticloadflow.html', 'harmonics.html', 'heattracesizing.html'
]);
// The TCC page saves its device-duty findings by itself, for every device. They are not a study the user runs.
const NO_CASES = new Set(['tcc.html']);
// Conduit Bend Schedule saves a result, but has no entry in the lifecycle registry.
const MORE_PAGES = [{ href: 'conduitbend.html', label: 'Conduit Bend Schedule', resultKeys: ['conduitBendSchedule'] }];
// Project settings in which a page keeps its inputs. They belong to the active case, as its result does.
const PAGE_SETTINGS = {
  cathodicProtection: ['cathodicProtectionDraft'],
  cyberCompliance: ['cyberComplianceAssets'],
  reliability: ['reliabilityInputs']
};

/** @type {{href: string, label: string, resultKeys: readonly string[]}[]} */
const PAGES = [.../** @type {any} */ (STUDY_ROUTE_METADATA), ...MORE_PAGES];

/** @type {readonly CaseSetDefinition[]} */
export const CASE_SETS = Object.freeze(PAGES
  .filter(route => route.resultKeys.length && !NO_CASES.has(route.href))
  .map(({ href, label, resultKeys }) => Object.freeze({
    id: resultKeys[0],
    href,
    label,
    studyKeys: Object.freeze([...resultKeys]),
    settings: Object.freeze([...(PAGE_SETTINGS[resultKeys[0]] || [])]),
    keepsFields: RESULT_LACKS_INPUTS.has(href),
    kind: /** @type {'case'|'condition'} */ (WHOLE_NETWORK_PAGES.has(href) ? 'condition' : 'case')
  })));

/** @param {string} studyKey @returns {CaseSetDefinition|null} */
export const caseSetForStudy = studyKey => CASE_SETS.find(set => set.studyKeys.includes(studyKey)) || null;

// The studies of a page that saves more than one.
const STUDY_NAMES = {
  cableThermalDetailed: 'IEC 60287 Detailed Cable Model',
  harmonicNetwork: 'Harmonics, Network',
  harmonicScan: 'Harmonics, Frequency Scan',
  heatTraceSizingCircuits: 'Heat Trace Circuits'
};

/** @param {string} studyKey @returns {string} */
export const studyName = studyKey => STUDY_NAMES[studyKey] || caseSetForStudy(studyKey)?.label || studyKey;

/** @param {string} href @returns {CaseSetDefinition|null} */
export function caseSetForPage(href) {
  const name = String(href || '').split('/').pop()?.toLowerCase();
  return CASE_SETS.find(set => set.href.toLowerCase() === name) || null;
}

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = value => (typeof value === 'string' ? value : '');
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** @returns {StudyState} */
const emptyState = () => ({ studies: {}, provenance: {}, approvals: {}, settings: {} });

/** @returns {StudyState} */
function readHeld(value) {
  const held = isRecord(value) ? value : {};
  return {
    studies: isRecord(held.studies) ? held.studies : {},
    provenance: isRecord(held.provenance) ? held.provenance : {},
    approvals: isRecord(held.approvals) ? held.approvals : {},
    settings: isRecord(held.settings) ? held.settings : {}
  };
}

/**
 * The cases of one set, whatever the project holds. A project saved before
 * cases existed, or a damaged record, has the one case it always had.
 * @param {any} store The project's `studyCases` setting.
 * @param {string} setId
 * @returns {CaseSet}
 */
export function readCaseSet(store, setId) {
  const saved = isRecord(store?.sets) ? store.sets[setId] : null;
  const seen = new Set();
  const cases = (Array.isArray(saved?.cases) ? saved.cases : [])
    .filter(entry => isRecord(entry) && text(entry.id) && !seen.has(entry.id) && seen.add(entry.id))
    .map((entry, index) => ({ ...entry, name: text(entry.name).trim() || `Case ${index + 1}`, note: text(entry.note) }));
  if (!cases.length) return { active: FIRST_CASE.id, cases: [{ ...FIRST_CASE }] };
  const active = cases.some(entry => entry.id === saved.active)
    ? saved.active
    : (cases.find(entry => !entry.held) || cases[0]).id;
  return { active, cases };
}

/** Whether the user made cases of this study: more than one, or one with a name or a note of its own. */
export const isNamedSet = ({ cases }) => cases.length > 1 || cases[0].id !== FIRST_CASE.id
  || cases[0].name !== FIRST_CASE.name || Boolean(cases[0].note);

/** One unnamed case with nothing kept for it: what every study has, so there is nothing to store. */
const isPlain = set => !isNamedSet(set) && !set.cases[0].inputs;

/** @returns {any} the `studyCases` setting with this set replaced. Records this version can't read are left as they are. */
export function writeCaseSet(store, setId, set) {
  const sets = { ...(isRecord(store?.sets) ? store.sets : {}) };
  if (isPlain(set)) delete sets[setId];
  else sets[setId] = { ...(isRecord(sets[setId]) ? sets[setId] : {}), active: set.active, cases: set.cases };
  return { ...(isRecord(store) ? store : {}), version: Math.max(STUDY_CASES_VERSION, Number(store?.version) || 0), sets };
}

/** The provenance of every run kept in a case that is not the active one, so that the rows it ran on stay stored. @param {any} store @returns {any[]} */
export const heldCaseProvenance = store => Object.values(isRecord(store?.sets) ? store.sets : {})
  .flatMap(set => (Array.isArray(set?.cases) ? set.cases : []))
  .flatMap(entry => Object.values(readHeld(entry?.held).provenance));

/** @param {any} store @param {string} setId Whether the project keeps a record of this set's cases. */
export const hasCaseRecord = (store, setId) => Array.isArray(store?.sets?.[setId]?.cases) && store.sets[setId].cases.length > 0;

/** What the active case holds now, taken out of the project's live values. @returns {StudyState} */
export function takeCaseState(live, definition) {
  const pick = (source, keys) => Object.fromEntries(keys
    .filter(key => isRecord(source) && has(source, key) && source[key] !== undefined && source[key] !== null)
    .map(key => [key, source[key]]));
  return {
    studies: pick(live.studies, definition.studyKeys),
    provenance: pick(live.provenance, definition.studyKeys),
    approvals: pick(live.approvals, definition.studyKeys),
    settings: pick(live.settings, definition.settings)
  };
}

/** The project's live values with this set's own replaced by those of another case. @returns {StudyState} */
export function putCaseState(live, definition, held) {
  const swap = (source, keys, next) => {
    const copy = { ...(isRecord(source) ? source : {}) };
    keys.forEach(key => {
      if (has(next, key)) copy[key] = next[key];
      else delete copy[key];
    });
    return copy;
  };
  const state = readHeld(held);
  return {
    studies: swap(live.studies, definition.studyKeys, state.studies),
    provenance: swap(live.provenance, definition.studyKeys, state.provenance),
    approvals: swap(live.approvals, definition.studyKeys, state.approvals),
    settings: swap(live.settings, definition.settings, state.settings)
  };
}

/** @returns {string} '' when the name can be used, or why not. */
export function caseNameProblem(set, name, exceptId = '') {
  const wanted = String(name || '').trim();
  if (!wanted) return 'Enter a name for the case.';
  if (wanted.length > CASE_NAME_MAX_LENGTH) return `Use ${CASE_NAME_MAX_LENGTH} characters or fewer.`;
  const taken = set.cases.some(entry => entry.id !== exceptId && entry.name.toLowerCase() === wanted.toLowerCase());
  return taken ? `This study already has a case named "${wanted}".` : '';
}

/** @param {CaseSet} set @returns {string} a name nobody uses yet: "Case 3", or "GEN-1 copy". */
export function suggestCaseName(set, copyOf = '') {
  const free = name => !caseNameProblem(set, name);
  if (copyOf) {
    const base = copyOf.slice(0, CASE_NAME_MAX_LENGTH - 8);
    for (let number = 1; ; number += 1) {
      const name = number === 1 ? `${base} copy` : `${base} copy ${number}`;
      if (free(name)) return name;
    }
  }
  for (let number = set.cases.length + 1; ; number += 1) if (free(`Case ${number}`)) return `Case ${number}`;
}

const newCaseId = () => `case-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** @param {StudyCase} entry @returns {StudyCase} */
function withoutHeld({ held, ...entry }) {
  return entry;
}

/** Put the shown case away: it keeps its result, its review and what is typed on the page. */
function parkActive(set, live, definition, inputs) {
  return set.cases.map(entry => (entry.id === set.active
    ? { ...withoutHeld(entry), ...(inputs ? { inputs } : {}), held: takeCaseState(live, definition) }
    : entry));
}

/** @typedef {{set: CaseSet, live: StudyState}} CaseChange */

/**
 * Add a case and show it. A copy starts with the shown case's inputs and
 * result; the review stays with the case that was reviewed.
 * @param {CaseSet} set
 * @param {StudyState} live
 * @param {CaseSetDefinition} definition
 * @param {{name: string, note?: string, copy?: boolean, inputs?: CaseInputs|null, createdAt?: string, id?: string}} options
 *   `inputs` is what is typed on the page now.
 * @returns {CaseChange}
 */
export function addCase(set, live, definition, { name, note = '', copy = false, inputs = null, createdAt = new Date().toISOString(), id = newCaseId() }) {
  const problem = caseNameProblem(set, name);
  if (problem) throw new Error(problem);
  const shown = takeCaseState(live, definition);
  /** @type {StudyCase} */
  const added = { id, name: name.trim(), note: note.trim(), createdAt, ...(copy && inputs ? { inputs } : {}) };
  const position = set.cases.findIndex(entry => entry.id === set.active) + 1;
  const cases = parkActive(set, live, definition, inputs);
  cases.splice(copy ? position : cases.length, 0, added);
  return {
    set: { active: id, cases },
    live: putCaseState(live, definition, copy ? { ...shown, approvals: {} } : emptyState())
  };
}

/**
 * Show another case.
 * @param {CaseSet} set @param {StudyState} live @param {CaseSetDefinition} definition @param {string} caseId
 * @param {CaseInputs|null} [inputs] What is typed on the page now.
 * @returns {CaseChange}
 */
export function switchCase(set, live, definition, caseId, inputs = null) {
  const target = set.cases.find(entry => entry.id === caseId);
  if (!target) throw new Error('This case is no longer in the project.');
  if (caseId === set.active) return { set, live };
  return {
    set: { active: caseId, cases: parkActive(set, live, definition, inputs).map(entry => (entry.id === caseId ? withoutHeld(entry) : entry)) },
    live: putCaseState(live, definition, target.held)
  };
}

/** Delete a case with its result. When it was the one shown, its neighbour is shown. @returns {CaseChange} */
export function deleteCase(set, live, definition, caseId) {
  const index = set.cases.findIndex(entry => entry.id === caseId);
  if (index < 0) throw new Error('This case is no longer in the project.');
  if (set.cases.length === 1) throw new Error('A study keeps at least one case.');
  const cases = set.cases.filter(entry => entry.id !== caseId);
  if (caseId !== set.active) return { set: { active: set.active, cases }, live };
  const next = cases[Math.min(index, cases.length - 1)];
  return {
    set: { active: next.id, cases: cases.map(entry => (entry.id === next.id ? withoutHeld(entry) : entry)) },
    live: putCaseState(live, definition, next.held)
  };
}

/** Rename a case or change its note. @returns {CaseSet} */
export function editCase(set, caseId, { name, note }) {
  const problem = caseNameProblem(set, name, caseId);
  if (problem) throw new Error(problem);
  return { ...set, cases: set.cases.map(entry => (entry.id === caseId ? { ...entry, name: name.trim(), note: String(note || '').trim() } : entry)) };
}

/** Keep what is typed on the page with the shown case. @returns {CaseSet} */
export const setActiveInputs = (set, inputs) => ({
  ...set,
  cases: set.cases.map(entry => {
    if (entry.id !== set.active) return entry;
    const { inputs: _previous, ...rest } = entry;
    return inputs ? { ...rest, inputs } : rest;
  })
});

/**
 * The setting after a study was run: what was typed before the run no longer
 * goes with the result. The page puts its own fields back (studyCasePicker.js).
 * @returns {any|null} null when nothing changes.
 */
export function casesAfterRun(store, studyKey) {
  const definition = caseSetForStudy(studyKey);
  if (!definition || !hasCaseRecord(store, definition.id)) return null;
  const set = readCaseSet(store, definition.id);
  if (!set.cases.find(entry => entry.id === set.active)?.inputs) return null;
  return writeCaseSet(store, definition.id, setActiveInputs(set, null));
}

/**
 * Every case that holds, or could hold, a result of this study, the active one first.
 * @param {any} store
 * @param {string} studyKey
 * @param {Pick<StudyState, 'studies'|'provenance'|'approvals'>} live
 * @returns {{id: string, name: string, note: string, active: boolean, inputsChanged: boolean, result: any, provenance: any, approval: any}[]}
 */
export function listStudyCases(store, studyKey, live) {
  const definition = caseSetForStudy(studyKey);
  const set = definition ? readCaseSet(store, definition.id) : { active: FIRST_CASE.id, cases: [{ ...FIRST_CASE }] };
  const cases = set.cases.map(entry => {
    const active = entry.id === set.active;
    const state = active ? readHeld(live) : readHeld(entry.held);
    return {
      id: entry.id,
      name: entry.name,
      note: entry.note,
      active,
      inputsChanged: Array.isArray(entry.inputs?.changedStudies) && entry.inputs.changedStudies.includes(studyKey),
      result: state.studies[studyKey] ?? null,
      provenance: state.provenance[studyKey] ?? null,
      approval: state.approvals[studyKey] ?? null
    };
  });
  return [...cases.filter(entry => entry.active), ...cases.filter(entry => !entry.active)];
}

/** Whether a study has cases that the user made. */
export function hasNamedCases(store, studyKey) {
  const definition = caseSetForStudy(studyKey);
  return definition !== null && isNamedSet(readCaseSet(store, definition.id));
}

/**
 * A project read from storage or a file. Only an unusable record is replaced:
 * nothing inside a case is changed or dropped.
 */
export function migrateStudyCases(value) {
  return isRecord(value) && isRecord(value.sets) ? value : { version: STUDY_CASES_VERSION, sets: {} };
}

// The case this page shows, for a study whose cases another tab or a colleague can switch.
const SHOWN_SYMBOL = Symbol.for('cabletrayroute.shownStudyCases');
/** @type {Map<string, string>} shared by the page's bundles */
const shown = /** @type {any} */ (globalThis)[SHOWN_SYMBOL] || new Map();
/** @type {any} */ (globalThis)[SHOWN_SYMBOL] = shown;

/** @param {string} setId @param {string} caseId */
export const setShownCase = (setId, caseId) => { shown.set(setId, caseId); };
export const getShownCase = setId => shown.get(setId) || null;

/** The message of the error that stops a result from being saved into a case the page does not show. */
export const CASE_CHANGED_MESSAGE = 'The active case changed while this page was open.';

/** A result belongs to the case on the page. Refuse it when another tab made a different one active. */
export function assertShownCaseIsActive(store, studyKey) {
  const definition = caseSetForStudy(studyKey);
  const caseId = definition && shown.get(definition.id);
  if (definition && caseId && readCaseSet(store, definition.id).active !== caseId) throw new Error(CASE_CHANGED_MESSAGE);
}
