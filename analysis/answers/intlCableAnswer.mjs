// @ts-check
/** What International Cable Sizing says for a size it picked or checked. The result is not saved, so the page asks for it itself. */
import { tidyNumber, withUnit } from '../answerModel.mjs';

/** @param {number} size */
const mm2 = size => `${tidyNumber(size)} mm²`;
/** @param {any} params */
const cable = params => `${params.material === 'Al' ? 'aluminum' : 'copper'} ${params.insulation}`;

/**
 * @param {any} result from sizeCable() or checkCableAdequacy()
 * @param {any} params what was asked
 * @param {Array<{ size: number, ampacity: number, passes: boolean }>} ladder from cableSizeLadder()
 * @returns {import('../answerModel.mjs').AnswerInput | null}
 */
export function describeIntlCable(result, params, ladder) {
  if (!result || !params) return null;
  const load = withUnit(params.loadAmps, 'A');
  const smallest = ladder.find(item => item.passes);
  const larger = ladder.find(item => item.size > result.size);
  const checked = params.checked === true;
  const left = result.totalFactor < 1 ? `Heat and grouping leave ${withUnit(result.totalFactor * 100, '%', 0)} of the table value.` : '';
  const measures = Number(result.correctedAmpacity) > 0
    ? [{ label: 'Design current', value: params.loadAmps, unit: 'A', digits: 1, max: result.correctedAmpacity, limitName: `${mm2(result.size ?? ladder.at(-1)?.size)} carries here`, warnAt: 1 }] : [];
  const notes = ['Only the current rating is checked. Voltage drop, fault rating and the protective device are not.'];
  if (params.standard === 'AS_NZS_3008') notes.push('The AS/NZS 3008 ampacities here are derived values. Check them against the standard.');
  const next = [{ label: 'Check the voltage drop', href: 'voltagedropstudy.html' }];
  if (result.status === 'PASS') {
    return {
      label: 'Large enough',
      headline: checked ? `${mm2(result.size)} ${cable(params)} carries ${load}.` : `Use a ${mm2(result.size)} ${cable(params)} cable for ${load}.`,
      measures,
      meaning: [
        `${withUnit((params.loadAmps / result.correctedAmpacity) * 100, '%', 1)} of what it can carry is used.`, left,
        checked && smallest && smallest.size < result.size ? `${mm2(smallest.size)} would be enough as well.`
          : larger ? `One size up, ${mm2(larger.size)}, carries ${withUnit(larger.ampacity, 'A', 0)}.` : 'It is the largest size in the table.',
      ].filter(Boolean).join(' '),
      notes, next,
    };
  }
  return {
    status: 'fail', measures, notes: smallest ? notes : notes.slice(1), next: [],
    headline: checked ? `${mm2(result.size)} ${cable(params)} is too small for ${load}.` : `No single ${cable(params)} cable in the table carries ${load} here.`,
    meaning: [
      smallest ? `The smallest size that carries it is ${mm2(smallest.size)}, with ${withUnit(smallest.ampacity, 'A', 0)}.` : 'Split the current over parallel cables, or lay the cable where it cools better.', left,
    ].filter(Boolean).join(' '),
  };
}
