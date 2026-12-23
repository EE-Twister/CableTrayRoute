// @ts-check
/** Tension along a pull, from the reel to the puller, with every bend and the limit, for the chart kit. */
import { pullProfile } from '../../analysis/pullProfile.mjs';

const NAMED_BENDS = 6;

/** @param {any} card a pull card @returns {any} a chart model of chartKit.mjs, or null when there is no tension */
export function tensionChart(card) {
  const profile = pullProfile(card);
  if (!profile || !(profile.length > 0)) return null;
  const limit = card.allowable_tension_lbs;
  const maxSidewall = card.allowable_sidewall_pressure;
  return {
    type: 'line', title: 'Tension along the pull',
    description: `From the reel to the puller, ${Math.round(profile.length)} ft with ${profile.bends.length} ${profile.bends.length === 1 ? 'bend' : 'bends'}.`,
    x: { label: 'Distance from the reel', unit: 'ft', min: 0 }, y: { label: 'Tension', unit: 'lbf', min: 0 },
    series: [{ name: 'Tension', points: profile.points }],
    limits: limit ? [{ value: limit, label: `Limit ${Math.round(limit).toLocaleString('en-US')} lbf` }] : [],
    points: profile.bends.map((bend, index) => ({
      x: bend.at, y: bend.tension, label: index < NAMED_BENDS ? `${bend.degrees}° bend` : '',
      status: (limit && bend.tension > limit) || (maxSidewall && bend.sidewall > maxSidewall) ? 'fail' : undefined,
    })),
    marker: { x: profile.length },
  };
}
