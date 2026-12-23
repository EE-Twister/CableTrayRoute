// @ts-check
/** What the Voltage Drop study used for a cable, each value with where it came from. */
import { cableScheduleLink } from '../../analysis/answers/voltageDropAnswer.mjs';

/** @typedef {import('../../analysis/valueRecord.mjs').ValueRecord & { key: string, label: string, digits?: number }} InputRecord */

const PAGES = { 'Load List': 'loadlist.html', 'Load Flow': 'loadFlow.html' };

/** @param {any} value */
const isGiven = value => (typeof value === 'number' ? value > 0 : Boolean(String(value ?? '').trim()));

/** One word for the metal, whatever the row says. @param {any} material */
export const metalName = material => (!String(material ?? '').trim() ? '' : /^al/i.test(String(material).trim()) ? 'aluminum' : 'copper');

/** @param {string} source as the study names it @param {string} schedule link to the cable's row @returns {Pick<InputRecord, 'state' | 'source' | 'detail' | 'href'>} */
function origin(source, schedule) {
  if (source === 'Load Flow') return { state: 'study', source, detail: 'From the saved Load Flow study', href: PAGES['Load Flow'] };
  if (source === 'Load List') return { state: 'project', source, detail: 'From the load this cable feeds', href: PAGES['Load List'] };
  if (/insulation rating/i.test(source)) return { state: 'default', source, detail: 'No operating voltage was found, so the insulation rating was taken. Enter the operating voltage in the Cable Schedule.', href: schedule };
  return { state: 'project', source: 'Cable Schedule', detail: '', href: schedule };
}

const PHASE_ORIGINS = {
  load: { state: 'project', source: 'Load List', detail: 'From the load this cable feeds', href: PAGES['Load List'] },
  conductors: { state: 'default', source: '', detail: 'Two conductors can only be a single-phase circuit' },
  voltage: { state: 'default', source: '', detail: 'Read from the voltage, which is a line-to-neutral one' },
  control: { state: 'default', source: '', detail: 'A control circuit is a single-phase one' },
  assumed: { state: 'default', source: '', detail: 'No phases are entered, so three were taken' },
};

/** @param {any} result one row of the study @returns {InputRecord[]} */
export function cableInputRecords(result) {
  const schedule = cableScheduleLink([String(result.tag || result.id || '')]);
  const sources = result.inputSource || {};
  const own = { state: /** @type {'project'} */ ('project'), source: 'Cable Schedule', detail: '', href: schedule };
  /** @param {string} key @param {string} label @param {any} value @param {any} from @param {string} [unit] @param {number} [digits] */
  const record = (key, label, value, from, unit = '', digits = undefined) => /** @type {InputRecord} */ ({
    key, label, unit, digits, ...(isGiven(value) ? { value, ...from } : { value: null, state: 'missing', source: '', detail: '', href: schedule }),
  });
  const phases = PHASE_ORIGINS[sources.phases] || own;
  return [
    record('size', 'Conductor', result.conductorSize, own),
    record('material', 'Metal', metalName(result.material), result.materialAssumed ? { state: 'default', source: '', detail: 'No conductor material is entered, so copper was taken. Aluminum would drop more.', href: schedule } : own),
    record('length', 'Length', result.lengthFt, own, 'ft'),
    record('current', 'Current', result.currentA, { ...origin(sources.current, schedule), ...(sources.feeds ? { detail: `${sources.feeds === 1 ? 'The load' : `The ${sources.feeds} loads`} fed through this cable, at full load and spread evenly over the phases` } : {}) }, 'A', 1),
    record('voltage', 'Voltage', result.voltageV, origin(sources.voltage, schedule), 'V'),
    record('phases', 'Phases', result.phases, { ...phases, href: phases.href || schedule }),
    // Results saved before this was recorded have no power factor to show.
    ...(result.powerFactor ? [record('powerFactor', 'Power factor', result.powerFactor, sources.powerFactor !== 'assumed' ? origin(sources.powerFactor, schedule) : { state: 'default', source: '', detail: 'No power factor is entered for this cable, so 0.9 was taken', href: schedule }, '', 2)] : []),
  ];
}

/** The records of the limit: from the design basis on the Dashboard, or the NEC's advice. @param {any} study @returns {InputRecord} */
export const limitRecord = study => {
  const project = study?.limits?.source === 'project';
  return {
    key: 'limit', label: 'Limit for one cable', value: study?.limits?.branch ?? 3, unit: '%',
    state: project ? 'project' : 'default', source: project ? 'the design basis' : '',
    detail: project ? 'The voltage drop limit of the design basis on the Dashboard' : 'The NEC’s advice in 210.19(A) and 215.2(A). Set another limit in the design basis on the Dashboard.', href: 'workflowdashboard.html',
  };
};
