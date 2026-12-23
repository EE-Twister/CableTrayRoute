// @ts-check
/**
 * How much of the project a study takes in, and what it left out, in words for beside its result.
 *
 *   studyCoverage('loadFlow', readValueProject())
 *   // [{ what: 'load', included: 145.4, total: 164.1, unit: 'kW', complete: false,
 *   //    sentence: "145.4 of 164.1 kW included. 18.7 kW isn't drawn on the One-Line.", left: [{ tag, amount, reason }] }, ...]
 *
 * A study of the network sees what is drawn on the One-Line and nothing else, so a load that is only in the Load List
 * is not in its answer. The kW are the Load List's own, so that both numbers in the sentence count the same thing.
 */
import { PARTLY_CHECKED } from './answerModel.mjs';
import { isPowerCable } from './designRuleChecker.mjs';
import { createCableRowFinder, drawnCableTag } from './drawnCableSchedule.mjs';
import { loadPower } from './loadPower.mjs';
import { cableTag } from './racewayAssignments.mjs';

/** @typedef {{ tag: string, amount: number|null, reason: string }} LeftOut */
/**
 * @typedef {{
 *   what: 'load'|'cables', name: string, included: number, total: number, unit: string, includedCount: number, totalCount: number,
 *   complete: boolean, sentence: string, detail: string, left: LeftOut[], href: string
 * }} Coverage
 */

/** The studies whose model is the One-Line, and whether the loads on it decide the answer. */
const NETWORK_STUDIES = new Map([
  ['loadFlow', true], ['contingency', true], ['quasiDynamic', true], ['probabilisticLoadFlow', true], ['voltageStability', true],
  ['optimalPowerFlow', true], ['transformerTapOptimization', true], ['harmonics', true], ['motorStart', true], ['reliability', true],
  ['shortCircuit', false], ['arcFlash', false], ['frequencyScan', false], ['duty', false],
]);
const NOT_DRAWN = "isn't drawn on the One-Line";
const NO_KW = "isn't entered on its One-Line symbol";

/** @param {any} value */
const key = value => String(value ?? '').trim().toLowerCase();
/** @param {number} value */
const shown = value => String(Number(value.toFixed(1)));
/** @param {string[]} names @param {number} [most] */
const listed = (names, most = 5) => (names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', '));

/** @param {any[]} components */
function drawnNames(components) {
  /** @type {Map<string, any>} */
  const byName = new Map();
  components.forEach(comp => [comp?.id, comp?.props?.tag, comp?.tag, comp?.label, comp?.ref, comp?.props?.equipmentId, comp?.equipmentId, comp?.scheduleLinks?.load, comp?.scheduleLinks?.equipment]
    .map(key).filter(Boolean).forEach(name => { if (!byName.has(name)) byName.set(name, comp); }));
  return byName;
}

/** @param {any} comp @param {any} result @returns {boolean} the study found no source for it */
function isUnfed(comp, result) {
  const buses = Array.isArray(result?.buses) ? result.buses : [];
  const bus = buses.find((/** @type {any} */ row) => row.id === comp.id || row.terminalOf?.includes?.(comp.id));
  return Boolean(bus && (bus.deEnergized || bus.feedNotModelled));
}

/**
 * Whether the study knows this load only as a symbol without power. The study reads the kW of the symbol and not of the
 * Load List, so such a load is drawn and still isn't in the answer.
 * @param {any} comp @param {any} result
 */
function isWithoutKw(comp, result) {
  const buses = (Array.isArray(result?.buses) ? result.buses : []).filter((/** @type {any} */ row) => Number.isFinite(row?.Pd));
  const own = buses.filter((/** @type {any} */ row) => row.id === comp.id || row.terminalOf?.includes?.(comp.id));
  // A load without a bus of its own is counted on the one it hangs from, where only a network without any load tells.
  return Boolean(buses.length) && !(own.length ? own : buses).some((/** @type {any} */ row) => row.Pd > 0);
}

