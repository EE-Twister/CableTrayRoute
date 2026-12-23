// @ts-check
/** What Load Flow, Short Circuit and Arc Flash say, from their saved results. */
import { countOf, numberOrNull, pairWithUnit, tidyNumber, withUnit } from '../answerModel.mjs';
import { ppeCategoryForEnergy, nextStandardAicKa } from '../../src/components/resultViz.mjs';
import { arcFlashReadinessLabel, arcFlashResultEntries, isArcFlashLabelEligible, isArcFlashResultPlausible } from '../../studies/arcFlashReadiness.mjs';
import { enteredInterruptingRatingKA } from '../equipmentRatings.mjs';
import { interruptingDuty } from '../interruptingDuty.mjs';
import { openPlaceSentences, placesBehindOpenDevices } from '../openDevicePlaces.mjs';
import { busStatusLabel, isUnsolvedBus } from '../loadFlowBusStatus.mjs';

/** @typedef {import('../answerModel.mjs').AnswerInput} AnswerInput */
/** @typedef {import('../studyAnswers.mjs').AnswerContext} AnswerContext */

// ANSI C84.1 Range A for service voltage, plus or minus 5%, as the Load Flow bars already use.
// They read "review" past 3%, which is 0.6 of the way to the limit.
const VOLTAGE = { min: 0.95, max: 1.05, warnAt: 0.6 };

/** @template T @param {T[]} rows @param {(row: T) => number | null} sizeOf @returns {T | null} the row with the largest size */
function largest(rows, sizeOf) {
  /** @type {T | null} */
  let best = null;
  let size = -Infinity;
  rows.forEach(row => { const next = sizeOf(row); if (next !== null && next > size) { best = row; size = next; } });
  return best;
}

const withPhase = (name, row) => (['A', 'B', 'C'].includes(row?.phase) ? `${name} phase ${row.phase}` : name);
const busName = bus => String(bus?.displayLabel || bus?.label || bus?.name || bus?.ref || bus?.id || 'a bus');

/**
 * The cables and transformers of a solved network without a rating, as a value that wasn't checked: nobody held their
 * load against anything, so a result that leaves them out is no full pass. Empty when each one has a rating.
 * @param {any} result a load flow @returns {import('../answerModel.mjs').MeasureInput[]}
 */
export function unratedMeasure(result) {
  const labels = new Map((result?.summary?.branchConnections || []).filter(branch => /cable|busway|transformer/i.test(`${branch.componentType} ${branch.componentSubtype}`)).map(branch => [branch.componentId, branch.componentLabel || branch.componentName]));
  const names = [...new Set((Array.isArray(result?.lines) ? result.lines : []).filter(line => labels.has(line.componentId ?? line.id) && numberOrNull(line.loadingPct ?? line.loading_pct) === null)
    .map(line => String(line.componentLabel || labels.get(line.componentId ?? line.id) || line.id)))];
  return !names.length ? [] : [{
    label: `Load on ${countOf(names.length, 'cables or transformers', 'cable or transformer')} without a rating`, value: null,
    note: `No ampacity or kVA rating on the One-Line: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}.`,
  }];
}

