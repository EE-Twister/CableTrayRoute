// @ts-check
/** Where along the pipe the modeled protection falls short: the pipe potential against −850 mV, or without one how well the anodes reach. */
import { anodeCoverage } from '../../analysis/answers/cathodicAnswer.mjs';

/**
 * The chart for a cathodic protection result.
 * @param {any} result
 * @param {{ distance: (metres: number) => number, unit: string }} units
 * @returns {import('../components/chartKit.mjs').LineModel | null}
 */
export function coverageChart(result, { distance, unit }) {
  const cover = anodeCoverage(result);
  if (!cover.places.length) return null;
  const withPotential = cover.potentialKnown;
  const value = (/** @type {any} */ place) => /** @type {number} */ (withPotential ? place.potentialMv : place.effectiveness);
  const worst = cover.places.reduce((/** @type {any} */ low, /** @type {any} */ place) => ((withPotential ? value(place) > value(low) : value(place) < value(low)) ? place : low), cover.places[0]);
  const say = (/** @type {number} */ number) => (withPotential ? `${Math.round(number)} mV` : `${Math.round(number)}%`);
  const limit = withPotential ? cover.potentialLimitMv : cover.leastEffectiveness;
  const values = [...cover.places.map(value), limit];
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const room = Math.max(5, (high - low) * 0.25);
  return {
    type: 'line',
    title: withPotential ? 'Pipe potential along the row of anodes' : 'How well each anode reaches its stretch',
    description: withPotential ? 'Protected at the limit and below it, so a line above the limit is a stretch without enough protection.' : 'The pipe potential is not entered, so this shows only how much of an anode\'s output reaches its stretch.',
    x: { label: 'Along the row', unit, min: 0, max: distance(cover.places.at(-1).distanceM) },
    y: { label: withPotential ? 'Potential' : 'Reaches the pipe', unit: withPotential ? 'mV' : '%', min: low - room, max: high + room },
    series: [{ name: withPotential ? 'Modeled potential' : 'Effectiveness', points: cover.places.map((/** @type {any} */ place) => [distance(place.distanceM), value(place)]) }],
    limits: [{ value: limit, label: withPotential ? `Protected at ${limit} mV or lower` : `At least ${limit}%` }],
    points: cover.places.filter((/** @type {any} */ place) => place === worst).map((/** @type {any} */ place) => ({ x: distance(place.distanceM), y: value(place), label: `Worst: ${say(value(place))}`, status: place.fails ? 'fail' : 'pass' })),
    marker: { x: distance(worst.distanceM) },
  };
}
