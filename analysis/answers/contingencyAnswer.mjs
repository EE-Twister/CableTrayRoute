// @ts-check
/** What the N-1 Contingency study says: which single outage hurts most, and how. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';
import { unratedMeasure } from './networkAnswers.mjs';

const typesOf = outage => new Set((outage.violations || []).map(violation => violation.type));
const nameOf = outage => String(outage?.branchName || outage?.branchId || 'one branch');

/** @param {any} study a saved contingency result @param {import('../studyAnswers.mjs').AnswerContext} [context] @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeContingency(study, context = {}) {
  /** @type {any[]} */
  const outages = Array.isArray(study?.contingencies) ? study.contingencies : [];
  if (!outages.length) return null;
  const unsolved = outages.filter(outage => outage.converged === false);
  const hurt = outages.filter(outage => outage.critical);
  const unstable = outages.filter(outage => outage.transientStability?.stable === false);
  // Losing the only path to a load is how a radial plant is built. An overload, a voltage out of range or no solution is not.
  const strained = hurt.filter(outage => [...typesOf(outage)].some(type => type !== 'interrupted load'));
  const lostBy = outage => numberOrNull(outage.interruptedLoadKW) ?? 0;
  const biggest = outages.reduce((best, outage) => (lostBy(outage) > lostBy(best) ? outage : best), outages[0]);
  const highest = outages.flatMap(outage => (outage.violations || []).filter(violation => violation.type === 'overload' && numberOrNull(violation.magnitude) !== null).map(violation => ({ outage, violation })))
    .reduce((/** @type {any} */ best, item) => (!best || item.violation.magnitude > best.violation.magnitude ? item : best), null);
  const furthest = outages.flatMap(outage => (outage.violations || []).filter(violation => violation.type === 'voltage' && numberOrNull(violation.magnitude) !== null).map(violation => ({ outage, violation })))
    .reduce((/** @type {any} */ best, item) => (!best || Math.abs(item.violation.magnitude - 1) > Math.abs(best.violation.magnitude - 1) ? item : best), null);
  const limits = study.criteria || {};
  const already = Array.isArray(study.baseCaseViolations) ? study.baseCaseViolations : [];
  const lost = lostBy(biggest);
  // Several outages often cut off the same loads. The name of one alone would read as if the others were less.
  const alike = lost ? outages.filter(outage => Math.abs(lostBy(outage) - lost) < 0.05) : [];
  const names = alike.length > 2 ? `any of ${alike.length} branches, such as ${nameOf(biggest)},` : alike.map(nameOf).join(' or ');
  // An outage lists only what it adds. A network that is outside its limits with nothing out doesn't pass because of that.
  const badNow = already.some(item => item.type !== 'interrupted load');
  const worst = lost ? { item: nameOf(biggest), text: `cuts off ${withUnit(lost, 'kW', 1)}` } : strained.length ? { item: nameOf(strained[0]), text: '' } : null;
  const parts = [
    ...(badNow ? ['The network is outside its limits before anything fails.'] : already.length ? ['A load has no supply before anything fails.'] : []),
    ...(unsolved.length ? [`${countOf(unsolved.length, 'outages')} ${unsolved.length === 1 ? 'has' : 'have'} no solution.`] : []),
    hurt.length ? `${hurt.length} of ${countOf(outages.length, 'single outages', 'single outage')} ${strained.length ? (hurt.length === 1 ? 'causes a problem' : 'cause a problem') : hurt.length === 1 ? 'cuts off a load' : 'cut off loads'}.` : already.length ? 'No single outage makes it worse.' : `No single outage cuts off a load, overloads a branch or moves a voltage out of range.`,
    ...(lost ? [`Losing ${names} hurts most: it cuts off ${withUnit(lost, 'kW', 1)}.`] : []),
  ];
  // Older results don't say what was left out.
  const leftOut = numberOrNull(study.endCablesLeftOut);
  return {
    status: strained.length || unsolved.length || unstable.length || badNow ? 'fail' : hurt.length || already.length ? 'warn' : 'pass',
    label: strained.length || unsolved.length || unstable.length || badNow ? undefined : hurt.length ? 'No second path' : already.length ? 'A load has no supply' : undefined,
    headline: parts.join(' '),
    measures: [
      { label: 'Most load lost to one outage', value: lost, unit: 'kW', digits: 1, item: lost ? nameOf(biggest) : '' },
      ...(highest ? [{ label: 'Highest load on a branch after an outage', value: highest.violation.magnitude, unit: '%', digits: 0, max: numberOrNull(limits.overloadThresholdPct) ?? 100, item: `${highest.violation.element}, without ${nameOf(highest.outage)}`, warnAt: 1 }] : []),
      ...(furthest ? [{ label: 'Voltage furthest from normal after an outage', value: furthest.violation.magnitude, unit: 'pu', digits: 3, min: numberOrNull(limits.voltageMinPu) ?? 0.95, max: numberOrNull(limits.voltageMaxPu) ?? 1.05, item: `${furthest.violation.element}, without ${nameOf(furthest.outage)}` }] : []),
      ...unratedMeasure(study.baseCase),
    ],
    worst,
    coverage: context.coverage || { done: outages.length - unsolved.length, total: outages.length, unit: 'outages', missed: unsolved.map(outage => ({ label: nameOf(outage), reason: 'the load flow found no solution' })) },
    meaning: [
      strained.length || unsolved.length ? 'Some outages push the rest of the network past its limits, so more can trip than the part that failed.'
        : hurt.length ? 'Each of these is the only path to the loads behind it. They stay off until it is repaired. A tie or a second feeder would give them another path.'
          : already.length ? 'Put that right first. The outages only list what they add to it.' : 'The network can lose any one of these branches and still serve every load within the limits.',
      ...(unstable.length ? [`A generator falls out of step in ${countOf(unstable.length, 'outages')}.`] : []),
    ].join(' '),
    next: [
      ...(hurt.length ? [{ label: 'Draw a second path on the One-Line', href: 'oneline.html' }] : []),
      ...(strained.length || already.length ? [{ label: 'Look at the network with nothing out', href: 'loadFlow.html' }] : []),
    ],
    notes: [
      ...(already.length ? [`${countOf(already.length, 'problems')} ${already.length === 1 ? 'is' : 'are'} there with nothing out: ${already.slice(0, 3).map(item => `${item.element}, ${item.type === 'interrupted load' ? 'no supply' : item.type} ${item.value}`).join('; ')}${already.length > 3 ? `; and ${tidyNumber(already.length - 3, 0)} more` : ''}.`] : []),
      ...(Array.isArray(study.warnings) ? study.warnings.map(String) : []),
      leftOut ? `${countOf(leftOut, 'cables that run', 'cable that runs')} from a bus to a single load ${leftOut === 1 ? 'was' : 'were'} not taken out, because that only takes ${leftOut === 1 ? 'its' : 'their'} own load off.` : '',
    ],
  };
}
