// @ts-check
/** What Heat Trace Sizing says for one run, and for the list of branches. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';
import { withCheckedOutput } from '../heatTraceSizing.mjs';
import { aOrAn, positive } from './sizingWords.mjs';

/** Watts lost, needed with the margin, and installed on the pipe. Installed is null while the cable is Incomplete. @param {any} saved */
export function heatBalance(saved) {
  const result = withCheckedOutput(saved);
  const needed = positive(result?.totalCircuitWatts);
  if (!needed) return null;
  const lost = needed / (positive(result.factors?.safetyFactor) ?? 1);
  return { lost, needed, margin: needed - lost, installed: result.outputBasis === 'incomplete' ? null : positive(result.installedHeatWatts) ?? positive(result.installedTotalWatts) ?? needed, marginPct: numberOrNull(result.safetyMarginPct) ?? 0 };
}

/** @param {number} watts */
const load = watts => (watts >= 10000 ? withUnit(watts / 1000, 'kW', 1) : withUnit(watts, 'W', 0));

/** What the circuit takes from the panel: the rating of the cable over its whole length. @param {any} result @returns {number | null} */
export const connectedWatts = result => (withCheckedOutput(result)?.outputBasis === 'incomplete' ? null : positive(result?.installedTotalWatts) ?? positive(result?.totalCircuitWatts));

/** @param {any} result @param {number} needed @param {boolean} tooLong @param {import('../answerModel.mjs').MeasureInput[]} lengthMeasure @returns {import('../answerModel.mjs').AnswerInput} */
function describeIncomplete(result, needed, tooLong, lengthMeasure) {
  const runs = Number(result.traceRunCount) > 1;
  const perRun = withUnit(Number(result.requiredPerRunWPerFt) || Number(result.requiredWPerFt) / (Number(result.traceRunCount) || 1), 'W/ft', 1);
  const gap = String(result.warnings[0] || '').replace(/^.*To go on, /, '').replace(/^[a-z]/, letter => letter.toUpperCase());
  return {
    ...(tooLong ? {} : { status: /** @type {const} */ ('warn'), label: 'Incomplete' }),
    headline: `${tooLong ? 'The circuit is too long, and the cable is not checked.' : 'The cable is not checked.'} ${runs ? 'Each run' : 'It'} has to give at least ${perRun} on the warm pipe.`,
    measures: [
      { label: 'Heat needed, with margin', value: needed, unit: 'W', digits: 0 },
      { label: 'Heat installed', value: null, note: 'Needs the output of the cable at the temperature of the pipe.' },
      ...lengthMeasure,
    ],
    meaning: `${gap} This type is rated at 50 °F (10 °C) and gives less heat on a warmer pipe, so its rating alone can't show that the pipe stays warm.`,
    notes: ['The curve is in the data sheet of the cable: read the W/ft at the temperature you hold.'],
    next: [],
  };
}