/** @param {any} project @param {any} result @returns {Coverage|null} */
function loadCoverage({ loads = [], components = [] }, result) {
  const names = drawnNames(components);
  const rows = loads
    .map((/** @type {any} */ row) => ({ row, tag: String(row?.tag || row?.ref || row?.description || row?.id || ''), kw: loadPower(row).outputKw }))
    .filter((/** @type {any} */ { row, tag }) => tag && Object.entries(row).some(([field, value]) => field !== 'id' && String(value ?? '').trim() !== ''));
  if (!rows.length) return null;
  /** @type {LeftOut[]} */
  const left = [];
  let included = 0;
  let includedCount = 0;
  for (const { row, tag, kw } of rows) {
    const comp = [row.tag, row.ref, row.id, row.equipmentId].map(key).filter(Boolean).map(name => names.get(name)).find(Boolean);
    const reason = !(kw > 0) ? 'has no power entered in the Load List' : !comp ? NOT_DRAWN : isUnfed(comp, result) ? 'has no path from a source' : isWithoutKw(comp, result) ? NO_KW : '';
    if (reason) left.push({ tag, amount: kw > 0 ? kw : null, reason });
    else { included += kw; includedCount += 1; }
  }
  const total = rows.reduce((/** @type {number} */ sum, /** @type {any} */ { kw }) => sum + kw, 0);
  const parts = [...new Set(left.map(item => item.reason))].map(reason => {
    const items = left.filter(item => item.reason === reason);
    const kw = items.reduce((sum, item) => sum + (item.amount ?? 0), 0);
    return kw > 0 ? `${shown(kw)} kW ${reason}.` : `${items.length} load${items.length === 1 ? '' : 's'} ${items.length === 1 ? reason : reason.replace(/^has /, 'have ')}.`;
  });
  return {
    what: 'load', name: 'Load List', included, total, unit: 'kW', includedCount, totalCount: rows.length, complete: !left.length,
    sentence: left.length ? [`${shown(included)} of ${shown(total)} kW included.`, ...parts].join(' ') : `All ${shown(total)} kW of the Load List is included.`,
    detail: left.length ? `Left out: ${listed(left.map(item => item.tag))}.` : '',
    left,
    href: left.some(item => [NOT_DRAWN, NO_KW].includes(item.reason)) ? 'oneline.html' : 'loadlist.html',
  };
}

/**
 * Transformers and panels on the One-Line that the network of a study doesn't have, as those that feed no drawn load.
 * @param {any[]} components @param {any} model { buses, branches } @returns {string[]}
 */
export function drawnButNotInNetwork(components, model) {
  const inside = new Set([...(model?.buses || []), ...(model?.branches || [])].flatMap(item => [item?.id, item?.componentId, ...(item?.terminalOf || [])]).map(value => String(value ?? '')).filter(Boolean));
  return (components || []).filter(comp => /transformer|panel|switchboard/i.test(`${comp?.type} ${comp?.subtype}`) && comp.id && ![...inside].some(id => id === String(comp.id) || id.startsWith(`${comp.id}~`)))
    .map(comp => String(comp.props?.tag || comp.label || comp.ref || comp.id));
}

/** @param {any} project @returns {Set<any>} the Cable Schedule rows that the One-Line draws */
function drawnRows({ cables = [], components = [] }) {
  const find = createCableRowFinder(cables);
  const found = new Set();
  for (const comp of components) {
    if (/cable|busway/i.test(`${comp?.type} ${comp?.subtype}`)) found.add(find(comp.scheduleLinks || comp, comp.cable?.tag || drawnCableTag(comp)));
    for (const wire of comp?.connections ?? []) {
      if (wire?.cable) found.add(find(wire, wire.cable.tag));
    }
  }
  return found;
}

/**
 * @param {LeftOut[]} left @param {number} total @param {string} did 'is drawn on the One-Line' or 'was checked' @param {string} doing same for several
 * @param {string} href @returns {Coverage}
 */
function cableResult(left, total, did, doing, href) {
  const included = total - left.length;
  const reasons = [...new Set(left.map(item => item.reason))].filter(reason => !(reason === NOT_DRAWN && /drawn/.test(did))).map(reason => {
    const count = left.filter(item => item.reason === reason).length;
    return `${count} ${count === 1 ? reason : reason.replace(/^has /, 'have ').replace(/^isn't /, "aren't ")}.`;
  });
  return {
    what: 'cables', name: 'Cable Schedule', included, total, unit: 'cables', includedCount: included, totalCount: total, complete: !left.length,
    sentence: left.length ? [`${included} of ${total} power cables ${included === 1 ? did : doing}.`, ...reasons].join(' ') : total === 1 ? `The one power cable in the schedule ${did}.` : `All ${total} power cables in the schedule ${doing}.`,
    detail: left.length ? `Left out: ${listed(left.map(item => item.tag))}.` : '',
    left,
    href,
  };
}

