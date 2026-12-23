// @ts-check
/** What cable pulls come to, in words: for one typed pull and for every pull of a project. */
import { buildAnswer, countOf, nothingChecked, tidyNumber, withUnit } from '../answerModel.mjs';
import { pullEnds, pullShare } from '../pullProfile.mjs';

const lbf = (/** @type {number} */ value) => withUnit(Math.round(value), 'lbf');
const LIMIT_NAMES = { tension: 'tension limit', sidewall: 'sidewall pressure limit', '': '' };
/** A pull within its limits is near one from the same 80% as every other answer. @param {{ status: string, share: number | null }} item @returns {any} */
export const pullStatus = ({ status, share }) => (status === 'pass' && Number(share) > 80 ? 'warn' : status);
/** @param {any} card */
const measures = card => [
  { label: 'Highest tension', value: card.max_tension_lbs, unit: 'lbf', digits: 0, max: card.allowable_tension_lbs, ...(card.allowable_tension_lbs ? {} : { status: /** @type {const} */ ('na'), note: 'No limit entered.' }) },
  ...(card.max_sidewall_pressure > 0 ? [{ label: 'Highest sidewall pressure in a bend', value: card.max_sidewall_pressure, unit: 'lbf/ft', digits: 0, max: card.allowable_sidewall_pressure, ...(card.allowable_sidewall_pressure ? {} : { status: /** @type {const} */ ('na'), note: 'No limit entered.' }) }] : []),
];

/** Pulling from the other end, when that is what was compared. @param {any} card */
function otherWay(card) {
  const { forward, reverse } = card.direction_comparison || {};
  if (!forward || !reverse) return '';
  const [used, other] = card.pull_direction === 'reverse' ? [reverse, forward] : [forward, reverse];
  if (Math.abs(used.max_tension_lbs - other.max_tension_lbs) < 0.5) return 'It makes no difference from which end it is pulled.';
  return `Pulled the other way the highest tension is ${lbf(other.max_tension_lbs)}${other.max_tension_lbs < used.max_tension_lbs ? ', which is lower' : ''}.`;
}

const betterFromOtherEnd = (/** @type {any} */ card) => {
  const { forward, reverse } = card.direction_comparison || {};
  return Boolean(forward && reverse) && (card.pull_direction === 'reverse' ? forward.max_tension_lbs < reverse.max_tension_lbs : reverse.max_tension_lbs < forward.max_tension_lbs);
};

/** One typed pull. @param {any} card */
export function describeTypedPull(card) {
  if (!card || card.max_tension_lbs === null) return nothingChecked(card?.weight_correction?.factor === null ? card.weight_correction.note : 'There is no tension for this pull.');
  const { status, share, by } = pullShare(card);
  const over = card.tension_status === 'fail' || card.sidewall_status === 'fail';
  const way = card.pull_direction === 'reverse' ? 'Set the reel at the far end and pull back to the start.' : 'Set the reel at the start and pull to the far end.';
  const where = (card.tension_trace || []).filter((/** @type {any} */ step) => step.type === 'bend').sort((/** @type {any} */ a, /** @type {any} */ b) => b.sidewallPressure - a.sidewallPressure)[0];
  return buildAnswer({
    status: status === 'na' ? 'info' : pullStatus({ status, share }), label: status === 'na' ? 'Result' : undefined,
    headline: over
      ? `This pull is over the ${LIMIT_NAMES[by]}, at ${Math.round(share || 0)}% of it.`
      : share === null ? `The highest tension is ${lbf(card.max_tension_lbs)}. Enter the cable maker’s limits to see whether that is allowed.`
        : `The highest tension is ${lbf(card.max_tension_lbs)}${status === 'pass' ? '. The pull is within both limits' : ''}.`,
    measures: measures(card),
    meaning: [over ? `${betterFromOtherEnd(card) ? 'Pull from the other end' : by === 'sidewall' ? 'Use larger bends' : 'Use a conduit with fewer bends'}, or add a pull point.` : '', card.pull_direction_mode === 'auto' ? `${way} ${otherWay(card)}` : otherWay(card), where && !over ? `The bend that presses hardest on the cable takes ${withUnit(Math.round(where.sidewallPressure), 'lbf/ft')}.` : ''].filter(Boolean).join(' '),
    notes: [
      ...(card.weight_correction?.factor > 1 ? [card.weight_correction.note] : []),
      ...(card.jam_check?.status === 'caution' ? [card.jam_check.message] : []),
    ],
  });
}

/**
 * Every pull of a project.
 * @param {any[]} cards
 * @param {{ leftOut?: string[] }} [context] cables that have a route but are in no pull
 */