/** @param {any} result a saved loadFlow result @param {AnswerContext} [context] `coverage` from the shared coverage reader takes the place of the one worked out here @returns {AnswerInput | null} */
export function describeLoadFlow(result, context = {}) {
  /** @type {any[]} */
  const buses = Array.isArray(result?.buses) ? result.buses : [];
  if (!buses.length) return null;
  if (result.converged === false) return { status: 'na', headline: 'The study found no solution, so there are no voltages to check.', next: [{ label: 'Check the One-Line', href: 'oneline.html' }] };
  const solved = buses.filter(bus => !isUnsolvedBus(bus) && numberOrNull(bus.Vm) !== null);
  const unsolved = buses.filter(bus => !solved.includes(bus));
  const ids = rows => new Set(rows.map(bus => String(bus.id))).size;
  const worst = largest(solved, bus => Math.abs(bus.Vm - 1));
  const labels = new Map((result.summary?.branchConnections || []).map(branch => [branch.componentId, branch.componentLabel || branch.componentName]));
  /** @type {any} */
  const loaded = largest(Array.isArray(result.lines) ? result.lines : [], line => numberOrNull(line.loadingPct ?? line.loading_pct));
  const loadedName = loaded ? withPhase(String(loaded.componentLabel || labels.get(loaded.componentId ?? loaded.id) || loaded.id), loaded) : '';
  const out = new Set(solved.filter(bus => bus.Vm < VOLTAGE.min || bus.Vm > VOLTAGE.max).map(bus => String(bus.id))).size;
  const loading = loaded ? numberOrNull(loaded.loadingPct ?? loaded.loading_pct) : null;
  const unrated = unratedMeasure(result);
  const served = numberOrNull(result.summary?.totalLoadKW);
  const lost = numberOrNull(result.summary?.unservedLoadKW) ?? (unsolved.reduce((sum, bus) => sum + (numberOrNull(bus.unservedKW) ?? 0), 0) || null);
  const volts = worst && numberOrNull(worst.voltageV);
  const nominal = worst && volts && worst.Vm > 0 ? volts / worst.Vm : null;
  const overload = loading !== null && loading > 100;
  return {
    headline: !worst ? 'No bus has a voltage.'
      : `${out ? `${countOf(out, 'buses')} ${out === 1 ? 'is' : 'are'} outside 0.95 to 1.05 pu.` : 'Every solved bus is between 0.95 and 1.05 pu.'}${overload ? ` ${loadedName} carries ${tidyNumber(loading, 0)}% of its rating.` : ` The voltage furthest from normal is ${worst.Vm.toFixed(3)} pu at ${withPhase(busName(worst), worst)}.`}`,
    measures: [
      { label: 'Voltage furthest from normal', value: worst ? worst.Vm : null, unit: 'pu', digits: 3, ...VOLTAGE, item: worst ? withPhase(busName(worst), worst) : '' },
      ...(loading !== null ? [{ label: 'Highest load on a cable or transformer', value: loading, unit: '%', digits: 0, max: 100, item: loadedName, limitName: 'rating' }] : []),
      ...unrated,
    ],
    worst: overload ? { item: loadedName, text: `${tidyNumber(loading, 0)}% of its rating` } : worst ? { item: withPhase(busName(worst), worst), text: `${worst.Vm.toFixed(3)} pu` } : null,
    coverage: context.coverage || {
      done: ids(solved), total: ids(buses), unit: 'buses',
      ...(lost ? { text: `${ids(solved)} of ${countOf(ids(buses), 'buses')} solved. ${withUnit(served, 'kW', 1)} served, ${withUnit(lost, 'kW', 1)} not.` } : {}),
      missed: unsolved.map(bus => ({ label: busName(bus), reason: busStatusLabel(bus).toLowerCase() || 'no voltage' })),
    },
    meaning: nominal && worst && Math.round(volts || 0) !== Math.round(nominal)
      ? `${busName(worst)} runs at about ${withUnit(volts, 'V', 0)} instead of ${withUnit(nominal, 'V', 0)}.${worst.Vm < VOLTAGE.min ? ' Motors there draw more current and run hotter.' : ''}` : '',
    next: [
      ...(out || overload ? [{ label: 'See it on the One-Line', href: 'oneline.html' }] : []),
      { label: 'Check the voltage drop', href: 'voltagedropstudy.html' },
    ],
  };
}

/** The locations of a fault study that hold a three-phase current. @param {any} result @returns {Array<[string, any]>} */
const faultEntries = result => Object.entries(result || {}).filter(([id, row]) => !id.startsWith('_') && row && typeof row === 'object' && 'threePhaseKA' in row);

/** Which of the places shown are off because a device is open. @param {any[]} components @param {any[]} rows @param {string} value */
const behindOpenDevices = (components, rows, value) => openPlaceSentences(placesBehindOpenDevices(components), rows.map(row => row.id), value);