/** @param {any} saved the saved heatTraceSizing result, or a live one @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeHeatTrace(saved) {
  const result = withCheckedOutput(saved);
  const balance = heatBalance(result);
  if (!balance) return null;
  const { needed, installed } = balance;
  const watts = connectedWatts(result);
  const amps = positive(result.installedLoadAmps) ?? (watts && positive(result.voltageV) ? watts / Number(result.voltageV) : null);
  const length = positive(result.effectiveTraceLengthFt) ?? positive(result.lineLengthFt);
  const limit = positive(result.maxCircuitLengthFt);
  const tooLong = Boolean(length && limit && length > limit);
  /** @type {import('../answerModel.mjs').MeasureInput[]} */
  const lengthMeasure = length && limit ? [{ label: 'Length of the circuit', value: length, unit: 'ft', digits: 0, max: limit, limitName: 'allowed', warnAt: 1 }] : [];
  if (installed === null || watts === null) return describeIncomplete(result, needed, tooLong, lengthMeasure);
  const short = installed < needed;
  const runs = Number(result.traceRunCount) > 1 ? `${countOf(Number(result.traceRunCount), 'runs')} of ` : '';
  const rating = withUnit(Number(result.recommendedCableRatingWPerFt), 'W/ft');
  const cable = String(result.heatTraceCableTypeLabel || 'heat trace').toLowerCase();
  const warnings = Array.isArray(result.warnings) ? result.warnings : [];
  const circuits = tooLong ? Math.ceil(Number(length) / Number(limit)) : 1;
  return {
    ...(short || tooLong ? {} : warnings.length ? { status: /** @type {const} */ ('warn'), label: 'Check the warnings' } : { label: 'Warm enough' }),
    headline: short ? `The heat trace is too weak: it gives ${load(installed)} of the ${load(needed)} needed.`
      : tooLong ? `The circuit is too long. Split it into ${countOf(circuits, 'circuits')}.`
        : `Use ${runs ? `${runs}${rating}` : aOrAn(rating)} ${cable} cable: ${load(watts)}${amps ? `, ${withUnit(amps, 'A', 1)} at ${withUnit(Number(result.voltageV), 'V')}` : ''}.`,
    measures: [
      { label: 'Heat needed, with margin', value: needed, unit: 'W', digits: 0, max: installed, limitName: 'installed', warnAt: 1 },
      ...lengthMeasure,
    ],
    meaning: [
      short ? 'The pipe gets colder than you want. Use thicker insulation, a second run or a stronger cable.' : `${withUnit((installed / needed - 1) * 100, '%', 0)} is left over after the ${tidyNumber(balance.marginPct)}% margin.`,
      result.outputBasis === 'entered' ? `On the warm pipe each run gives ${withUnit(Number(result.cableOutputWPerFt), 'W/ft')}, as you entered it. The load is the rating, because a cold start takes more.` : '',
      !short && tooLong ? `It needs ${load(watts)}${amps ? `, ${withUnit(amps, 'A', 1)}` : ''} in all.` : '',
      warnings.length ? `${countOf(warnings.length, 'warnings')} to look at: ${String(warnings[0]).replace(/\.?$/, '.')}` : '',
    ].filter(Boolean).join(' '),
    notes: ['A first size. Check it against the maker’s start current and circuit lengths.'],
    next: [],
  };
}

/** @param {any} branches the saved heatTraceSizingCircuits list @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeHeatTraceBranches(branches) {
  const rows = (Array.isArray(branches) ? branches : []).filter(branch => heatBalance(branch?.result));
  if (!rows.length) return null;
  const watts = rows.reduce((sum, branch) => sum + (connectedWatts(branch.result) ?? 0), 0);
  const open = rows.filter(branch => connectedWatts(branch.result) === null);
  const bad = rows.filter(branch => describeHeatTrace({ ...branch.result, warnings: [] })?.headline.match(/^The (heat trace is too weak|circuit is too long)/));
  return {
    status: bad.length ? 'fail' : open.length ? 'warn' : 'info', ...(bad.length ? {} : { label: open.length ? 'Incomplete' : 'Load' }),
    headline: bad.length ? `${bad.length} of ${countOf(rows.length, 'branches', 'branch')} ${bad.length === 1 ? 'is' : 'are'} too weak or too long: ${bad.slice(0, 3).map(branch => branch.name).join(', ')}.`
      : open.length ? `${open.length} of ${countOf(rows.length, 'branches', 'branch')} ${open.length === 1 ? 'needs' : 'need'} the output of the cable on the warm pipe: ${open.slice(0, 3).map(branch => branch.name).join(', ')}. The others take ${load(watts)} together.`
      : `${countOf(rows.length, 'branches', 'branch')} of heat trace take ${load(watts)} together.`,
    meaning: 'They all run on the coldest day, so count all of them in the panel and the generator.', next: [],
  };
}
