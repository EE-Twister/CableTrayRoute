// @ts-check
/** Tension along a pull, from the reel to the puller, with every bend and the limit, for the chart kit. */
import { pullProfile } from '../../analysis/pullProfile.mjs';
import { formatMeasure, measure, unitLabel } from '../units/unitLayer.mjs';

const NAMED_BENDS = 6;

/** Drawn in the units on the screen, so call it again when they change. @param {any} card a pull card @returns {any} a chart model of chartKit.mjs, or null when there is no tension */
export function tensionChart(card) {
  const profile = pullProfile(card);
  if (!profile || !(profile.length > 0)) return null;
  const limit = card.allowable_tension_lbs;
  const maxSidewall = card.allowable_sidewall_pressure;
  const along = feet => measure(feet, 'ft').value;
  const pull = pounds => measure(pounds, 'lbf').value;
  return {
    type: 'line', title: 'Tension along the pull',
    description: `From the reel to the puller, ${formatMeasure(profile.length, 'ft', { digits: 0 })} with ${profile.bends.length} ${profile.bends.length === 1 ? 'bend' : 'bends'}.`,
    x: { label: 'Distance from the reel', unit: unitLabel('ft'), min: 0 }, y: { label: 'Tension', unit: unitLabel('lbf'), min: 0 },
    series: [{ name: 'Tension', points: profile.points.map(([x, y]) => [along(x), pull(y)]) }],
    limits: limit ? [{ value: pull(limit), label: `Limit ${Math.round(pull(limit)).toLocaleString('en-US')} ${unitLabel('lbf')}` }] : [],
    points: profile.bends.map((bend, index) => ({
      x: along(bend.at), y: pull(bend.tension), label: index < NAMED_BENDS ? `${bend.degrees}° bend` : '',
      status: (limit && bend.tension > limit) || (maxSidewall && bend.sidewall > maxSidewall) ? 'fail' : undefined,
    })),
    marker: { x: along(profile.length) },
  };
}
