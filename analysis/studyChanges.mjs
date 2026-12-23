// @ts-check
/**
 * Says, in one set of words for every page, report and export, what changed since a study was run.
 *
 *   nameStudyChanges()      works out the sentences from the input record of the run. dataStore.mjs does this
 *                           and puts them on the assessment as `changes`.
 *   describeStudyChanges()  gives the headline, the first few sentences and how many more there are.
 *
 * Only describeStudyChanges() is meant for pages: describeStudyChanges(getStudyAssessment('shortCircuit')).
 */

import { addToGroup } from '../utils/addToGroup.mjs';
import { PART_NAMES, describeInputField, isLinkField } from './studyInputFields.mjs';
import { listInputChanges } from './studyInputRecord.mjs';
import { studyName } from './studyNames.mjs';

/** @typedef {import('./studyInputRecord.mjs').InputChange} InputChange */
/** @typedef {import('./studyInputRecord.mjs').FieldValue} FieldValue */

/** Sentences kept on an assessment. More than this is a different project, not a list to read. */
const MAX_NAMED = 60;
/** From this many rows on, the same change is told once for all of them. */
const GROUP_FROM = 4;

/** @param {string[]} names @param {number} [limit] */
function listNames(names, limit = 3) {
  const shown = names.slice(0, limit);
  const more = names.length - shown.length;
  if (more) return `${shown.join(', ')} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown.join('');
}

const shownNumber = (/** @type {number} */ value) => String(Number(value.toPrecision(7)));

/** The fields that hold a record's own name. On another record, such as a cable, a conduit's name says where it lies. @type {Record<string, string[]>} */
const OWN_NAME = { trays: ['tray_id'], conduits: ['conduit_id'] };

/** @param {FieldValue} value */
function shownValue(value) {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') return shownNumber(value);
  const words = (Array.isArray(value) ? value.filter(item => item !== null && item !== '').map(item => (item !== null && typeof item === 'object' ? '…' : typeof item === 'number' ? shownNumber(item) : String(item))).join(', ') : String(value)).trim();
  return words.length > 60 ? `${words.slice(0, 57)}...` : words;
}

/** A unit is added to a plain number, not to a value that already names one, such as 600V. @param {string} shown @param {string} unit */
const withUnit = (shown, unit) => (unit && /^[-+]?[\d.,/ ]+$/.test(shown) ? `${shown}${unit === '%' ? '' : ' '}${unit}` : shown);

/** @param {string} subject @param {FieldValue | null} before @param {FieldValue | null} after @param {string} unit */
function valueSentence(subject, before, after, unit) {
  if (before === null) return `${subject} was blank and is now ${withUnit(shownValue(/** @type {FieldValue} */ (after)), unit)}.`;
  if (after === null) return `${subject} went from ${withUnit(shownValue(before), unit)} to blank.`;
  const [from, to] = [shownValue(before), shownValue(after)];
  // The same text can be stored as a number or as text, or differ past the end of what is shown.
  if (from === to) return `${subject} was entered again as ${withUnit(to, unit)}.`;
  const shared = unit && withUnit(from, unit) !== from && withUnit(to, unit) !== to;
  return `${subject} went from ${shared ? from : withUnit(from, unit)} to ${withUnit(to, unit)}.`;
}

/** Fields that follow from another one: told only when nothing else changed on the same row. @param {string} field */
const isFollower = field => isLinkField(field) || /(^|\.)(impedance\.|manual_length$|impedance_entered_for$|line_on_drawing$)/.test(field);

/** @param {string} name */
const capital = name => (name.startsWith('the ') ? `T${name.slice(1)}` : name);

/**
 * @typedef {{ change: InputChange, name: string, where: string, label: string, unit: string, text: string }} NamedChange
 */

/** @param {InputChange} change @returns {NamedChange} */
function nameChange(change) {
  const { where, many } = PART_NAMES[change.part];
  const name = change.name || '';
  const named = (/** @type {string} */ text, label = '', unit = '') => ({ change, name, where, label, unit, text });
  if (change.kind === 'added') return named(`${capital(name)} was added to the ${where}.`);
  if (change.kind === 'removed') return named(`${capital(name)} was removed from the ${where}.`);
  if (change.kind === 'order') return named(`The order of the ${many} in the ${where} changed.`);
  if (change.kind === 'changed' && change.also) return named(`${capital(name)} has another change, and its old value was not kept.`);
  if (change.kind === 'changed') return named(name ? `${capital(name)} changed in the ${where}.` : `The ${where} changed.`);
  const { field, before, after } = /** @type {import('./studyInputRecord.mjs').FieldChange} */ (change);
  if (field.endsWith('.#')) {
    const { label } = describeInputField(`${field.slice(0, -2)}.tag`);
    const item = label.replace(/ tag$/, '');
    if (before === null) return named(`${capital(name)}: ${item} was added.`, item);
    if (after === null) return named(`${capital(name)}: ${item} was removed.`, item);
    return named(`${capital(name)}: ${item} moved to another place in the list.`, item);
  }
  const { label, unit } = describeInputField(field);
  if (!name) return named(valueSentence(`The ${label} in the ${where}`, before, after, unit), label, unit);
  if (isLinkField(field)) return named(`${capital(name)} is linked to another schedule row.`, 'link');
  if (field.endsWith('manual_length')) return named(`${capital(name)} length is ${after ? 'typed now, not taken from the drawing' : 'taken from the drawing now, not typed'}.`, 'length');
  if (field === 'line_on_drawing') return named(`${capital(name)} ${after ? 'has a drawn line now' : 'has no drawn line now'}, which decides how its length is read.`, 'drawn line');
  if (['tag', 'ref', 'name', 'cable.tag', ...(OWN_NAME[change.part] || [])].includes(field) && before !== null && after !== null) {
    return named(`${shownValue(before)} is now called ${shownValue(after)}.`, 'name');
  }
  return named(valueSentence(`${capital(name)} ${label}`, before, after, unit), label, unit);
}

/** What a cable is and carries decides most results, so a change to it is told first. */
const CABLE_FIRST = /^(?:cable\.)?(conductor_size|size|length|length_ft|length_m|manual_length|est_load|current|voltage|operating_voltage|cable_rating|conductor_material|conductors|parallel_count|phases|power_factor)$/;
/** The same for a load, a source or a piece of equipment. */
const RATING = /(^|[._])(kw|kva|mva|hp|watts|power|voltage|volts\w*|amps|current|busrating|percent_z|z_percent|xr_ratio|efficiency|demandfactor|loadfactor|powerfactor|quantity)$/i;
/** Where something is listed or what it is called. */
const LISTING = /(^|[._])(panelId|panel_id|circuit|circuit_number|label|description|service_description|name|manufacturer|model)$/;

/** The place of a change in the list: the lower, the earlier. @param {NamedChange} named */
function rank({ change }) {
  if (change.kind !== 'field') return change.kind === 'order' ? 3 : 1;
  if (isFollower(change.field) && !change.field.endsWith('manual_length')) return 3;
  if ((change.part === 'cables' || change.field.startsWith('cable.')) && CABLE_FIRST.test(change.field)) return 0;
  if (RATING.test(change.field)) return 1;
  return LISTING.test(change.field) ? 3 : 2;
}

/** The panel that a load was put on, or null for another change. @param {NamedChange} named */
const placedOn = ({ change }) => (change.kind === 'field' && change.part === 'loads' && change.field === 'panelId' && change.before === null ? shownValue(/** @type {FieldValue} */ (change.after)) : null);

/** `conduits.C1.` belongs to the list `conduits`. @param {string} item */
const listOf = item => item.replace(/[^.]*\.$/, '');

/** Drop what another sentence already says. @param {InputChange[]} changes @returns {NamedChange[]} */
function tellOnce(changes) {
  const wholeRows = new Set(changes.filter(change => change.kind === 'added' || change.kind === 'removed').map(change => /** @type {any} */ (change).id));
  // A list item that was added or removed brings all its fields with it.
  const wholeItems = changes.flatMap(change => (change.kind === 'field' && change.field.endsWith('.#') && (change.before === null || change.after === null)
    ? [`${change.part}\u0001${change.id}\u0001${change.field.slice(0, -1)}`] : []));
  const direct = new Set(changes.filter(change => change.kind !== 'field' || !isFollower(change.field)).map(change => change.name).filter(Boolean));
  const said = new Set();
  return changes.filter(change => {
    if (change.kind === 'field') {
      const path = `${change.part}\u0001${change.id}\u0001${change.field}`;
      // An item that was added or removed shifts the ones after it; that is no news.
      if (change.field.endsWith('.#')) return change.before === null || change.after === null || !wholeItems.some(item => listOf(item) === listOf(path.slice(0, -1)));
      if (wholeItems.some(item => path.startsWith(item))) return false;
      return !(isFollower(change.field) && change.name && direct.has(change.name));
    }
    // The wires of a symbol come and go with it.
    if (change.part !== 'oneLine' || !('id' in change)) return true;
    const ends = String(change.id).replace(/^sheet:/, '').split('>');
    return !(ends.length === 2 && ends.some(end => wholeRows.has(end)));
  }).map(nameChange).filter(({ change, name, label, text }) => {
    // The One-Line shows the schedules' values, so one edit reaches both.
    const key = name && change.kind === 'field' ? `${name}\u0001${label}` : text;
    if (said.has(key)) return false;
    said.add(key);
    return true;
  });
}

/** @param {NamedChange[]} named @returns {string[]} */
function groupSentences(named) {
  /** @type {Map<string, NamedChange[]>} */
  const groups = new Map();
  [...named].sort((a, b) => rank(a) - rank(b)).forEach(item => {
    const panel = placedOn(item);
    const key = panel !== null ? `\u0001on ${panel}` : item.name ? `${item.where}\u0001${item.change.kind}\u0001${item.label}` : `\u0001${item.text}`;
    addToGroup(groups, key, item);
  });
  return [...groups.values()].flatMap(items => {
    const names = [...new Set(items.map(item => item.name))];
    const panel = placedOn(items[0]);
    if (panel !== null) return [names.length > 1 ? `${names.length} loads were placed on ${panel}: ${listNames(names)}.` : `${names[0]} was placed on ${panel}.`];
    if (names.length < GROUP_FROM) return items.map(item => item.text);
    const { change, where, label } = items[0];
    const many = `${names.length} ${PART_NAMES[change.part].many}`;
    const which = listNames(names);
    if (change.kind === 'added') return [`${many} were added to the ${where}: ${which}.`];
    if (change.kind === 'removed') return [`${many} were removed from the ${where}: ${which}.`];
    if (change.kind === 'changed') return [`${many} changed in the ${where}: ${which}.`];
    if (label === 'name') return [`${many} were renamed: ${which}.`];
    return [`The ${label} changed on ${many}: ${which}.`];
  });
}

// ---------------------------------------------------------------------------
// Settings, studies this one uses, and the calculation itself
// ---------------------------------------------------------------------------

/** The sections of the One-Line's study settings that each study's run takes. */
const SETTING_SECTIONS = /** @type {Record<string, string[]>} */ ({
  loadFlow: ['loadFlow'], transformerTapOptimization: ['loadFlow'], shortCircuit: ['shortCircuit'], arcFlash: ['shortCircuit', 'arcFlash'],
  harmonics: ['harmonics'], harmonicNetwork: ['harmonics'], motorStart: ['motorStart'], reliability: ['reliability'],
});

/** @param {any} value @param {string} [prefix] @param {Record<string, FieldValue>} [into] */
function flatSettings(value, prefix = '', into = {}) {
  Object.entries(value || {}).forEach(([key, entry]) => {
    if (entry === null || entry === undefined || entry === '') return;
    if (typeof entry === 'object' && !Array.isArray(entry)) flatSettings(entry, `${prefix}${key}.`, into);
    else into[prefix + key] = /** @type {FieldValue} */ (entry);
  });
  return into;
}

/**
 * The settings that changed since the run and that the study takes: another study's section is left out.
 * @param {string} studyKey
 * @param {any} saved settingsSnapshot of the run
 * @param {any} current
 * @returns {string[] | null} one sentence for each, or null when they can't be compared
 */
export function namedSettingChanges(studyKey, saved, current) {
  if (!saved || !current || typeof saved !== 'object' || typeof current !== 'object') return null;
  return [...new Set([...Object.keys(saved), ...Object.keys(current)])].flatMap(key => {
    const sections = key === 'studySettings' ? SETTING_SECTIONS[studyKey] : null;
    const take = (/** @type {any} */ value) => (sections ? Object.fromEntries(sections.map(section => [section, value?.[section]])) : value);
    const [before, after] = [take(saved[key]), take(current[key])];
    if (Array.isArray(before) || Array.isArray(after)) {
      return JSON.stringify(before ?? []) === JSON.stringify(after ?? []) ? [] : ['The project\'s own product list changed.'];
    }
    const [old, now] = [flatSettings(before), flatSettings(after)];
    return [...new Set([...Object.keys(old), ...Object.keys(now)])].filter(field => JSON.stringify(old[field]) !== JSON.stringify(now[field])).map(field => {
      if (key === 'tccSettings') {
        const [group, device, ...rest] = field.split('.');
        if (!['settings', 'componentOverrides', 'chartSettings'].includes(group) || !device || !rest.length) return 'The choices on the TCC page changed.';
        const { label, unit } = describeInputField(rest.join('.'));
        return valueSentence(`The trip setting ${label} of ${device}`, old[field] ?? null, now[field] ?? null, unit);
      }
      const { label, unit } = describeInputField(field);
      return valueSentence(`The ${label}`, old[field] ?? null, now[field] ?? null, unit);
    });
  }).filter((sentence, index, all) => all.indexOf(sentence) === index);
}

/**
 * The studies this one used whose saved result is another one now, or gone.
 * @param {any[]} saved dependencies of the run
 * @param {any[]} current
 * @returns {{ studyKey: string, gone: boolean }[] | null} null when they can't be compared
 */
export function changedDependencies(saved, current) {
  if (!Array.isArray(saved) || !Array.isArray(current) || saved.some(entry => !entry?.studyKey || !entry.resultHash)) return null;
  const now = new Map(current.map(entry => [entry?.studyKey, entry]));
  return saved.filter(entry => {
    const other = now.get(entry.studyKey);
    return entry.valueHash && other?.valueHash ? entry.valueHash !== other.valueHash : entry.resultHash !== other?.resultHash;
  }).map(entry => ({ studyKey: entry.studyKey, gone: !now.get(entry.studyKey)?.resultHash }));
}

/**
 * The sentences for one assessed study.
 * @param {any} assessment from assessStudyResult()
 * @param {any} currentContext the project as it is now
 * @param {{ store?: any, dependencies?: Record<string, any> }} [options] the kept rows, and the assessments of the studies it uses
 * @returns {{ items: string[], total: number, unnamed: boolean }} `unnamed`: something changed that the record can't name
 */
export function nameStudyChanges(assessment, currentContext, { store = null, dependencies = {} } = {}) {
  const { studyKey, reasons = [], provenance } = assessment;
  /** @type {string[]} */
  const items = [];
  let unnamed = false;
  const has = (/** @type {string} */ reason) => reasons.includes(reason);
  if (has('project_inputs_changed')) {
    const changes = listInputChanges(studyKey, provenance?.inputRecord, currentContext?.inputRecord, store);
    if (changes) items.push(...groupSentences(tellOnce(changes)));
    else unnamed = true;
  }
  if (has('manual_inputs_changed') || has('study_options_changed')) items.push('The inputs on the study\'s own page changed.');
  if (has('study_settings_changed')) {
    const named = namedSettingChanges(studyKey, provenance?.settingsSnapshot, currentContext?.settingsSnapshot);
    if (named?.length) items.push(...named);
    else unnamed = true;
  }
  if (has('dependencies_changed')) {
    const changed = changedDependencies(provenance?.dependencies, currentContext?.dependencies);
    if (changed?.length) items.push(...changed.map(entry => (entry.gone ? `The ${studyName(entry.studyKey)} result this study used is gone.` : `${studyName(entry.studyKey)} was run again after this study.`)));
    else unnamed = true;
  }
  if (has('dependency_stale')) {
    Object.entries(dependencies).filter(([, dependency]) => dependency?.freshness === 'stale').forEach(([key, dependency]) => {
      const first = dependency.changes?.items?.[0];
      items.push(`${studyName(key)}, which this study uses, is out of date${first ? `: ${first}` : '.'}`);
    });
  }
  if (has('calculation_revision_changed') || has('model_revision_changed')) items.push('The app\'s calculation for this study was corrected after this result was saved.');
  if (has('result_changed')) items.push('The saved result was changed after its run.');
  if (has('scenario_changed')) items.push(`This result was run in another scenario${provenance?.scenario ? `, ${provenance.scenario}` : ''}.`);
  if (has('project_changed')) items.push('This result was run in another project.');
  const unique = [...new Set(items)];
  return { items: unique.slice(0, MAX_NAMED), total: unique.length, unnamed };
}

// ---------------------------------------------------------------------------
// What a page, a report or an export shows
// ---------------------------------------------------------------------------

export const UNNAMED_CHANGE = 'The project data changed after this result was saved. The app kept no list of its inputs then, so it can\'t say what changed.';
const CANNOT_TELL = 'The app can\'t tell whether this result still matches the project, because it was saved without a record of its run.';

/** Reasons for assessments that carry no list, such as those in an older report snapshot. @param {string[]} reasons */
function reasonSentences(reasons) {
  /** @type {string[]} */
  const items = [];
  if (reasons.some(reason => ['dependencies_changed', 'dependency_stale'].includes(reason))) items.push('A study this one uses changed.');
  if (reasons.some(reason => /revision_changed$/.test(reason))) items.push('The app\'s calculation for this study was corrected after this result was saved.');
  if (reasons.some(reason => ['project_inputs_changed', 'manual_inputs_changed', 'study_options_changed', 'study_settings_changed'].includes(reason))) items.push('The project data changed after this result was saved.');
  return items;
}

/** @param {any} provenance */
function failedRunSentences(provenance) {
  if (!provenance?.failedRunAt) return [];
  const day = new Date(provenance.failedRunAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  return [`A later run on ${day} gave no usable result, so this is the last result that could be used.`];
}

/** @param {any} assessment @param {string[]} reasons */
function unknownSentence(assessment, reasons) {
  if (reasons.includes('dependency_freshness_unknown')) return 'The app can\'t tell whether a study this one uses still matches the project.';
  return assessment?.provenance?.previousRun || !assessment?.provenance ? CANNOT_TELL : 'The app can\'t tell whether this result still matches the project.';
}

/**
 * What changed since a study was run, in the words every page and report uses.
 *
 * @param {any} assessment from getStudyAssessment() in dataStore.mjs, or one kept in a report
 * @param {{ limit?: number }} [options] how many changes to give in `first` and `text`
 * @returns {{
 *   state: 'none' | 'current' | 'stale' | 'unknown' | 'incomplete',
 *   headline: string, items: string[], first: string[], more: number, moreText: string, text: string, ranAt: string | null
 * }}
 *   `headline` is short ("Out of date"), `items` holds every sentence, `first` the first few and `more` how many are
 *   left. `text` is all of that in one string, for a tooltip, a table cell or an export.
 */
export function describeStudyChanges(assessment, { limit = 3 } = {}) {
  const ranAt = assessment?.provenance?.capturedAt || assessment?.runAt || null;
  const say = (/** @type {any} */ state, /** @type {string} */ headline, /** @type {string[]} */ items, total = items.length) => {
    const first = items.slice(0, limit);
    const more = Math.max(0, total - first.length);
    const moreText = more ? `And ${more} more change${more === 1 ? '' : 's'}.` : '';
    return { state, headline, items, first, more, moreText, text: [headline && `${headline}.`, ...first, moreText].filter(Boolean).join(' '), ranAt };
  };
  if (!assessment || assessment.present === false) return say('none', 'No saved result', []);
  const reasons = Array.isArray(assessment.reasons) ? assessment.reasons : [];
  if (assessment.freshness === 'stale') {
    const { items = [], total = items.length, unnamed = false } = assessment.changes || {};
    const named = items.length || unnamed ? items : reasonSentences(reasons);
    return say('stale', 'Out of date', [...named, ...(unnamed ? [UNNAMED_CHANGE] : [])], Math.max(total, named.length) + (unnamed ? 1 : 0));
  }
  if (assessment.freshness !== 'current') return say('unknown', 'Not confirmed', [unknownSentence(assessment, reasons)]);
  if (assessment.eligible === true) return say('current', 'Up to date', failedRunSentences(assessment.provenance));
  return say('incomplete', 'Not complete', [reasons.some((/** @type {string} */ reason) => reason.startsWith('dependency_'))
    ? 'A study this one uses is not complete.' : 'The saved result is not complete.']);
}
