// @ts-check
/**
 * Is each cable good enough? The load of every row of the Cable Schedule against its installed ampacity, and its voltage
 * drop against the project's limit. The current and voltage come from where the Voltage Drop study takes them, and the
 * ampacity is worked out as in the Calc Ampacity column, so the pages agree.
 */
import { calculateAmpacityResult } from '../sizing.js';
import { cableLengthFt } from '../utils/cableLength.mjs';
import { INSULATION_TEMP_LIMIT } from '../src/cable-schedule/scheduleConfig.js';
import { countOf, withUnit, worstStatus } from './answerModel.mjs';
import { createConduitConductorCounter } from './conduitConductorCount.mjs';
import { collectMotorTags, isMotorCircuitCable } from './motorCircuit.mjs';
import { runVoltageDropStudy, resolveCableStudyInputs } from './voltageDropStudy.mjs';

/** @typedef {{ name: string, value: number, limit: number, unit: string, share: number, status: 'pass' | 'warn' | 'fail', source: string, highest?: number }} CableCheck `highest`: the most one phase could carry */
/** @typedef {{ tag: string, size: string, lengthFt: number | null, assumedLength: boolean, power: boolean, summed: boolean, checks: CableCheck[], worst: CableCheck | null, status: 'pass' | 'warn' | 'fail' | 'na', missing: string[] }} CheckedCable */

const NOT_POWER = /control|signal|instrument|comm|data|fiber/i;
const NEAR = 0.8;
const PATH = 'Drop with its feeder';
/** @param {number} share */
const statusOf = share => (share > 1 ? 'fail' : share > NEAR ? 'warn' : 'pass');

/** The rating of a row, or that of its insulation, or 60 °C, as the schedule's own columns do. @param {any} cable */
function insulationRating(cable) {
  const entered = Number.parseFloat(cable?.insulation_rating);
  if (entered > 0) return entered;
  return INSULATION_TEMP_LIMIT[String(cable?.insulation_type ?? '').trim().toUpperCase()] || 60;
}

/**
 * @param {any[]} cables
 * @param {{ loads?: any[], equipment?: any[], loadFlow?: any, limits?: any, conduitIds?: any, raceways?: { trays?: any[], conduits?: any[], ductbanks?: any[] } }} [project] `conduitIds` as collectRacewayOptions() gives them
 * @returns {CheckedCable[]}
 */
export function checkCables(cables, { loads = [], equipment = [], loadFlow = null, limits, conduitIds, raceways } = {}) {
  const rows = Array.isArray(cables) ? cables : [];
  const resolved = resolveCableStudyInputs(rows, loads, loadFlow);
  const drops = runVoltageDropStudy(rows, { loads, loadFlow, limits, raceways }).results;
  const countConductors = conduitIds ? createConduitConductorCounter(rows, conduitIds) : null;
  const motorTags = collectMotorTags([...loads, ...equipment]);
  return rows.map((cable, index) => {
    const used = resolved[index];
    const drop = drops[index];
    const current = Number(used.est_load) || 0;
    const size = String(cable?.conductor_size ?? '').trim();
    const length = cableLengthFt(cable);
    const power = !NOT_POWER.test(String(cable?.cable_type || ''));
    /** @type {CableCheck[]} */
    const checks = [];
    const missing = [];
    const sources = used._voltageDropInputSource || {};
    if (!size) missing.push('conductor size');
    if (!(current > 0)) missing.push('load current');
    if (current > 0 && size) {
      const count = countConductors ? countConductors(cable).conductors : Number.parseInt(cable?.conductors, 10) || 3;
      const ambient = Number.parseFloat(cable?.ambient_temp);
      const ampacity = calculateAmpacityResult({ ...cable, est_load: current, insulation_rating: insulationRating(cable) }, {
        ambient: Number.isFinite(ambient) && ambient > -273 ? ambient : 30, conductors: count, motor: isMotorCircuitCable(cable, motorTags),
      }).value;
      if (ampacity !== null && ampacity > 0) {
        // The sum of the loads a feeder feeds is spread evenly over the phases. Not a pass where one phase could be over.
        const highest = Number(sources.highestA) > ampacity && current <= ampacity ? Number(sources.highestA) : undefined;
        // Nor a fail where the sum is over: demand factors can bring it down. The design rules say the same.
        const status = Number(sources.feeds) > 1 && current > ampacity ? 'warn' : statusOf(current / ampacity);
        checks.push({ name: 'Load', value: current, limit: ampacity, unit: 'A', share: current / ampacity, status: highest && status === 'pass' ? 'warn' : status, source: sources.current || '', ...(highest ? { highest } : {}) });
      }
      else missing.push('ampacity for this size');
    }
    if (drop?.evaluated && drop.limitPct > 0) {
      checks.push({ name: 'Voltage drop', value: drop.dropPct, limit: drop.limitPct, unit: '%', share: drop.dropPct / drop.limitPct, status: statusOf(drop.dropPct / drop.limitPct), source: sources.voltage || '' });
      // The feeder uses part of what the branch may drop.
      if (drop.pathEvaluated && drop.pathTags?.length > 1 && drop.combinedLimitPct > 0) {
        const share = drop.combinedDropPct / drop.combinedLimitPct;
        checks.push({ name: PATH, value: drop.combinedDropPct, limit: drop.combinedLimitPct, unit: '%', share, status: statusOf(share), source: sources.voltage || '' });
      }
    } else {
      if (!(length > 0)) missing.push('length');
      if (!(Number(used.operating_voltage) > 0)) missing.push('voltage');
    }
    // The drop with the feeder has a limit of its own, so it leads only where it is near or over it. Otherwise every row names the cable's own drop.
    const leads = checks.some(check => check.name !== PATH && check.status !== 'pass') ? checks : checks.filter(check => check.name !== PATH || check.status !== 'pass');
    const worst = leads.reduce((most, check) => (!most || check.share > most.share ? check : most), /** @type {CableCheck | null} */ (null));
    const found = worstStatus(checks.map(check => check.status));
    const complete = Boolean(drop?.evaluated) && checks.some(check => check.name === 'Load');
    return {
      tag: String(cable?.tag ?? '').trim() || `Row ${index + 1}`,
      summed: Number(sources.feeds) > 1,
      size, lengthFt: length > 0 ? length : null,
      assumedLength: Number(cable?.length_assumed_ft) > 0 && Number(cable.length_assumed_ft) === length,
      power, checks, worst, missing,
      // One failed check settles it. A pass needs both.
      status: checks.length && (complete || found === 'fail') ? /** @type {any} */ (found) : 'na',
    };
  });
}

