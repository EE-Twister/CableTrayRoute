// @ts-check
/**
 * What a lightning study says. Two things have to hold: the terminals cover the roof and the design checks pass, and the
 * protection class stops as large a share of the strikes as the accepted rate asks for. One can hold without the other.
 */
import { countOf, tidyNumber } from '../answerModel.mjs';

/** "about one strike every 7.1 years" or "about 3 strikes a year". @param {number} perYear */
export function sayStrikes(perYear) {
  if (!(perYear > 0)) return 'no strikes';
  if (perYear > 1) return `about ${tidyNumber(perYear)} strikes a year`;
  const years = 1 / perYear;
  return `about one strike every ${tidyNumber(years >= 10 ? Math.round(years) : years)} years`;
}

/** The share of strikes that the class stops, in percent, or null when more than class I is asked for. */
const CLASS_STOPS = /** @type {Record<string, number>} */ ({ I: 98, II: 95, III: 90, IV: 80 });

/** Does the class stop enough of the strikes for the accepted rate? @param {any} result */
export const riskTargetMet = result => !result?.lpl?.required || result.lpl.efficiency * 100 <= (CLASS_STOPS[result.lpl.level] ?? 0) + 1e-9;

/** @param {any} result of runLightningProtection() @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeLightning(result) {
  if (!result?.lpl || !(result.expectedStrikesPerYear >= 0)) return null;
  const { lpl, expectedStrikesPerYear: strikes, tolerableFrequency: accepted } = result;
  const rate = `The structure can expect ${sayStrikes(strikes)}.`;
  const accept = `${tidyNumber(accepted)} a year is accepted, which is ${sayStrikes(accepted)}.`;
  /** @type {import('../answerModel.mjs').MeasureInput} */
  const strikeMeasure = { label: 'Expected strikes', value: strikes, unit: 'a year', max: accepted, limitName: 'accepted', status: lpl.required ? 'info' : 'pass' };
  const arrester = result.arrester;
  const arresterNext = arrester ? [] : [{ label: 'Check an incoming line above 1 kV', action: 'arrester' }];
  if (!lpl.required) {
    return {
      status: 'pass', label: 'Below the accepted rate',
      headline: `${rate} ${accept} This screening asks for no air terminals.`,
      measures: [strikeMeasure],
      meaning: 'It compares the direct strikes only. Bonding, surge protection and the full risk assessment of IEC 62305-2 are not part of it.',
      next: [{ label: 'Check the ground grid', href: 'groundgrid.html' }, ...arresterNext],
    };
  }
  const isArray = result.protectionMethod === 'roof-array';
  const checks = result.designCompliance?.criteria || [];
  const failed = checks.filter((/** @type {any} */ item) => !item.pass);
  const covered = result.coverageComplete === true;
  const others = failed.filter((/** @type {any} */ item) => item.id !== 'rolling-sphere');
  const layoutOk = covered && !failed.length;
  const riskOk = riskTargetMet(result);
  const stops = CLASS_STOPS[lpl.level];
  const needs = Math.round(lpl.efficiency * 1000) / 10;
  const layoutText = layoutOk ? 'The layout passes.'
    : [covered ? '' : `The layout leaves part of the ${isArray ? 'roof' : 'structure'} open to a strike.`,
      others.length === 1 ? `One design check fails: ${others[0].label.charAt(0).toLowerCase()}${others[0].label.slice(1)}.` : others.length ? `${others.length} design checks fail.` : ''].filter(Boolean).join(' ');
  const riskText = riskOk ? `Class ${lpl.level} stops ${stops}% of the strikes, and ${tidyNumber(needs)}% is needed.`
    : `The risk target is not met: ${needs >= 100 ? 'almost all' : `${tidyNumber(needs)}%`} of the strikes must be stopped, and class ${lpl.level} stops ${stops}%.`;
  return {
    status: layoutOk && riskOk ? 'pass' : 'fail',
    label: layoutOk ? (riskOk ? 'Passes this screening' : 'Risk target not met') : undefined,
    headline: `${layoutText} ${riskText}`,
    measures: [
      { ...strikeMeasure, note: `${sayStrikes(strikes).replace(/^a/, 'A')}. ${accept}` },
      { label: 'Strikes that must be stopped', value: needs, unit: '%', digits: 1, max: stops, limitName: `class ${lpl.level} stops`, status: riskOk ? 'pass' : 'fail' },
      Number.isFinite(result.requiredCoverageRadiusM) && Number.isFinite(result.mastProtectiveRadiusM)
        ? { label: isArray ? 'Roof point farthest from a terminal' : 'Farthest point from the mast', value: result.requiredCoverageRadiusM, unit: 'm', digits: 1, max: Math.max(0, result.mastProtectiveRadiusM), limitName: 'protected out to', status: covered ? 'pass' : 'fail' }
        : { label: 'Coverage', value: null, note: 'The coverage was not worked out.' },
    ],
    coverage: checks.length ? { done: checks.length, total: checks.length, text: failed.length ? `${checks.length - failed.length} of ${countOf(checks.length, 'design checks')} of NFPA 780 and UL 96A pass.` : `All ${checks.length} design checks of NFPA 780 and UL 96A pass.` }
      : { done: 0, total: 0, text: 'The design checks of NFPA 780 and UL 96A were not part of this study.' },
    meaning: `${riskOk ? '' : 'Air terminals alone can\'t reach this target. Bonding and surge protection lower the risk further, and the full assessment of IEC 62305-2 counts them. '}${layoutOk ? 'The assumptions listed below still have to be true on site.' : 'Raise the tips, or put the terminals closer together.'}`,
    next: [
      ...(layoutOk ? [] : [{ label: 'See the failed checks', action: failed.length ? 'checks' : 'drawing' }]),
      ...(riskOk ? [] : [{ label: 'See what to add', action: 'guidance' }]),
      { label: 'Check the ground grid', href: 'groundgrid.html' }, ...arresterNext,
    ].slice(0, 3),
  };
}
