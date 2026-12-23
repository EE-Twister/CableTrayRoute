// @ts-check
/** What the cable rating pages say: the current a cable can carry where it lies, and what that leaves for the load. */
import { countOf, numberOrNull, tidyNumber, withUnit, tellApart } from '../answerModel.mjs';
import { positive } from './sizingWords.mjs';

/** @type {Record<string, string>} */
const PLACES = { 'direct-burial': 'buried in soil', conduit: 'in a buried conduit', tray: 'in a tray', air: 'in free air' };
/** @param {string} material */
const metal = material => (/^al/i.test(material) ? 'aluminum' : 'copper');

/**
 * The conductor temperature at a load below or above the rating. The heat grows with the square of the current. The
 * resistance is taken as that of the hot conductor, so the real temperature below the rating is a little lower.
 * @param {number} surroundings @param {number} hottest @param {number} load @param {number} rating
 */
export const temperatureAtLoad = (surroundings, hottest, load, rating) => surroundings + (hottest - surroundings) * (load / rating) ** 2;

/** @type {import('../studyAnswers.mjs').DescribeStudy} */
export function describeIec60287(result) {
  const rating = positive(result?.I_rated);
  if (!rating) return null;
  const load = positive(result.loadCurrentA ?? result.inputs?.loadCurrentA);
  const hottest = Number(result.thetaMax);
  const surroundings = Number(result.ambientTempC);
  const place = PLACES[result.installMethod] || '';
  const count = Number(result.nCables) || 1;
  const name = `${withUnit(Number(result.sizeMm2), 'mm²')} ${metal(result.material)} cable ${place}`.trim();
  const alone = positive(result.I_base);
  const grouped = count > 1 && alone ? `${countOf(count, 'cables')} lie together. Alone it could carry ${withUnit(alone, 'A', 0)}.` : '';
  const degrees = load ? temperatureAtLoad(surroundings, hottest, load, rating) : null;
  const apart = tellApart(load, rating, { limitDigits: 0 });
  return {
    headline: !load ? `The ${name} can carry ${withUnit(rating, 'A', 0)}.`
      : load > rating ? `The ${name} is too small: it can carry ${apart.limit} A and the load is ${apart.value} A.`
        : `The ${name} is large enough: it can carry ${withUnit(rating, 'A', 0)}.`,
    measures: [load
      ? { label: 'Load on the cable', value: load, unit: 'A', digits: 1, max: rating, limitName: 'it can carry' }
      : { label: 'Current it can carry', value: rating, unit: 'A', digits: 1 }],
    meaning: [
      load && load <= rating ? `${withUnit((1 - load / rating) * 100, '%', 0)} is left.` : '',
      load && degrees !== null && load <= rating ? `At this load the conductor runs at about ${tidyNumber(degrees, 0)} °C. Its insulation allows ${tidyNumber(hottest, 0)} °C.` : '',
      load && load > rating ? `The conductor would pass the ${tidyNumber(hottest, 0)} °C its insulation allows. Use a larger size, fewer cables together or another place.` : '',
      grouped,
      load ? '' : 'Enter the load current to see whether that is enough.',
    ].filter(Boolean).join(' '),
    next: [
      { label: 'Compare other installations', href: 'cablethermalenv.html' },
      { label: 'Check the voltage drop', href: 'voltagedropstudy.html' },
    ],
    notes: [numberOrNull(surroundings) !== null ? `For ${['direct-burial', 'conduit'].includes(result.installMethod) ? 'soil' : 'air'} at ${tidyNumber(surroundings)} °C and a steady load, day and night.` : ''],
  };
}