/** "3.58%, limit 3%". Never the share of the limit alone, which reads as the drop itself. @param {CableCheck} check */
export const againstLimit = check => `${withUnit(check.value, check.unit, check.unit === '%' ? 2 : 1)}, limit ${withUnit(check.limit, check.unit, check.unit === '%' ? undefined : 0)}`;

/** What the chip of a row says. @param {CheckedCable} cable */
export function chipText(cable) {
  if (cable.status === 'na') return cable.missing.length ? `No ${cable.missing[0]}` : 'Not checked';
  const worst = /** @type {CableCheck} */ (cable.worst);
  return `${worst.name} ${againstLimit(worst)}`;
}

/** In a sentence, for the title of the chip and a screen reader. @param {CheckedCable} cable */
export function cableInWords(cable) {
  const checks = cable.checks.map(check => `${check.name} ${againstLimit(check)}${check.highest ? `, and up to ${withUnit(check.highest, 'A', 1)} if all single-phase loads are on one phase` : ''}`);
  return `${cable.tag}. ${[...checks, ...(cable.missing.length ? [`Not entered: ${cable.missing.join(', ')}`] : [])].join('. ')}.`;
}

/**
 * The answer above the schedule.
 * @param {CheckedCable[]} checked
 * @param {Array<{ tag: string, text: string }>} [undersized] the rows whose size the schedule marks, with the reason
 * @param {string} [noLoadFlow] why the saved Load Flow study gave no currents
 * @returns {import('./answerModel.mjs').AnswerInput | null}
 */
