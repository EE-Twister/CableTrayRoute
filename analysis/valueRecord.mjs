// @ts-check
/**
 * One value with where it comes from, as every page shows it beside a field.
 *
 * `state` decides the tag: 'project' and 'study' read "From Cable Schedule", 'typed' reads "Typed here",
 * 'default' reads "Default" and 'missing' reads "Missing". A built-in number is never 'project'.
 *
 * @typedef {'project'|'study'|'typed'|'default'|'missing'} ValueState
 * @typedef {{ value: any, unit: string, state: ValueState, source: string, detail: string, href: string }} ValueRecord
 */

/** The page behind each source name, for the link on the tag. */
export const VALUE_SOURCE_PAGES = Object.freeze(/** @type {Record<string, string>} */ ({
  'Equipment List': 'equipmentlist.html',
  'Load List': 'loadlist.html',
  'Cable Schedule': 'cableschedule.html',
  'Raceway Schedule': 'racewayschedule.html',
  'Panel Schedule': 'panelschedule.html',
  'One-Line': 'oneline.html',
  'Optimal Route': 'optimalRoute.html',
  'Design basis': 'workflowdashboard.html',
  'Project report': 'projectreport.html',
  'Demand Schedule': 'demandschedule.html',
  'Load Flow': 'loadFlow.html',
  'Short Circuit': 'shortCircuit.html',
  'IEC 60909': 'iec60909.html',
  'Arc Flash': 'arcFlash.html',
  'Voltage Drop': 'voltagedropstudy.html',
  'Motor Start': 'motorStart.html',
  'Battery Sizing': 'battery.html',
  'Cable Tray Fill': 'cabletrayfill.html',
  'Support Span': 'supportspan.html',
}));

/** @param {any} value */
const isBlank = value => value === null || value === undefined || (typeof value === 'number' ? !Number.isFinite(value) : String(value).trim() === '');

/**
 * @param {ValueState} state @param {any} value @param {string} unit @param {string} source @param {string} detail @param {string} [href]
 * @returns {ValueRecord}
 */
const record = (state, value, unit, source, detail, href) => ({
  value, unit: unit || '', state, source: source || '', detail: detail || '', href: href ?? VALUE_SOURCE_PAGES[source] ?? '',
});

/**
 * A value that somebody entered in the project, or worked out from entered values. Blank becomes 'missing'.
 * @param {any} value @param {string} unit @param {string} source page name, such as 'Cable Schedule'
 * @param {string} [detail] one sentence, such as '3-1/0 at 480 V' @param {string} [href]
 */
export function projectValue(value, unit, source, detail = '', href) {
  return isBlank(value) ? missingValue(unit, detail, source, href) : record('project', value, unit, source, detail, href);
}

/** A result of a saved study that is current. @param {any} value @param {string} unit @param {string} source @param {string} [detail] @param {string} [href] */
export function studyValue(value, unit, source, detail = '', href) {
  return isBlank(value) ? missingValue(unit, detail, source, href) : record('study', value, unit, source, detail, href);
}

/** A built-in number that nobody entered. @param {any} value @param {string} unit @param {string} [detail] why this number @param {string} [source] where to set it @param {string} [href] */
export function defaultValue(value, unit, detail = '', source = '', href) {
  return record('default', value, unit, source, detail, href);
}

/** @param {any} value @param {string} unit @param {string} [detail] */
export function typedValue(value, unit, detail = '') {
  return record('typed', value, unit, '', detail, '');
}

/**
 * Nothing to fill in. `detail` says what is missing and where to enter it; `source` is where it would come from.
 * @param {string} [unit] @param {string} [detail] @param {string} [source] @param {string} [href]
 */
export function missingValue(unit = '', detail = '', source = '', href) {
  return record('missing', null, unit, source, detail, href);
}

/** @param {any} candidate @returns {candidate is ValueRecord} */
export function isValueRecord(candidate) {
  return Boolean(candidate) && typeof candidate === 'object' && ['project', 'study', 'typed', 'default', 'missing'].includes(candidate.state);
}

/** @param {ValueRecord|null|undefined} candidate */
export const hasValue = candidate => Boolean(candidate) && candidate?.state !== 'missing' && !isBlank(candidate?.value);

/**
 * The first record that holds a value, else the first that says what is missing.
 * @param {...(ValueRecord|null|undefined)} records
 * @returns {ValueRecord}
 */
export function firstKnown(...records) {
  const given = records.filter(isValueRecord);
  return given.find(hasValue) ?? given[0] ?? missingValue();
}

/** The words on the tag. @param {ValueRecord|null|undefined} candidate */
export function valueTagText(candidate) {
  switch (candidate?.state) {
    case 'project':
    case 'study':
      return candidate.source ? `From ${candidate.source}` : 'From the project';
    case 'typed': return 'Typed here';
    case 'default': return 'Default';
    default: return 'Missing';
  }
}

/**
 * The older `{ sourcePath, sourceLabel }` binding of a record, for pages that already bind fields that way.
 * @param {ValueRecord} candidate @param {string} [sourcePath]
 */
export function bindingFromValue(candidate, sourcePath = '') {
  return { sourcePath, sourceLabel: candidate.source, state: candidate.state, detail: candidate.detail, href: candidate.href };
}
