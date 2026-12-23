// @ts-check
/** What Direct Burial Circuits says: the cheapest size and spacing that carries every circuit. The result is not saved, so the page asks for it itself. */
import { countOf, tidyNumber, withUnit } from '../answerModel.mjs';

/** Clear distance in inches. @param {number} mm */
export const inches = mm => Math.round((mm / 25.4) * 10) / 10;
/** @param {any} inputs */
const metal = inputs => (inputs?.cable?.material === 'Al' ? 'aluminum' : 'copper');

/** @param {any} result from runDirectBurial() @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeDirectBurial(result) {
  if (!result?.rows?.length) return null;
  const { inputs, best, rows, targetAmpacityA } = result;
  const needed = inputs.requiredCircuits;
  const current = withUnit(Number(inputs.requiredCurrentA), 'A');
  const next = [{ label: 'See the working for one cable', href: 'iec60287.html' }, { label: 'Check the voltage drop', href: 'voltagedropstudy.html' }];
  if (!best) {
    const most = Math.max(...rows.map((/** @type {any} */ row) => row.maxCircuits));
    return {
      status: 'fail',
      headline: needed ? `None of these sizes and distances carries ${countOf(needed, 'circuits')} of ${current}.` : `None of these sizes carries ${current}, even as the only circuit.`,
      measures: needed && most > 0 ? [{ label: 'Most circuits that fit', value: most, digits: 0, min: needed, limitName: 'needed' }] : [],
      meaning: 'Try larger conductors, more distance, better backfill, or two trenches.', next: [],
    };
  }
  const works = rows.filter((/** @type {any} */ row) => row.feasible).length;
  const apart = best.clearanceMm > 0 ? `${withUnit(inches(best.clearanceMm), 'in')} apart` : 'touching';
  const count = needed ?? best.maxCircuits;
  return {
    headline: `Lay ${countOf(count, 'circuits')} of ${best.size} ${metal(inputs)}, ${apart}, in a ${withUnit(best.cost.trenchWidthIn, 'in')} wide trench.`,
    label: 'Large enough',
    measures: [
      { label: 'Current in each circuit, with your margin', value: targetAmpacityA, unit: 'A', digits: 0, max: best.ampacityAtEvaluatedA, limitName: 'it can carry there', warnAt: 1 },
      { label: 'Circuits side by side', value: count, digits: 0, max: best.maxCircuits, limitName: best.maxCircuits >= inputs.maxCircuits ? 'at least' : 'at most', warnAt: 1 },
    ],
    meaning: `It costs about $${tidyNumber(best.cost.totalCostPerFt, 2)} for each foot of trench, cable and digging together. That is the cheapest of ${countOf(works, 'combinations')} that work, out of ${rows.length}.`,
    next,
  };
}
