// @ts-check
/** What the dissimilar metals screening says: which metal corrodes, how fast by estimate, and how long the allowance lasts. */
import { tidyNumber, withUnit } from '../answerModel.mjs';

/** Where the study's own severity steps up (severityFromRate in analysis/dissimilarMetalsModel.mjs), in mm per year. */
export const SEVERITY_FROM = Object.freeze({ Negligible: 0, Low: 0.01, Moderate: 0.05, High: 0.2, Severe: 0.5 });
const STATUS = /** @type {Record<string, 'pass' | 'warn' | 'fail'>} */ ({ Negligible: 'pass', Low: 'pass', Moderate: 'warn', High: 'fail', Severe: 'fail' });

/** @param {any} severity @returns {import('../answerModel.mjs').AnswerStatus} */
export const severityStatus = severity => STATUS[severity] || 'info';

/** @param {any} result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeDissimilarMetals(result) {
  if (!result?.severity || !Number.isFinite(result.drivingPotentialV)) return null;
  const compatibility = result.potentialCompatibility || { limitV: 0.25, exceedsLimit: result.drivingPotentialV > 0.25 };
  const risk = severityStatus(result.severity);
  const status = risk === 'pass' && compatibility.exceedsLimit ? 'warn' : risk;
  const rate = result.corrosionRateMmYearExact ?? result.corrosionRateMmYear ?? 0;
  // Infinity is stored as null: at this rate nothing is used up.
  const life = Number.isFinite(result.estimatedLifeYears) ? result.estimatedLifeYears : null;
  const allowance = result.input?.corrosionAllowanceMm;
  const lasts = life === null ? 'The estimate finds no loss of metal.' : `By estimate the ${withUnit(allowance, 'mm')} allowance lasts about ${life < 1 ? `${tidyNumber(life * 12)} months` : `${tidyNumber(life)} years`}.`;
  return {
    status,
    label: `${result.severity} risk${status !== risk ? ', but far apart' : ''}`,
    headline: result.samePotentialGroup ? `These two metals are close enough that neither is known to corrode first. ${lasts}` : `${result.anodicMetal} corrodes first where it touches ${result.cathodicMetal}. ${lasts}`,
    measures: [
      { label: 'Gap between the metals', value: result.drivingPotentialV, unit: 'V', max: compatibility.limitV, limitName: 'limit', warnAt: 1, status: compatibility.exceedsLimit ? 'fail' : 'pass' },
      { label: 'Estimated loss of metal', value: rate, unit: 'mm a year', max: SEVERITY_FROM.High, limitName: 'high from', status: risk },
      { label: 'Allowance lasts', value: life, unit: 'years', note: life === null ? 'Nothing is used up in this estimate.' : 'Plan the first inspection at half of this.', status: 'info' },
    ],
    meaning: `This is an estimate to compare choices, not a measured corrosion rate. ${compatibility.exceedsLimit ? 'NASA-STD-6012A treats metals more than 0.25 V apart as a bad pair unless a test shows otherwise.' : ''}`.trim(),
    next: [
      ...(status === 'pass' ? [] : [{ label: 'See what to do', action: 'actions' }, { label: 'Compare the kinds of isolation', action: 'isolation' }]),
      { label: 'See the inspection dates', action: 'milestones' },
    ],
  };
}
