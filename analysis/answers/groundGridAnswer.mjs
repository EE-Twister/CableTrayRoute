// @ts-check
/** What a ground grid check says: can a person be hurt by touching the equipment or by a step, and how far the ground rises. */
import { withUnit } from '../answerModel.mjs';

/** From this share of a limit the study asks for more margin (src/groundgridSafetyPresentation.js). */
const REVIEW_FROM = 0.85;
const volts = (/** @type {number} */ value) => withUnit(value, 'V', 0);

/** @param {any} result of analyzeGroundGrid() @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeGroundGrid(result) {
  if (!(result?.Etouch > 0) || !(result?.Estep > 0)) return null;
  const touch = result.Em / result.Etouch;
  const step = result.Es / result.Estep;
  const rises = result.GPR > result.Etouch;
  const failed = touch > 1 || step > 1;
  const near = Math.max(touch, step) >= REVIEW_FROM;
  const closer = touch >= step ? 'Touch' : 'Step';
  const headline = failed ? [
    touch > 1 ? `Someone who touches the equipment in a fault can get ${volts(result.Em)}, and ${volts(result.Etouch)} is the limit.` : '',
    step > 1 ? `One step across the ground can give ${volts(result.Es)}, and ${volts(result.Estep)} is the limit.` : '',
  ].filter(Boolean).join(' ')
    : `Touch and step voltage are within their limits. ${closer} voltage is the closer one, at ${Math.round(Math.max(touch, step) * 100)}%.`;
  return {
    status: failed ? 'fail' : near || rises ? 'warn' : 'pass',
    label: failed ? undefined : near ? undefined : rises ? 'Passes, one thing to review' : undefined,
    headline,
    measures: [
      { label: 'Touch voltage', value: result.Em, unit: 'V', digits: 0, max: result.Etouch, warnAt: REVIEW_FROM },
      { label: 'Step voltage', value: result.Es, unit: 'V', digits: 0, max: result.Estep, warnAt: REVIEW_FROM },
      { label: 'Rise of the whole grid', value: result.GPR, unit: 'V', digits: 0, max: result.Etouch, limitName: 'touch limit', status: rises ? 'warn' : 'pass', note: rises ? 'Above the touch limit. A fence, a phone line, a pipe or a neutral that leaves the site can carry it to people outside.' : '' },
    ],
    meaning: `The limits hold for a person of ${result.bw || 70} kg while the fault lasts. ${failed ? 'Put conductors closer together, add rods at the edge, or cover the ground with crushed rock. A faster relay raises the limits.' : 'They depend on the soil, the grid current and the clearing time that are entered. Use measured values.'}`,
    next: [
      ...(failed || near || rises ? [{ label: 'See what to change', action: 'coach' }] : []),
      { label: 'Check the earth fault current', href: 'shortCircuit.html' },
    ],
  };
}
