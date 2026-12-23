/** The flicker curve: how large a voltage change may be for how often it happens, with each load step as a point. */
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { allowedStepPercent, PST_LIMIT, PST_PASS_THRESHOLD } from '../../analysis/voltageFlicker.mjs';

const POINTS = 60;

/** @param {Array<{ label: string, repetitionsPerHour: number, deltaVPercent: number, pst: number }>} steps */
export function flickerCurveModel(steps) {
  const rates = steps.map(step => step.repetitionsPerHour);
  const changes = steps.map(step => step.deltaVPercent);
  const from = Math.min(1, ...rates) * 0.8;
  const to = Math.max(600, ...rates) * 1.5;
  const at = index => from * (to / from) ** (index / POINTS);
  const curve = level => Array.from({ length: POINTS + 1 }, (_, index) => [at(index), allowedStepPercent(at(index), level)]);
  return {
    type: 'line', title: 'Is each step below the flicker curve?', height: 320,
    description: 'Voltage change against changes an hour. A step above the upper line is visible to people.',
    x: { label: 'Voltage changes an hour', scale: 'log', min: from, max: to },
    y: { label: 'Voltage change', unit: '%', scale: 'log', min: Math.min(0.5, allowedStepPercent(to, PST_PASS_THRESHOLD), ...changes) * 0.8, max: Math.max(8, ...changes) * 1.3 },
    series: [{ name: `Limit, Pst ${PST_LIMIT}`, points: curve(PST_LIMIT) }, { name: `Planning level, Pst ${PST_PASS_THRESHOLD}`, points: curve(PST_PASS_THRESHOLD) }],
    points: steps.map(step => ({
      x: step.repetitionsPerHour, y: step.deltaVPercent, label: `${step.label}: ${tidyNumber(step.pst, 2)}`,
      status: step.pst > PST_LIMIT ? 'fail' : step.pst > PST_PASS_THRESHOLD ? 'warn' : 'pass',
    })),
  };
}
