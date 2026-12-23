// @ts-check
/** What the insulation coordination study says: the standard level, and how far each rating stands above what it has to hold. */
import { insulationVerdict, marginAtArrester, marginAtEquipment } from '../insulationCoordination.mjs';
import { numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

/** An arrester rating with less to spare than this reads "near the limit". It only colors the bar; the study passes any rating at or above the need. */
const THIN_SPARE = 0.02;

/** How far a rating is above what is needed, in percent. @param {any} have @param {any} need */
export const sparePct = (have, need) => (Number(have) > 0 && Number(need) > 0 ? (Number(have) / Number(need) - 1) * 100 : null);

/** @param {any} result the checks that were made and those that were not, in words */
export function insulationChecks(result) {
  const checks = [
    ['Lightning', result?.liResult && !result.standardRow?.levelsNotHeld && (result.liResult.selectedBilKv === null || marginAtEquipment(result.liResult) || marginAtArrester(result.liResult)?.pass === false)],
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
  const margin = (/** @type {any} */ found, /** @type {string} */ label, /** @type {number} */ least) => (found ? [{
    label, value: numberOrNull(found.marginPct), unit: '%', digits: 1,
    min: numberOrNull(found.minMarginPct) ?? least, from: 0, limitName: 'needs',
    status: /** @type {'pass' | 'fail'} */ (found.pass ? 'pass' : 'fail'),
  }] : []);
  const [atEquipment, atArrester] = [marginAtEquipment(li), marginAtArrester(li)];
  const liMargin = atEquipment ?? (atArrester?.pass === false ? atArrester : null);
  // A good margin at the arrester says nothing yet about equipment further on.
  const marginMissing = Boolean(li?.selectedBilKv && !liMargin);
  const distanceMissing = marginMissing && Boolean(atArrester);
  const mcovSpare = mcov ? sparePct(mcov.providedMcovKv, mcov.requiredMcovKv) : null;
  const measures = [
    ...margin(liMargin, atEquipment ? 'Lightning level above the voltage at the equipment' : 'Lightning level above the arrester', 20),
    ...(distanceMissing ? [{ label: 'Lightning level above the voltage at the equipment', value: null, note: `It is ${tidyNumber(atArrester.marginPct, 1)}% at the arrester, and less at the equipment.` }] : []),
    ...margin(si?.protectiveMargin, 'Switching level above the arrester', 15),
    ...(mcov ? [{
      label: 'Arrester voltage rating (MCOV)', value: numberOrNull(mcov.providedMcovKv), unit: 'kV', min: numberOrNull(mcov.requiredMcovKv), limitName: 'needs', from: 0,
      status: /** @type {'pass' | 'warn' | 'fail'} */ (!mcov.pass ? 'fail' : mcovSpare !== null && mcovSpare < THIN_SPARE * 100 ? 'warn' : 'pass'),
      note: mcovSpare === null ? '' : mcovSpare < 0 ? `${tidyNumber(-mcovSpare, 1)}% too low.` : `${tidyNumber(mcovSpare, 1)}% to spare.`,
    }] : []),
  ];
  const problems = [
    li && li.selectedBilKv === null && !standardRow.levelsNotHeld ? `no standard lightning level at Um ${standardRow.um} kV reaches the ${kv(li.ucwKvPeak)} needed` : '',
    si && si.availableSiwv?.length && si.selectedSilKv === null ? `no standard switching level at Um ${standardRow.um} kV reaches the ${kv(si.ucwKvPeak)} needed` : '',
    liMargin?.pass === false ? `the lightning margin ${atEquipment ? 'at the equipment' : 'at the arrester'} is ${tidyNumber(liMargin.marginPct)}%, below 20%` : '',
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
      : chosen && marginMissing ? `The equipment needs at least ${chosen}. The lightning margin at the equipment is not checked.`
      : chosen ? `Choose equipment with ${chosen}.`
        : standardRow.levelsNotHeld ? `No insulation level was chosen. This study does not hold the standard levels for Um ${standardRow.um} kV.` : 'No insulation level was chosen, because a surge voltage is missing.',
    measures,
    coverage: checks.done < checks.total || !measures.length ? { ...checks, text: `${checks.done} of ${checks.total} checks were made.` } : null,
    meaning: [
      distanceMissing ? 'Enter the distance from the arrester to the equipment and the steepness of the surge. The level can then come out higher.' : '',
      atEquipment ? `The arrester holds ${kv(result.inputs?.lightningImpulse?.arresterResidualKvPeak)}, and ${kv(li.equipmentKvPeak)} reaches the equipment ${tidyNumber(numberOrNull(result.inputs?.lightningImpulse?.distanceM))} m away.` : '',
      li?.selectedBilKv ? `The lightning surge needs ${kv(li.ucwKvPeak)} with safety and altitude. ${kv(li.selectedBilKv)} is the next standard level.` : '',
      si?.selectedSilKv ? `The switching surge needs ${kv(si.ucwKvPeak)}. ${kv(si.selectedSilKv)} is the next standard level.` : '',
      standardRow.levelsNotHeld ? `Take the levels from IEC 60071-1 Table 3 and compare them with the ${[li ? `${kv(li.ucwKvPeak)} for lightning` : '', si ? `${kv(si.ucwKvPeak)} for switching` : ''].filter(Boolean).join(' and the ') || 'surge'} needed.` : '',
      problems.length ? 'Move the arrester closer, or choose an arrester with a lower residual voltage, or equipment for a higher voltage class.' : '',
    ].filter(Boolean).join(' '),
    next: [
      ...(!mcov ? [{ label: 'Enter the arrester’s MCOV', action: 'mcov' }] : []),
      ...(distanceMissing ? [{ label: 'Enter the distance to the arrester', action: 'distance' }] : []),
      ...(li && !atArrester && li.selectedBilKv ? [{ label: 'Enter the arrester’s residual voltage', action: 'residual' }] : []),
      ...(standardRow.rangeII && !si ? [{ label: 'Switch on the switching check', action: 'switching' }] : []),
    ],
    notes: [
      missing.length ? `Missing: ${missing.join('; ')}.` : '',
      Number(result.inputs?.nominalVoltageKv) <= 1 ? 'IEC 60071 covers equipment above 1 kV. This system is below that.' : '',
      atEquipment ? 'The voltage at the equipment is the simplified estimate of IEC 60071-2. The capacitance of a transformer can raise it further.' : '',
      'Screening. Confirm the surge voltages and the arrester data with the project’s own insulation study.',
    ],
  };
}
