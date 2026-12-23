// @ts-check
/** What an egress lighting check says: enough light on average, and enough at the darkest point. */
import { withUnit } from '../answerModel.mjs';
import { darkestPoint, NFPA_EGRESS_AVG_FC, NFPA_EGRESS_MAX_MIN_RATIO, NFPA_EGRESS_MIN_FC } from '../lighting.mjs';

/** 'pass', 'fail' or 'incomplete'. Studies saved before the minimum was required can hold a pass on the average alone. @param {any} check */
export function egressStatus(check) {
  if (check?.pass) return Number.isFinite(check.minFc) && check.minFc !== null ? 'pass' : 'incomplete';
  return check?.status === 'incomplete' ? 'incomplete' : 'fail';
}

/** @param {any} result the saved study @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeLighting(result) {
  const check = result?.egressCheck;
  if (!result?.valid || !Number.isFinite(check?.avgFc)) return null;
  const status = egressStatus(check);
  const estimate = check.minFc === null || check.minFc === undefined ? result.pointEstimate : null;
  const grid = result.pointGrid || estimate;
  const least = check.minFc ?? estimate?.minFc ?? null;
  const most = grid?.maxFc ?? null;
  const ratio = least > 0 && most !== null ? most / least : null;
  const guess = estimate ? ', estimate' : '';
  const inputs = result._inputs || {};
  const dark = grid ? darkestPoint(grid, inputs.roomLengthFt, inputs.roomWidthFt) : null;
  const averageOk = check.avgFc >= NFPA_EGRESS_AVG_FC;
  const pointsOk = least !== null && least >= NFPA_EGRESS_MIN_FC && !(ratio !== null && ratio > NFPA_EGRESS_MAX_MIN_RATIO);
  const low = least !== null && least < NFPA_EGRESS_MIN_FC;
  const average = withUnit(check.avgFc, 'fc');
  const faults = [
    averageOk ? '' : `The average is ${average}, and ${withUnit(NFPA_EGRESS_AVG_FC, 'fc')} is needed.`,
    low ? `The darkest point gets ${estimate ? 'about ' : ''}${withUnit(least, 'fc')}, and ${withUnit(NFPA_EGRESS_MIN_FC, 'fc')} is needed.` : '',
    !low && ratio !== null && ratio > NFPA_EGRESS_MAX_MIN_RATIO ? `The brightest point gets ${withUnit(ratio, '', 0)} times the light of the darkest, and ${NFPA_EGRESS_MAX_MIN_RATIO} times is the most allowed.` : '',
  ].filter(Boolean);
  const headline = faults.length ? `${averageOk && estimate ? `The average of ${average} is enough. ` : ''}${faults.join(' ')}`
    : status === 'pass' ? `The path is lit well enough: ${average} on average and ${withUnit(least, 'fc')} at the darkest point.`
      : least === null ? `The average of ${average} is enough. The darkest point was not checked.`
        : `The average of ${average} is enough. The darkest point should get about ${withUnit(least, 'fc')}, which is enough too.`;
  return {
    status: status === 'pass' ? 'pass' : faults.length ? 'fail' : 'warn',
    label: status === 'pass' ? undefined : status === 'fail' ? 'Fails' : faults.length ? 'Too dark by estimate' : least === null ? 'Partly checked' : 'Enough by estimate',
    headline,
    measures: [
      { label: 'Average light', value: check.avgFc, unit: 'fc', min: NFPA_EGRESS_AVG_FC, limitName: 'needs', warnAt: 1 },
      { label: `Darkest point${guess}`, value: least, unit: 'fc', min: NFPA_EGRESS_MIN_FC, limitName: 'needs', warnAt: 1, scale: 'log', ...(estimate && pointsOk ? { status: /** @type {'warn'} */ ('warn') } : {}) },
      ...(ratio === null ? [] : [{ label: `Brightest to darkest${guess}`, value: ratio, unit: 'to 1', digits: 0, max: NFPA_EGRESS_MAX_MIN_RATIO, warnAt: 1, ...(estimate && ratio <= NFPA_EGRESS_MAX_MIN_RATIO ? { status: /** @type {'warn'} */ ('warn') } : {}) }]),
    ],
    worst: dark ? { item: 'Darkest point', text: `${withUnit(dark.alongFt, 'ft')} along and ${withUnit(dark.acrossFt, 'ft')} across, measured from the corner` } : null,
    meaning: `${estimate ? 'The estimate takes an evenly diffuse luminaire and no reflections. It can’t prove the darkest point, so it is no pass. The IES file of your luminaire can. ' : ''}NFPA 101 asks for this when the lights start on emergency power. ${faults.length ? 'Move the luminaires closer to the dark end, or add one.' : ''}`.trim(),
    next: [
      ...(faults.length ? [{ label: 'Change the luminaires', action: 'fixtures' }] : []),
      ...(estimate || least === null ? [{ label: 'Load the IES file', action: 'ies' }] : []),
    ],
  };
}
