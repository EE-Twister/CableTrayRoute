// @ts-check
/** What the insulation coordination study says: the standard level, and how far each rating stands above what it has to hold. */
import { insulationVerdict } from '../insulationCoordination.mjs';
import { numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

/** An arrester rating with less to spare than this reads "near the limit". It only colors the bar; the study passes any rating at or above the need. */
const THIN_SPARE = 0.02;

/** How far a rating is above what is needed, in percent. @param {any} have @param {any} need */
export const sparePct = (have, need) => (Number(have) > 0 && Number(need) > 0 ? (Number(have) / Number(need) - 1) * 100 : null);

/** @param {any} result the checks that were made and those that were not, in words */
export function insulationChecks(result) {
  const checks = [
    ['Lightning', result?.liResult && !result.standardRow?.levelsNotHeld && (result.liResult.selectedBilKv === null || result.liResult.protectiveMargin)],
    ['Switching', result?.siResult?.availableSiwv?.length && (result.siResult.selectedSilKv === null || result.siResult.protectiveMargin)],
    ...(result?.standardRow?.rangeII ? [] : [['Power frequency', result?.tovResult]]),
    ['Arrester voltage rating (MCOV)', result?.mcovCheck],
  ];
  return { done: checks.filter(([, made]) => made).length, total: checks.length, missed: checks.filter(([, made]) => !made).map(([label]) => ({ label: String(label) })) };
}

/** @param {any} result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeInsulationCoordination(result) {
  if (!result?.standardRow) return null;
  const { liResult: li, siResult: si, tovResult: tov, mcovCheck: mcov, standardRow } = result;
  const verdict = insulationVerdict(result);
  const kv = value => withUnit(numberOrNull(value), 'kV');
  const margin = (part, name) => (part?.protectiveMargin ? [{
    label: `${name} level above the arrester`, value: numberOrNull(part.protectiveMargin.marginPct), unit: '%', digits: 1,
    min: numberOrNull(part.protectiveMargin.minMarginPct) ?? (name === 'Lightning' ? 20 : 15), from: 0, limitName: 'needs',
    status: /** @type {'pass' | 'fail'} */ (part.protectiveMargin.pass ? 'pass' : 'fail'),
  }] : []);
  const mcovSpare = mcov ? sparePct(mcov.providedMcovKv, mcov.requiredMcovKv) : null;
  const measures = [
    ...margin(li, 'Lightning'), ...margin(si, 'Switching'),
    ...(mcov ? [{
      label: 'Arrester voltage rating (MCOV)', value: numberOrNull(mcov.providedMcovKv), unit: 'kV', min: numberOrNull(mcov.requiredMcovKv), limitName: 'needs', from: 0,
      status: /** @type {'pass' | 'warn' | 'fail'} */ (!mcov.pass ? 'fail' : mcovSpare !== null && mcovSpare < THIN_SPARE * 100 ? 'warn' : 'pass'),
      note: mcovSpare === null ? '' : mcovSpare < 0 ? `${tidyNumber(-mcovSpare, 1)}% too low.` : `${tidyNumber(mcovSpare, 1)}% to spare.`,
    }] : []),
  ];
  const problems = [
    li && li.selectedBilKv === null && !standardRow.levelsNotHeld ? `no standard lightning level at Um ${standardRow.um} kV reaches the ${kv(li.ucwKvPeak)} needed` : '',
    si && si.availableSiwv?.length && si.selectedSilKv === null ? `no standard switching level at Um ${standardRow.um} kV reaches the ${kv(si.ucwKvPeak)} needed` : '',
    li?.protectiveMargin?.pass === false ? `the lightning margin is ${tidyNumber(li.protectiveMargin.marginPct)}%, below 20%` : '',
    si?.protectiveMargin?.pass === false ? `the switching margin is ${tidyNumber(si.protectiveMargin.marginPct)}%, below 15%` : '',
    mcov?.pass === false ? `the arrester’s MCOV of ${kv(mcov.providedMcovKv)} is below the ${kv(mcov.requiredMcovKv)} needed` : '',
    tov && tov.availablePfwvKv?.length && tov.selectedPfwvKv === null ? `no standard power-frequency level at Um ${standardRow.um} kV reaches the ${kv(tov.ucwTovKvRms)} needed` : '',
  ].filter(Boolean);
  const chosen = [li?.selectedBilKv ? `a lightning level (BIL) of ${kv(li.selectedBilKv)}` : '', si?.selectedSilKv ? `a switching level (SIL) of ${kv(si.selectedSilKv)}` : ''].filter(Boolean).join(' and ');
  const first = problems[0] ? problems[0][0].toUpperCase() + problems[0].slice(1) : '';
  const missing = result.missingInputs || [];
  const checks = insulationChecks(result);
  return {
    // A pass turns into "Partly checked" by itself when a check was left out.
    status: verdict === 'fail' ? 'fail' : !chosen ? 'na' : undefined,
    headline: problems.length ? `${first}.${problems.length > 1 ? ` ${problems.length - 1} more ${problems.length === 2 ? 'check fails' : 'checks fail'}.` : ''}`
      : chosen ? `Choose equipment with ${chosen}.`
        : standardRow.levelsNotHeld ? `No insulation level was chosen. This study does not hold the standard levels for Um ${standardRow.um} kV.` : 'No insulation level was chosen, because a surge voltage is missing.',
    measures,
    coverage: checks.done < checks.total || !measures.length ? { ...checks, text: `${checks.done} of ${checks.total} checks were made.` } : null,
    meaning: [
      li?.selectedBilKv ? `The lightning surge needs ${kv(li.ucwKvPeak)} with safety and altitude. ${kv(li.selectedBilKv)} is the next standard level.` : '',
      si?.selectedSilKv ? `The switching surge needs ${kv(si.ucwKvPeak)}. ${kv(si.selectedSilKv)} is the next standard level.` : '',
      standardRow.levelsNotHeld ? `Take the levels from IEC 60071-1 Table 3 and compare them with the ${[li ? `${kv(li.ucwKvPeak)} for lightning` : '', si ? `${kv(si.ucwKvPeak)} for switching` : ''].filter(Boolean).join(' and the ') || 'surge'} needed.` : '',
      problems.length ? 'Choose an arrester with a lower residual voltage, or equipment for a higher voltage class.' : '',
    ].filter(Boolean).join(' '),
    next: [
      ...(!mcov ? [{ label: 'Enter the arrester’s MCOV', action: 'mcov' }] : []),
      ...(li && !li.protectiveMargin && li.selectedBilKv ? [{ label: 'Enter the arrester’s residual voltage', action: 'residual' }] : []),
      ...(standardRow.rangeII && !si ? [{ label: 'Switch on the switching check', action: 'switching' }] : []),
    ],
    notes: [
      missing.length ? `Missing: ${missing.join('; ')}.` : '',
      Number(result.inputs?.nominalVoltageKv) <= 1 ? 'IEC 60071 covers equipment above 1 kV. This system is below that.' : '',
      'Screening. Confirm the surge voltages and the arrester data with the project’s own insulation study.',
    ],
  };
}