/** @param {any} cable */
const isRow = cable => cable && typeof cable === 'object' && String(cableTag(cable) ?? '').trim() !== '';

/**
 * @param {string} studyKey
 * @param {any} project { loads, cables, components, studies }, as readValueProject() gives it
 * @param {any} [result] the result on the page; the saved one if left out
 * @returns {Coverage[]} empty for a study that takes neither loads nor cables from the project
 */
export function studyCoverage(studyKey, project, result = project?.studies?.[studyKey]) {
  // A control or signal cable carries no load, so leaving it out changes no answer.
  const cables = (project?.cables ?? []).filter((/** @type {any} */ cable) => isRow(cable) && isPowerCable(cable));
  if (studyKey === 'voltageDropStudy') {
    if (!cables.length) return [];
    const rows = Array.isArray(result?.results) ? result.results : Array.isArray(result) ? result : [];
    const checked = new Set(rows.filter((/** @type {any} */ row) => row.evaluated).flatMap((/** @type {any} */ row) => [key(row.tag), key(row.id)]));
    const left = cables.filter((/** @type {any} */ cable) => ![cableTag(cable), cable.id].some(name => key(name) && checked.has(key(name))))
      .map((/** @type {any} */ cable) => ({ tag: String(cableTag(cable)), amount: null, reason: missingForDrop(cable, rows) }));
    return [cableResult(left, cables.length, 'was checked', 'were checked', 'cableschedule.html')];
  }
  if (!NETWORK_STUDIES.has(studyKey)) return [];
  const drawn = drawnRows(project);
  const left = cables.filter((/** @type {any} */ cable) => !drawn.has(cable)).map((/** @type {any} */ cable) => ({ tag: String(cableTag(cable)), amount: null, reason: NOT_DRAWN }));
  return [
    NETWORK_STUDIES.get(studyKey) ? loadCoverage(project, result) : null,
    cables.length ? cableResult(left, cables.length, 'is drawn on the One-Line', 'are drawn on the One-Line', 'oneline.html') : null,
  ].filter(entry => entry !== null);
}

/** @param {any} cable @param {any[]} rows */
function missingForDrop(cable, rows) {
  const row = rows.find(item => [cableTag(cable), cable.id].some(name => key(name) && [key(item.tag), key(item.id)].includes(key(name))));
  if (!row) return "isn't in this result";
  const missing = [!(row.lengthFt > 0) && 'length', !(row.currentA > 0) && 'load current', !(row.voltageV > 0) && 'voltage', !row.conductorSize && 'conductor size'].filter(Boolean);
  return missing.length ? `has no ${missing.join(' or ')}` : 'has a value that could not be read';
}

/**
 * The same in the shape that the answer strip takes: `{ done, total, unit, missed: [{ label, reason }] }`.
 * @param {Coverage|null|undefined} coverage
 */
export function answerCoverage(coverage) {
  if (!coverage) return null;
  const round = (/** @type {number} */ value) => Number(value.toFixed(1));
  return { done: round(coverage.included), total: round(coverage.total), unit: coverage.unit, missed: coverage.left.map(item => ({ label: item.tag, reason: item.reason })) };
}

/** The studies whose page says how much of the Load List the answer carries. */
const SAYS_ITS_LOAD = new Set(['loadFlow', 'contingency', 'quasiDynamic', 'probabilisticLoadFlow']);

/**
 * The answer of a network study with the share of the Load List that it carries, so that its page, the Dashboard and the
 * reports give the same verdict. A pass that leaves loads out reads "Partly checked".
 * @param {string} studyKey @param {import('./answerModel.mjs').Answer | null} answer @param {any} result
 * @param {{ loads?: any[], components?: any[] }} project
 * @returns {import('./answerModel.mjs').Answer | null}
 */
export function answerWithLoad(studyKey, answer, result, { loads = [], components = [] }) {
  // The study says what it could not solve. Only when it solved everything does the share of the load say more.
  if (!answer || !SAYS_ITS_LOAD.has(studyKey) || (answer.coverage && !answer.coverage.complete)) return answer;
  const load = studyCoverage(studyKey, { loads, components }, result).find(row => row.what === 'load');
  const coverage = answerCoverage(load);
  if (!load || !coverage) return answer;
  const partly = !load.complete && answer.status === 'pass';
  return { ...answer, coverage: { ...coverage, text: load.sentence, complete: load.complete }, ...(partly ? { status: 'warn', label: PARTLY_CHECKED } : {}) };
}
