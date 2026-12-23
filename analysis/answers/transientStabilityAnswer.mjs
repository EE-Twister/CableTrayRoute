// @ts-check
/** What the Transient Stability study says: does the generator stay in step, and how long may the fault last. */
import { numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

/** @param {any} study a saved transientStability result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeTransientStability(study) {
  const { inputs, simulation, equalArea } = study || {};
  if (!inputs || typeof simulation?.stable !== 'boolean') return null;
  const clearing = numberOrNull(inputs.t_clear);
  // The search by simulation where it was made, and the equal-area time of the same model otherwise.
  const never = !equalArea || equalArea.feasible === false;
  const searched = study.cct?.converged ? numberOrNull(study.cct.cct_s) : null;
  const critical = never ? null : searched ?? numberOrNull(equalArea.eac_cct_s);
  // Kept as Infinity on the page, and as null once it is saved.
  const always = !never && critical === null;
  const largest = numberOrNull(simulation.deltaMax_deg);
  const limit = never ? null : numberOrNull(equalArea.deltaMax_deg);
  const cycles = critical !== null && inputs.f ? `, ${tidyNumber(critical * inputs.f, 1)} cycles` : '';
  return {
    headline: simulation.stable
      ? `Stable. The generator stays in step.${always ? ' It would do so however long this fault lasts.' : critical !== null ? ` The fault is cleared in ${withUnit(clearing, 's', 3)}, and could last up to ${withUnit(critical, 's', 3)}.` : ''}`
      : `Unstable. The generator falls out of step.${never ? ' After the fault the grid can’t take its power, so no clearing time is short enough.' : critical !== null ? ` The fault has to be cleared within ${withUnit(critical, 's', 3)}, and it takes ${withUnit(clearing, 's', 3)}.` : ''}`,
    status: simulation.stable ? undefined : 'fail',
    measures: [
      { label: 'Clearing time against the critical one', value: clearing, unit: 's', digits: 3, ...(critical !== null ? { max: Number(critical.toFixed(3)), limitName: 'critical' } : { status: simulation.stable ? /** @type {const} */ ('pass') : /** @type {const} */ ('fail') }), note: cycles ? `Critical ${withUnit(critical, 's', 3)}${cycles}` : '' },
      ...(simulation.stable && largest !== null ? [{ label: 'Largest rotor angle', value: largest, unit: '°', digits: 0, ...(limit !== null ? { max: Math.round(limit), warnAt: 1 } : {}) }] : []),
    ],
    worst: null,
    meaning: simulation.stable ? 'Count the relay, the breaker and a margin in the clearing time, because the critical time has none.' : 'The machine slips against the grid, with large current and torque swings, and has to be tripped.',
    next: [...(simulation.stable ? [] : [{ label: 'Look for faster protection in TCC', href: 'tcc.html' }])],
    notes: ['One machine on a strong grid, with constant turbine power, no damping and no voltage regulator. It covers the first swing only.'],
  };
}