/** @param {any} result a saved shortCircuit result @param {AnswerContext} [context] with the One-Line `components`, each fault is held against the rating entered there @returns {AnswerInput | null} */
export function describeShortCircuit(result, { components = [] } = {}) {
  const entries = faultEntries(result);
  if (!entries.length) return null;
  const byId = new Map(components.map(component => [String(component?.id), component]));
  const rows = entries.map(([id, row]) => {
    const component = byId.get(id) || null;
    const ratingKA = component ? enteredInterruptingRatingKA(component) : null;
    const duty = interruptingDuty(row, { component, ratingKA });
    const kA = numberOrNull(row.threePhaseKA);
    return { id, name: String(row.equipmentTag || id), kA, dutyKA: duty?.dutyKA ?? kA, ratingKA, review: Boolean(ratingKA && duty?.needsReview && (duty.dutyKA <= ratingKA)) };
  });
  const highest = largest(equipmentFirst(rows, components), row => row.kA);
  const rated = rows.filter(row => row.ratingKA && row.dutyKA !== null && !row.review);
  const tightest = largest(rated, row => Number(row.dutyKA) / Number(row.ratingKA));
  const over = rated.filter(row => Number(row.dutyKA) > Number(row.ratingKA));
  const missed = rows.filter(row => !rated.includes(row)).map(row => ({ label: row.name, reason: row.kA === null ? 'no fault current could be worked out' : row.review ? 'its rating needs a review at this X/R or voltage' : 'no interrupting rating is entered' }));
  if (!highest) return { status: 'na', headline: 'No fault current could be worked out at any location.', coverage: { done: 0, total: rows.length, unit: 'locations', missed }, next: [{ label: 'Complete the One-Line', href: 'oneline.html' }] };
  const needs = nextStandardAicKa(highest.kA);
  const top = `The highest three-phase fault is ${withUnit(highest.kA, 'kA', 1)} at ${highest.name}.`;
  return {
    ...(tightest ? {} : { status: /** @type {'info'} */ ('info') }),
    headline: over.length ? `${countOf(over.length, 'locations')} ${over.length === 1 ? 'has' : 'have'} more fault current than ${over.length === 1 ? 'its' : 'their'} rating. ${top}`
      : tightest ? `Every rating that is entered covers its fault current. ${top}` : top,
    measures: tightest
      ? [{ label: 'Fault duty closest to its rating', value: tightest.dutyKA, unit: 'kA', digits: 1, max: tightest.ratingKA, item: tightest.name, limitName: 'rating' }]
      : [{ label: 'Highest three-phase fault', value: highest.kA, unit: 'kA', digits: 1, item: highest.name }],
    worst: tightest ? { item: tightest.name, text: pairWithUnit(tightest.dutyKA, tightest.ratingKA, 'kA', 1).join(' against a rating of ') } : { item: highest.name, text: withUnit(highest.kA, 'kA', 1) },
    coverage: { done: rated.length, total: rows.length, unit: 'locations', missed, ...(rated.length < rows.length ? { text: `${tidyNumber(rated.length, 0)} of ${countOf(rows.length, 'locations')} compared with a rating.` } : {}) },
    meaning: needs ? `Equipment at ${highest.name} needs an interrupting rating of at least ${needs} kA, the next standard size.` : `The fault at ${highest.name} is above every standard rating.`,
    next: [
      ...(over.length ? [{ label: 'See the equipment ratings', href: 'equipmentevaluation.html' }] : []),
      ...(missed.length ? [{ label: 'Enter ratings on the One-Line', href: 'oneline.html' }] : []),
      { label: 'Run Arc Flash', href: 'arcFlash.html' },
    ],
    notes: behindOpenDevices(components, rows, 'fault current'),
  };
}

/** Ids of the drawn sources. @param {any[]} components */
const sourceIds = components => new Set(components.filter(component => /source|utility/i.test(`${component?.type} ${component?.subtype}`)).map(component => String(component.id)));
/** Equipment first: where a source and the switchboard behind it have the same value, people work on the switchboard. @template T @param {Array<T & { id: string }>} rows @param {any[]} components */
const equipmentFirst = (rows, components) => { const sources = sourceIds(components); return [...rows].sort((a, b) => Number(sources.has(a.id)) - Number(sources.has(b.id))); };

/** The IEC 60909 page keeps the same rows as Short Circuit, but no other page reads them. @param {any} result @param {AnswerContext} [context] @returns {AnswerInput | null} */
export function describeIec60909(result, context = {}) {
  const answer = describeShortCircuit(result, context);
  if (!answer) return null;
  const minimum = Object.values(result).some(row => row?.studyOptions?.cMode === 'min');
  return {
    ...answer,
    // A minimum fault is for the protection. Holding it against an interrupting rating would pass equipment it shouldn't.
    ...(minimum ? { status: /** @type {'info'} */ ('info'), headline: answer.headline.replace(/^.*(The highest three-phase fault)/, '$1').replace('fault is', 'minimum fault is'), measures: [], worst: null, coverage: null, meaning: 'Protection has to pick this current up. For interrupting and peak ratings, run the maximum.' } : {}),
    notes: [...(answer.notes || []), 'Arc Flash and Equipment Evaluation take their fault currents from the Short Circuit page, not from here.'],
    next: [{ label: 'Open Short Circuit', href: 'shortCircuit.html' }],
  };
}

