/** The relay's curve with the test point on it. The axes always hold the point, also at 100 pu. */
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { TEST_CASES, tripThreshold } from '../../analysis/differentialProtection.mjs';

/** @param {any} result of runDifferentialStudy() */
export function relayCurveModel(result) {
  const { inputs, currents, tripResult, harmonic } = result;
  const { slope1, minPickupPu, breakpointPu, unrestrainedPu } = inputs;
  const test = TEST_CASES[inputs.testCase];
  const last = Math.max(breakpointPu * 1.8, currents.iRst * 1.25, 1);
  const corners = [0, minPickupPu / slope1, breakpointPu, last].filter(x => x <= last).sort((a, b) => a - b);
  const correct = test ? tripResult.trip === test.trips : null;
  const does = tripResult.trip ? 'trips' : harmonic.restrain && currents.iOp > tripResult.threshold ? 'held back' : 'no trip';
  return {
    type: 'line', title: 'The relay trips above the line', height: 320,
    description: `The test point is at ${tidyNumber(currents.iRst, 2)} pu restraint and ${tidyNumber(currents.iOp, 2)} pu operating current`,
    x: { label: 'Restraint current', unit: 'pu', min: 0, max: last },
    y: { label: 'Operating current', unit: 'pu', min: 0, max: Math.max(tripThreshold(inputs, last), currents.iOp * 1.2) },
    series: [{ name: 'Trips above this line', points: corners.map(x => [x, tripThreshold(inputs, x)]) }],
    limits: unrestrainedPu && unrestrainedPu <= Math.max(tripThreshold(inputs, last), currents.iOp * 1.2) ? [{ value: unrestrainedPu, label: `Always trips ${tidyNumber(unrestrainedPu)}`, axis: 'y' }] : [],
    points: [{ x: currents.iRst, y: currents.iOp, label: `${test ? test.label.replace(/ (through|outside|inside) the zone/, (_, where) => (where === 'through' ? '' : ` ${where}`)) : 'Test point'}: ${does}`, status: correct === null ? 'na' : correct ? 'pass' : 'fail' }],
  };
}
