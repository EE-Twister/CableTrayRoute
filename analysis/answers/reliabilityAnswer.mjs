// @ts-check
/** What the Reliability study says: how long a load is without power in a year, and what costs the most of it. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

const HOURS = 8760;

/**
 * Every failure that cuts off a load, with its share of the average outage, the largest first. The shares add up to
 * the hours of the study, unless its loads are out for a whole year.
 * @param {any} study @param {(id: string) => string} [nameOf] for a result that was saved without the tags
 * @returns {Array<{ name: string, ids: string[], hours: number, loads: string[] }>}
 */
export function outageCauses(study, nameOf = String) {
  const points = study?.servicePoints || [];
  const totalKw = points.reduce((sum, point) => sum + (point.kw || 0), 0);
  const name = id => String(study.componentStats?.[id]?.label || nameOf(id));
  return [...(study?.n1Impacts || []), ...(study?.n2Impacts || [])].map(impact => {
    const cut = impact.impactedServicePoints || [];
    const share = totalKw > 0 ? (impact.impactedKw || 0) / totalKw : points.length ? (impact.impacted || cut).length / points.length : 0;
    return { ids: impact.failed, name: impact.failed.map(name).join(' and '), hours: (impact.probability || 0) * HOURS * share, loads: cut.length ? cut.map(point => String(point.label || point.id)) : (impact.impacted || []).map(String) };
  }).sort((a, b) => b.hours - a.hours);
}

/** @param {any} study a saved reliability result @param {import('../studyAnswers.mjs').AnswerContext} [context] @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeReliability(study, context = {}) {
  const hours = numberOrNull(study?.serviceInterruptionHours);
  if (!study || study.ready === false || hours === null) return null;
  /** @type {any[]} */
  const points = study.servicePoints || [];
  const causes = outageCauses(study, typeof context.nameOf === 'function' ? context.nameOf : String).filter(cause => cause.hours > 0);
  const total = causes.reduce((sum, cause) => sum + cause.hours, 0);
  const top = causes[0];
  const equal = causes.filter(cause => cause.hours > top.hours * 0.99).length - 1;
  const interruptions = numberOrNull(study.expectedInterruptionsPerYear) ?? 0;
  const inPlant = study.supplyIncluded ? numberOrNull(study.inPlantInterruptionHours) : null;
  const lost = numberOrNull(study.eensKwh) ?? 0;
  const worst = points.reduce((high, point) => ((numberOrNull(point.expectedOutageHours) ?? -1) > (numberOrNull(high?.expectedOutageHours) ?? -1) ? point : high), null);
  const time = value => withUnit(value, 'hours', value < 1 ? 2 : 1);
  const screening = (numberOrNull(study.sourceCoveragePct) ?? 100) < 100;
  return {
    status: 'info', label: screening ? 'Screening only' : 'No limit set',
    headline: !points.length ? 'No load is connected to a supply, so there is no outage to work out.'
      : `${points.length === 1 ? points[0].label : 'The average load'} is without power for about ${time(hours)} a year${interruptions > 0 ? `, from ${interruptions >= 0.95 ? `about ${countOf(Math.round(interruptions), 'outages')} a year` : `one outage every ${countOf(Math.round(1 / interruptions), 'years')}`}` : ''}.`,
    measures: [
      { label: points.length > 1 ? 'Average outage in a year' : 'Outage in a year', value: hours, unit: 'h', digits: 2 },
      ...(inPlant !== null ? [{ label: 'From your own equipment, without the utility', value: inPlant, unit: 'h', digits: 2 }] : []),
      ...(lost > 0 ? [{ label: 'Energy not supplied in a year', value: lost, unit: 'kWh', digits: 0 }] : []),
      ...(points.length > 1 && worst ? [{ label: 'The load that loses the most', value: worst.expectedOutageHours, unit: 'h', digits: 2, item: String(worst.label) }] : []),
    ],
    worst: top && causes.length > 1 && !equal ? { item: top.name, text: `${tidyNumber((top.hours / total) * 100, 0)}% of the outage` } : null,
    meaning: top ? `${equal > 0 ? `${top.name} and ${countOf(equal, 'others')} cost the most hours, the same each` : `${top.name} costs the most hours`}. ${top.ids.length > 1 ? 'Both have to fail together, so a quicker repair of either one helps.' : 'A second path around it, or a quicker repair, takes the most off.'}` : 'No failure of one or two items cuts off a load.',
    next: [{ label: 'See each outage in Contingency', href: 'contingency.html' }],
    notes: [
      ...(study.method?.outageScope ? [String(study.method.outageScope)] : []),
      ...(screening ? [`${tidyNumber(study.sourceCoveragePct, 0)}% of the failure data has a source and a date. Give the rest one before you rely on this.`] : []),
    ],
  };
}