export function describePulls(cards, { leftOut = [] } = {}) {
  if (!cards.length) return nothingChecked('There are no pulls yet.', [{ label: 'Route the cables in Optimal Route', href: 'optimalRoute.html' }]);
  const shares = cards.map(card => ({ card, ...pullShare(card) }));
  const known = shares.filter(item => item.status !== 'na');
  const over = shares.filter(item => item.status === 'fail');
  const noTension = cards.filter(card => card.max_tension_lbs === null);
  const noLimits = shares.filter(item => item.status === 'na' && item.card.max_tension_lbs !== null);
  const worst = shares.filter(item => item.share !== null).sort((a, b) => Number(b.share) - Number(a.share))[0];
  const highest = cards.filter(card => card.max_tension_lbs !== null).sort((a, b) => b.max_tension_lbs - a.max_tension_lbs)[0];
  const top = worst?.card || highest;
  const routing = noLimits.find(item => item.card.routing_limits?.tensionLbf && item.card.routing_limits?.sidewallLbfFt)?.card.routing_limits;
  const estimated = cards.flatMap(card => card.cables.filter((/** @type {any} */ cable) => cable.weight_source === 'estimate').map((/** @type {any} */ cable) => cable.tag));
  const cables = cards.reduce((sum, card) => sum + card.cable_count, 0);
  return buildAnswer({
    status: over.length ? 'fail' : known.length ? (known.some(item => pullStatus(item) === 'warn') ? 'warn' : 'pass') : 'na', label: known.length || !highest ? undefined : 'No limits yet',
    headline: over.length ? `${over.length} of ${countOf(cards.length, 'pulls')} ${over.length === 1 ? 'is' : 'are'} over a limit.`
      : known.length === cards.length ? `${cards.length === 1 ? 'The pull is' : `All ${cards.length} pulls are`} within the limits.`
        : known.length ? `${known.length === 1 ? 'The one pull that could be checked is' : `The ${known.length} pulls that could be checked are`} within the limits.`
          : highest ? `The highest tension is ${lbf(highest.max_tension_lbs)}, in pull ${highest.pull_number}. No pull can pass until the cable maker’s limits are entered.` : 'No tension could be worked out, because the cables have no weight.',
    measures: top ? measures(top) : [],
    worst: worst ? { item: `Pull ${worst.card.pull_number}, ${worst.card.cable_tags.join(', ')}`, text: `${Math.round(Number(worst.share))}% of its ${LIMIT_NAMES[worst.by]}` } : undefined,
    coverage: { done: known.length, total: cards.length, unit: 'pulls', missed: [
      ...noTension.map(card => ({ label: `Pull ${card.pull_number}`, reason: card.weight_correction?.factor === null ? 'cables too large for the conduit' : 'no cable weight' })),
      ...noLimits.map(({ card }) => ({ label: `Pull ${card.pull_number}`, reason: !card.allowable_tension_lbs && !card.allowable_sidewall_pressure ? 'no limits' : !card.allowable_tension_lbs ? 'no tension limit' : 'no sidewall pressure limit' })),
    ] },
    meaning: `${countOf(cables, 'cables')} in ${countOf(cards.length, 'pulls')}.${over.length ? ' A pull over its limit can damage the cable. Add a pull point, or use fewer or larger bends.' : ''}`,
    next: [
      ...(noLimits.length ? [{ label: `Enter the limits of pull ${noLimits[0].card.pull_number}`, action: 'limits' }] : []),
      ...(routing ? [{ label: `Use the limits set in Optimal Route: ${tidyNumber(routing.tensionLbf, 0)} lbf and ${tidyNumber(routing.sidewallLbfFt, 0)} lbf/ft`, action: 'routing-limits' }] : []),
      ...(noTension.length ? [{ label: 'Estimate the missing weights from the cable sizes', action: 'weights' }] : []),
    ],
    notes: [...(estimated.length ? [`The weight of ${estimated.length === 1 ? 'one cable' : `${estimated.length} cables`} is estimated from its size: ${estimated.join(', ')}.`] : []), ...(leftOut.length ? [`${countOf(leftOut.length, 'routed cables')} ${leftOut.length === 1 ? 'is' : 'are'} in no pull: ${leftOut.join(', ')}. ${leftOut.length === 1 ? 'Its route' : 'Their routes'} can’t be used with today’s schedules. Run Optimal Route again.`] : [])],
  });
}

/** Bars of every pull as a share of its limit. @param {any[]} cards */
export const pullBarRows = cards => cards.map(card => {
  const { share, by, status, tension, sidewall } = pullShare(card);
  const ends = pullEnds(card);
  const label = `Pull ${card.pull_number}${ends.from && ends.to ? `, ${ends.from} to ${ends.to}` : `, ${card.cable_tags.slice(0, 2).join(', ')}`}`;
  if (share === null) return { label, value: null, missing: true, status: 'na', note: card.max_tension_lbs === null ? 'No tension: the cable weight is missing' : `${lbf(card.max_tension_lbs)}, no limit entered` };
  return { label, value: share, limit: 100, status: status === 'na' ? 'info' : pullStatus({ status, share }), valueLabel: `${Math.round(share)}%`, note: `${by === 'sidewall' ? 'Sidewall pressure' : 'Tension'} decides${tension !== null && sidewall !== null ? '' : by === 'tension' ? ', sidewall limit missing' : ', tension limit missing'}` };
});
