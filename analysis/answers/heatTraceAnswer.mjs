// @ts-check
/** What Heat Trace Sizing says for one run, and for the list of branches. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';
import { aOrAn, positive } from './sizingWords.mjs';

/** Watts lost, needed with the margin, and installed. @param {any} result */
export function heatBalance(result) {
  const needed = positive(result?.totalCircuitWatts);
  if (!needed) return null;
  const lost = needed / (positive(result.factors?.safetyFactor) ?? 1);
  return { lost, needed, margin: needed - lost, installed: positive(result.installedTotalWatts) ?? needed, marginPct: numberOrNull(result.safetyMarginPct) ?? 0 };
}

/** @param {number} watts */
const load = watts => (watts >= 10000 ? withUnit(watts / 1000, 'kW', 1) : withUnit(watts, 'W', 0));

/** @param {any} result the saved heatTraceSizing result, or a live one @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeHeatTrace(result) {
  const balance = heatBalance(result);
  if (!balance) return null;
  const { needed, installed } = balance;
  const amps = positive(result.installedLoadAmps) ?? (positive(result.voltageV) ? installed / Number(result.voltageV) : null);
  const length = positive(result.effectiveTraceLengthFt) ?? positive(result.lineLengthFt);
  const limit = positive(result.maxCircuitLengthFt);
  const tooLong = Boolean(length && limit && length > limit);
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
        : `Use ${runs ? `${runs}${rating}` : aOrAn(rating)} ${cable} cable: ${load(installed)}${amps ? `, ${withUnit(amps, 'A', 1)} at ${withUnit(Number(result.voltageV), 'V')}` : ''}.`,
    measures: [
      { label: 'Heat needed, with margin', value: needed, unit: 'W', digits: 0, max: installed, limitName: 'installed', warnAt: 1 },
      ...(length && limit ? [{ label: 'Length of the circuit', value: length, unit: 'ft', digits: 0, max: limit, limitName: 'allowed', warnAt: 1 }] : []),
    ],
    meaning: [
      short ? 'The pipe gets colder than you want. Use thicker insulation, a second run or a stronger cable.' : `${withUnit((installed / needed - 1) * 100, '%', 0)} is left over after the ${tidyNumber(balance.marginPct)}% margin.`,
      !short && tooLong ? `It needs ${load(installed)}${amps ? `, ${withUnit(amps, 'A', 1)}` : ''} in all.` : '',
      warnings.length ? `${countOf(warnings.length, 'warnings')} to look at: ${String(warnings[0]).replace(/\.?$/, '.')}` : '',
    ].filter(Boolean).join(' '),
    notes: ['A first size. Check it against the maker’s output curves, start current and circuit lengths.'],
    next: [],
  };
}

/** @param {any} branches the saved heatTraceSizingCircuits list @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeHeatTraceBranches(branches) {
  const rows = (Array.isArray(branches) ? branches : []).filter(branch => heatBalance(branch?.result));
  if (!rows.length) return null;
  const watts = rows.reduce((sum, branch) => sum + /** @type {any} */ (heatBalance(branch.result)).installed, 0);
  const bad = rows.filter(branch => describeHeatTrace({ ...branch.result, warnings: [] })?.headline.startsWith('The '));
  return {
    status: bad.length ? 'fail' : 'info', ...(bad.length ? {} : { label: 'Load' }),
    headline: bad.length ? `${bad.length} of ${countOf(rows.length, 'branches', 'branch')} ${bad.length === 1 ? 'is' : 'are'} too weak or too long: ${bad.slice(0, 3).map(branch => branch.name).join(', ')}.`
      : `${countOf(rows.length, 'branches', 'branch')} of heat trace take ${load(watts)} together.`,
    meaning: 'They all run on the coldest day, so count all of them in the panel and the generator.', next: [],
  };
}
