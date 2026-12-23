// @ts-check
/** What the Voltage Stability screen says: how far the load can grow before a bus gets too low. */
import { numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

const RANGE_A_LOW = 0.95;
/** @param {number} mw */
const powerText = mw => (Math.abs(mw) < 10 ? withUnit(mw * 1000, 'kW', 0) : withUnit(mw, 'MW', 1));

/** @param {any} study a saved voltageStability result @param {import('../studyAnswers.mjs').AnswerContext} [context] `nameOf` gives the tag of a bus @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeVoltageStability(study, context = {}) {
  const summary = study?.summary;
  /** @type {any[]} */
  const points = (study?.pvCurve?.points || []).filter(point => point.converged);
  if (!summary || !points.length) return null;
  const nameOf = typeof context.nameOf === 'function' ? context.nameOf : String;
  const slack = new Set((study.inputs?.buses || []).filter(bus => String(bus.type).toLowerCase() === 'slack').map(bus => bus.id));
  const lowestOf = point => point.buses.filter(bus => !slack.has(bus.id)).reduce((low, bus) => (!low || bus.Vm < low.Vm ? bus : low), null) || point.buses[0];
  // The sweep scales the loads of PQ buses only.
  const fixed = (study.inputs?.buses || []).filter(bus => String(bus.type).toLowerCase() === 'pv' && Number(bus.Pd) > 0).map(bus => nameOf(bus.id));
  const limit = numberOrNull(study.pvCurve.minVoltagePu) ?? 0.9;
  const now = lowestOf(points[0]);
  const end = points[points.length - 1];
  const last = lowestOf(end);
  const margin = numberOrNull(summary.voltageLimitedMarginMW);
  const marginPct = numberOrNull(summary.voltageLimitedMarginPct);
  const atLimit = points.find(point => lowestOf(point).Vm < limit);
  const weakest = nameOf((atLimit ? lowestOf(atLimit) : last).id);
  const tooLow = now.Vm < limit;
  // ANSI C84.1 Range A ends at 0.95 pu, often well before the limit of the screen.
  const belowRangeA = limit < RANGE_A_LOW - 0.004 && now.Vm >= RANGE_A_LOW ? points.find(point => lowestOf(point).Vm < RANGE_A_LOW) : null;
  const multiple = value => Number(value.toFixed(2));
  const times = `${multiple(end.lambda)} times today’s load`;
  return {
    status: tooLow ? 'fail' : 'info', label: tooLow ? undefined : 'Screening only',
    headline: tooLow ? `${nameOf(now.id)} is already below ${tidyNumber(limit, 2)} pu at today’s load, at ${now.Vm.toFixed(3)} pu.`
      : margin !== null ? `The load can grow by about ${withUnit(marginPct, '%', 0)}, ${powerText(margin)}, before ${weakest} falls below ${tidyNumber(limit, 2)} pu.`
        : `Voltages stay above ${last.Vm.toFixed(2)} pu up to ${times}. ${weakest} is the weakest bus.`,
    measures: [
      { label: 'Lowest voltage at today’s load', value: now.Vm, unit: 'pu', digits: 3, min: limit, limitName: 'lowest accepted', warnAt: 1, item: nameOf(now.id) },
      { label: margin === null ? 'Room that was checked' : 'Room for more load', value: margin === null ? numberOrNull(summary.loadabilityMarginPct) : marginPct, unit: '%', digits: 0, note: powerText(margin ?? summary.loadabilityMarginMW) },
    ],
    worst: { item: weakest, text: `${(atLimit ? lowestOf(atLimit) : last).Vm.toFixed(3)} pu at ${multiple((atLimit || end).lambda)} times today’s load` },
    coverage: { done: points.length, total: points.length, unit: 'load steps', text: `${points.length} load steps solved, from today’s load to ${times}.${summary.solverLimitEncountered ? ` The step after that, ${multiple(summary.solverLimitLambda)} times, has no solution.` : ''}` },
    meaning: tooLow ? 'There is no room for more load until the voltage is raised.' : summary.solverLimitEncountered
      ? 'Where the steps stop, the calculation stops. That is a sign that the network is near its end, not proof of where the voltage collapses.'
      : `${fixed.length ? 'The loads' : 'All loads'} grow together here, with their power factor kept. The real collapse point needs a continuation power flow with the limits of generators and taps.`,
    notes: [fixed.length ? `The load at ${fixed.join(', ')} stays as it is while the others grow, because a generator holds the voltage there. The room for more load is without it.` : '',
      belowRangeA ? `${nameOf(lowestOf(belowRangeA).id)} falls below ${RANGE_A_LOW} pu, the low end of ANSI C84.1 Range A, at about ${multiple(belowRangeA.lambda)} times today’s load, ${powerText(belowRangeA.totalLoadMW)}.` : ''].filter(Boolean),
    next: [{ label: 'Look at today’s voltages', href: 'loadFlow.html' }, { label: 'Size a capacitor bank to raise the voltage', href: 'capacitorbank.html' }],
  };
}
