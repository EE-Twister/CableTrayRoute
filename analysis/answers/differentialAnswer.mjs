// @ts-check
/** What the differential protection study says: whether the relay does the right thing in the case that was tested. */
import { TEST_CASES } from '../differentialProtection.mjs';
import { numberOrNull, tidyNumber } from '../answerModel.mjs';

/** @param {any} result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeDifferentialProtection(result) {
  const trip = result?.tripResult;
  const op = numberOrNull(result?.currents?.iOp);
  const threshold = numberOrNull(trip?.threshold);
  if (op === null || threshold === null) return null;
  const test = TEST_CASES[result.inputs?.testCase];
  const correct = test ? trip.trip === test.trips : null;
  const mismatch = numberOrNull(result.ctMismatch?.mismatchPct);
  const badTap = result.ctMismatch?.acceptable === false;
  const blocked = result.harmonic?.restrain && !trip.unrestrainedTrip;
  // The study warns below 10% of the curve.
  const close = !trip.trip && !blocked && numberOrNull(trip.marginPct) !== null && trip.marginPct < 10;
  const does = trip.trip ? 'trips' : 'does not trip';
  const zone = result.systemLabel ? ` at ${result.systemLabel}` : '';
  const verdict = correct === null ? 'info' : !correct ? 'fail' : close || badTap ? 'warn' : 'pass';
  const by = trip.unrestrainedTrip ? 'The high-set element trips, whatever the restraint.'
    : blocked ? `The harmonics hold the relay back: ${tidyNumber(numberOrNull(result.harmonic.secondPct), 1)}% second and ${tidyNumber(numberOrNull(result.harmonic.fifthPct), 1)}% fifth.`
      : `The two sides differ by ${tidyNumber(op, 2)} pu, and the relay trips above ${tidyNumber(threshold, 2)} pu.`;
  return {
    status: verdict,
    label: correct === null ? 'Case not chosen' : !correct ? 'Wrong result' : badTap ? 'Correct, but check the tap' : close ? 'Correct, but close to the curve' : 'Correct',
    headline: test ? `The relay ${does} for ${test.name}${zone}${correct ? ', as it should.' : test.trips ? '. It should trip.' : '. It should not trip.'}` : `The relay ${does} at these currents${zone}.`,
    measures: [
      {
        label: 'Operating current', value: op, unit: 'pu', digits: 2, limitName: test?.trips ? 'trips above' : 'must stay below',
        // Held back by the harmonics, the current is past the line and still no trip: a bar against that line would say the opposite.
        ...(blocked ? {} : test?.trips ? { min: threshold } : { max: threshold }),
        warnAt: 1, status: verdict === 'info' ? 'info' : !correct ? 'fail' : close ? 'warn' : 'pass', note: blocked ? `The relay trips above ${tidyNumber(threshold, 2)} pu, but the harmonics hold it back.` : '',
      },
      { label: 'Tap against the CT ratios', value: mismatch, unit: '%', digits: 1, max: 5, warnAt: 1, limitName: 'limit', status: badTap ? 'warn' : 'pass', note: `The tap that fits is ${tidyNumber(numberOrNull(result.ctMismatch?.nominalTap), 3)}.` },
    ],
    meaning: [
      by,
      correct === false && test?.trips ? 'A fault in the zone would stay on until a backup device clears it. Lower the pickup or the slopes, or check the blocking and the CTs.' : '',
      correct === false && !test?.trips ? 'The relay would switch off healthy equipment. Correct the tap first, then raise the slope.' : '',
      badTap ? 'A wrong tap makes a difference that isn’t there, and it grows with the current.' : '',
    ].filter(Boolean).join(' '),
    next: [
      ...(badTap ? [{ label: 'Set the tap', action: 'tap' }] : []),
      ...(!test ? [{ label: 'Say which case this is', action: 'case' }] : [{ label: test.trips ? 'Test an outside fault' : 'Test an inside fault', action: test.trips ? 'outside' : 'inside' }]),
    ],
    notes: ['Magnitudes only. The phase shift of a delta-wye transformer and CT saturation are not modelled.'],
  };
}