const DANGER_CAL = 40;
/** To one decimal, never down: 6.62 rounded to 6.6 would name clothing that is rated too low. @param {number} rating */
export const roundedUp = rating => Math.ceil(rating * 10 - 1e-6) / 10;
const MM_PER_FOOT = 304.8;

/** @param {any} result a saved arcFlash result @param {AnswerContext} [context] @returns {AnswerInput | null} */
export function describeArcFlash(result, { components = [] } = {}) {
  const entries = arcFlashResultEntries(result);
  if (!entries.length) return null;
  const rows = entries.map(([id, row]) => ({ id, name: String(row.equipmentTag || id), row, energy: isArcFlashResultPlausible(row) ? numberOrNull(row.incidentEnergy) : null, ready: isArcFlashLabelEligible(row) }));
  const worst = largest(equipmentFirst(rows, components), item => item.energy);
  const ready = rows.filter(item => item.ready);
  const missed = rows.filter(item => !item.ready).map(item => ({ label: item.name, reason: arcFlashReadinessLabel(item.row).toLowerCase() }));
  const coverage = { done: ready.length, total: rows.length, unit: 'locations', missed, ...(missed.length ? { text: `${tidyNumber(ready.length, 0)} of ${countOf(rows.length, 'locations')} ${ready.length === 1 ? 'has' : 'have'} every input. The others rest on assumptions, so they can’t be used for labels.` } : {}) };
  const next = [...(missed.length ? [{ label: 'Complete the inputs on the One-Line', href: 'oneline.html' }] : []), { label: 'Look at the clearing times in TCC', href: 'tcc.html' }];
  if (!worst || worst.energy === null) return { status: 'na', headline: 'No location has an incident energy that can be used.', coverage, next };
  const energy = worst.energy;
  const guessed = rows.filter(item => item.row.calculationInputs?.clearingTimeSource === 'default-assumption').length;
  const guess = guessed ? ` ${guessed === rows.length ? 'It rests' : 'Some places rest'} on an assumed trip time of 0.2 s, at ${tidyNumber(guessed, 0)} of ${countOf(rows.length, 'places')}.` : '';
  const over = rows.filter(item => (item.energy ?? 0) > DANGER_CAL).length;
  const small = ppeCategoryForEnergy(energy).rank === 0;
  const rating = numberOrNull(worst.row.minimumArcRatingCalCm2) || energy;
  const boundary = numberOrNull(worst.row.boundary);
  return {
    status: over ? 'fail' : small ? 'pass' : 'warn',
    label: over ? 'Above 40 cal/cm²' : small ? 'Below 1.2 cal/cm²' : 'Arc-rated PPE needed',
    headline: `${over ? `${countOf(over, 'locations')} ${over === 1 ? 'is' : 'are'} above ${DANGER_CAL} cal/cm². The highest is ${withUnit(energy, 'cal/cm²', 1)} at ${worst.name}.`
      : `The highest incident energy is ${withUnit(energy, 'cal/cm²', 1)} at ${worst.name}.`}${guess}`,
    measures: [{ label: 'Highest incident energy', value: energy, unit: 'cal/cm²', digits: 1, max: DANGER_CAL, scale: 'log', from: Math.min(1, 10 ** Math.floor(Math.log10(Math.max(energy, 0.01)))), item: worst.name, warnAt: 1.2 / DANGER_CAL }],
    worst: { item: worst.name, text: `${withUnit(energy, 'cal/cm²', 1)}${boundary ? `, boundary ${withUnit(boundary / MM_PER_FOOT, 'ft', 1)} (${withUnit(boundary, 'mm', 0)})` : ''}` },
    coverage,
    meaning: over ? 'Energized work is generally not permitted above 40 cal/cm². A faster trip or a lower fault current brings the energy down.'
      : small ? 'A second-degree burn on bare skin starts at about 1.2 cal/cm².'
        : `Work there needs clothing and PPE with an arc rating of at least ${withUnit(roundedUp(rating), 'cal/cm²', 1)}.${boundary ? ` So does everyone within ${withUnit(boundary / MM_PER_FOOT, 'ft', 1)} of it.` : ''}`,
    next,
    notes: behindOpenDevices(components, rows.filter(item => item.energy !== null), 'incident energy'),
  };
}
