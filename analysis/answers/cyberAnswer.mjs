// @ts-check
/** What the cyber compliance screening says: how much of the evidence is there, and which device and which rule miss the most. */
import { countOf } from '../answerModel.mjs';

/** @param {any} result of runCyberComplianceStudy() @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeCyberCompliance(result) {
  const assessments = result?.assessments || [];
  if (!assessments.length) return null;
  const { pass = 0, gap = 0, review = 0, assetsWithGaps = 0 } = result.summary || {};
  const total = pass + gap + review;
  const gapsOf = (/** @type {any} */ item) => item.checks.filter((/** @type {any} */ check) => check.status === 'gap').length;
  const worst = assessments.reduce((/** @type {any} */ a, /** @type {any} */ b) => (gapsOf(b) > gapsOf(a) ? b : a));
  /** @type {Map<string, number>} */
  const byRule = new Map();
  assessments.forEach((/** @type {any} */ item) => item.checks.forEach((/** @type {any} */ check) => byRule.set(check.standard, (byRule.get(check.standard) || 0) + (check.status === 'pass' ? 1 : 0))));
  const [rule, held] = [...byRule].reduce((low, entry) => (entry[1] < low[1] ? entry : low));
  const devices = countOf(assessments.length, 'devices');
  return {
    status: gap ? 'warn' : review ? 'warn' : 'pass',
    label: gap ? 'Evidence missing' : review ? 'One look left' : 'Evidence recorded',
    headline: gap ? `${assetsWithGaps} of ${devices} ${assetsWithGaps === 1 ? 'has' : 'have'} evidence missing, ${countOf(gap, 'entries')} in all.`
      : review ? `No evidence is missing, but ${countOf(review, 'entries')} still need a decision.` : `The evidence for ${assessments.length === 1 ? 'the device' : `all ${devices}`} is recorded.`,
    measures: [
      { label: 'Evidence recorded', value: pass, unit: `of ${total} entries`, digits: 0, min: total, limitName: 'complete with', warnAt: 1, status: pass === total ? 'pass' : 'warn', from: 0, to: total },
      { label: 'Rule with the least evidence', item: rule, value: held, unit: `of ${devices}`, digits: 0, min: assessments.length, limitName: 'complete with', warnAt: 1, status: held === assessments.length ? 'pass' : 'warn', from: 0, to: assessments.length },
    ],
    worst: gap ? { item: worst.asset.id, text: `${gapsOf(worst)} of ${worst.checks.length} entries missing` } : null,
    meaning: 'It compares what is entered here with six groups of rules. It is not a certificate. The owner decides which rules apply and accepts the evidence.',
    next: [...(gap || review ? [{ label: 'See what is missing', action: 'missing' }] : []), { label: 'Add it to the report', href: 'projectreport.html' }],
  };
}