export function describeCableChecks(checked, undersized = [], noLoadFlow = '') {
  // A control or signal cable without a load has nothing to check here.
  const counted = checked.filter(cable => cable.power || cable.checks.length);
  if (!checked.length) return null;
  if (!counted.length) return { status: 'na', headline: 'There is no power cable to check.', meaning: 'Control and signal cables count toward tray and conduit fill only.' };
  const fails = counted.filter(cable => cable.status === 'fail');
  const near = counted.filter(cable => cable.status === 'warn');
  const done = counted.filter(cable => cable.status !== 'na');
  const [worst] = [...done].sort((a, b) => /** @type {any} */ (b.worst).share - /** @type {any} */ (a.worst).share);
  const assumed = checked.filter(cable => cable.assumedLength).length;
  const summed = counted.filter(cable => cable.summed && cable.checks.length).length;
  const over = done.filter(cable => cable.checks.some(check => check.name === 'Load' && check.status === 'warn' && check.share > 1));
  // With an older Load Flow result these had a current until something was edited.
  const waiting = noLoadFlow && !/^No /.test(noLoadFlow) && counted.some(cable => cable.missing.includes('load current'));
  const small = undersized.length ? ` ${countOf(undersized.length, 'cables')} ${undersized.length === 1 ? 'has' : 'have'} a smaller size than the sizing rules ask for.` : '';
  const measures = ['Load', 'Voltage drop'].flatMap(name => {
    // A control circuit leads only where it is the one near or above its limit, as on the Voltage Drop page.
    const leads = ({ cable, check }) => (check.status === 'fail' ? 4 : check.status === 'warn' ? 2 : 0) + Number(cable.power);
    const found = counted.flatMap(cable => cable.checks.filter(check => check.name === name).map(check => ({ cable, check }))).sort((a, b) => leads(b) - leads(a) || b.check.share - a.check.share);
    const [top] = found;
    if (!top) return [];
    // The other kind has a bar of its own where its figure is the higher one, so that no bar calls itself the highest wrongly.
    const other = found.filter(entry => entry.cable.power !== top.cable.power).sort((a, b) => b.check.share - a.check.share)[0];
    const both = other?.check.share > top.check.share;
    const bar = (/** @type {typeof top} */ { cable, check }) => ({
      label: `${name === 'Load' ? 'Highest load' : 'Highest drop'} ${both ? `in one ${cable.power ? 'power' : 'control'} cable` : name === 'Load' ? '' : 'in one cable'}`.trim(),
      value: check.value, unit: check.unit, digits: name === 'Load' ? 1 : 2, max: check.limit, limitName: name === 'Load' ? 'ampacity' : 'limit', item: cable.tag,
    });
    return both ? [bar(top), bar(other)] : [bar(top)];
  });
  return {
    // The marked sizes keep their own reason, so they are no pass, also where the load and the length are fine.
    ...(!small && over.length && !fails.length ? { status: /** @type {'warn'} */ ('warn'), label: 'Look at the feeders' } : {}),
    ...(small && !fails.length && done.length ? { status: /** @type {'warn'} */ ('warn'), label: 'Look at the sizes' } : {}),
    headline: (fails.length
      ? `${countOf(fails.length, 'cables')} of ${counted.length} ${fails.length === 1 ? 'is' : 'are'} too small for the load or the length.`
      : !done.length ? 'No cable can be checked yet.'
        : over.length ? `${countOf(over.length, 'feeders')} may be too small. The loads ${over.length === 1 ? 'it feeds' : 'they feed'} add up to more than the ampacity, with every load at full load.`
        : `${done.length === counted.length ? (done.length === 1 ? 'The cable' : `All ${done.length}${done.every(cable => cable.power) ? ' power' : ''} cables`) : `${countOf(done.length, 'cables')} of ${counted.length}`} ${done.length === 1 ? 'carries its' : 'carry their'} load and ${done.length === 1 ? 'stays' : 'stay'} within the voltage drop limit.${near.length ? ` ${near.length} ${near.length === 1 ? 'is' : 'are'} near a limit.` : ''}`) + small,
    ...(done.length ? {} : { status: /** @type {'na'} */ ('na') }),
    measures,
    ...(worst && worst.status !== 'pass' ? { worst: { item: worst.tag, text: chipText(worst) } } : undersized.length ? { worst: undersized.map(({ tag, text }) => ({ item: tag, text }))[0] } : {}),
    coverage: { done: done.length, total: counted.length, unit: 'cables', missed: counted.filter(cable => cable.status === 'na').map(cable => ({ label: cable.tag, reason: `no ${cable.missing.join(' or ') || 'data'}` })) },
    meaning: 'Load is the current against the installed ampacity. The current comes from the row, a Load Flow result that is up to date, or the Load List. Breakers and fault damage are checked in the Design Rule Checker and Arc Flash pages.',
    next: [...(waiting ? [{ label: 'Run Load Flow again for the missing currents', href: 'loadFlow.html' }] : []), { label: 'Open Voltage Drop', href: 'voltagedropstudy.html' }, { label: 'Open the Design Rule Checker', href: 'designrulechecker.html' }],
    notes: [
      ...(waiting ? [`${noLoadFlow} Some cables here have no current until it is run again.`] : []),
      ...(undersized.length ? [`Marked sizes: ${undersized.slice(0, 5).map(({ tag, text }) => `${tag}, ${text}`).join('; ')}${undersized.length > 5 ? `; and ${undersized.length - 5} more` : ''}.`] : []),
      ...(summed ? [`${countOf(summed, 'cables')} ${summed === 1 ? 'has' : 'have'} no load of ${summed === 1 ? 'its' : 'their'} own, so the loads fed through ${summed === 1 ? 'it' : 'them'} were added up at full load, without demand factors and spread evenly over the phases. Enter the Est Load to use another current.`] : []),
      ...(assumed ? [`${countOf(assumed, 'cables')} ${assumed === 1 ? 'has' : 'have'} an assumed length, because the ends had no coordinates. Enter the measured length.`] : []),
      ...(done.length ? ['The ampacity here is NEC Table 310.16 corrected for the ambient and the number of conductors, and no more than the terminals allow: the 60 °C column for a circuit up to 100 A and 75 °C above that, where no terminal rating is entered (NEC 110.14(C)). Load Flow and the Design Rule Checker start from the 75 °C column, so they can show more for the same cable.'] : []),
    ],
  };
}

/** Worst first, then the ones that can't be checked, then the ones without a load. @param {CheckedCable[]} checked */
export const byNeed = checked => [...checked].sort((a, b) => rank(b) - rank(a));
/** @param {CheckedCable} cable */
const rank = cable => (cable.status === 'na' ? (cable.power ? 0.5 : -1) : cable.status === 'pass' ? /** @type {any} */ (cable.worst).share / 4 : /** @type {any} */ (cable.worst).share + 1);

