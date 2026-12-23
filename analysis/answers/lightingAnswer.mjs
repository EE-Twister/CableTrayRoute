// @ts-check
/** What an egress lighting check says: enough light on average, and enough at the darkest point. */
import { withUnit } from '../answerModel.mjs';
import { darkestPoint, directionNotEntered, egressStatus, NFPA_EGRESS_AVG_FC, NFPA_EGRESS_MAX_MIN_RATIO, NFPA_EGRESS_MIN_FC, usesOneSideOnly } from '../lighting.mjs';

/** @param {any} result the saved study @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeLighting(result) {
  const check = result?.egressCheck;
  if (!result?.valid || !Number.isFinite(check?.avgFc)) return null;
  const status = egressStatus(result);
  const estimate = check.minFc === null || check.minFc === undefined ? result.pointEstimate : null;
  const grid = result.pointGrid || estimate;
  const least = check.minFc ?? estimate?.minFc ?? null;
  const most = grid?.maxFc ?? null;
  const ratio = least > 0 && most !== null ? most / least : null;
  // Points from the IES file that are no pass yet: of an older save with one side of the luminaire, or with its direction not entered.
  const oneSide = usesOneSideOnly(result);
  const held = Boolean(result.pointGrid) && status === 'incomplete';
  const unturned = Boolean(result.pointGrid) && directionNotEntered(result._inputs);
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
      : held ? (oneSide ? 'The light at each point comes from one side of the luminaire only, so it is not checked.' : `The average of ${average} and the darkest point of ${withUnit(least, 'fc')} are enough if the 0° plane of the luminaires points along the room. Their direction is not entered.`)
        : least === null ? `The average of ${average} is enough. The darkest point was not checked.`
          : `The average of ${average} is enough. The darkest point should get about ${withUnit(least, 'fc')}, which is enough too.`;
  return {
    status: status === 'pass' ? 'pass' : faults.length ? 'fail' : 'warn',
    label: status === 'pass' ? undefined : status === 'fail' ? 'Fails' : faults.length ? 'Too dark by estimate' : least === null || held ? 'Partly checked' : 'Enough by estimate',
    headline,
    measures: [
      { label: 'Average light', value: check.avgFc, unit: 'fc', min: NFPA_EGRESS_AVG_FC, limitName: 'needs', warnAt: 1, ...(held && averageOk ? { status: /** @type {'warn'} */ ('warn') } : {}) },
      { label: `Darkest point${guess}`, value: least, unit: 'fc', min: NFPA_EGRESS_MIN_FC, limitName: 'needs', warnAt: 1, scale: 'log', ...((estimate || held) && pointsOk ? { status: /** @type {'warn'} */ ('warn') } : {}) },
      ...(ratio === null ? [] : [{ label: `Brightest to darkest${guess}`, value: ratio, unit: 'to 1', digits: 0, max: NFPA_EGRESS_MAX_MIN_RATIO, warnAt: 1, ...((estimate || held) && ratio <= NFPA_EGRESS_MAX_MIN_RATIO ? { status: /** @type {'warn'} */ ('warn') } : {}) }]),
    ],
    worst: dark ? { item: 'Darkest point', text: `${withUnit(dark.alongFt, 'ft')} along and ${withUnit(dark.acrossFt, 'ft')} across, measured from the corner` } : null,
    meaning: `${estimate ? 'The estimate takes an evenly diffuse luminaire and no reflections. It can’t prove the darkest point, so it is no pass. The IES file of your luminaire can. ' : oneSide ? 'Load the IES file again. The page then uses every direction in it. ' : unturned ? `This luminaire does not shine the same all round, so it matters which way it is turned. ${held ? '' : 'Its direction is not entered, so its 0° plane is taken along the room. '}` : ''}NFPA 101 asks for this when the lights start on emergency power. ${faults.length ? 'Move the luminaires closer to the dark end, or add one.' : ''}`.trim(),
    next: [
      ...(unturned ? [{ label: 'Enter the direction', action: 'direction' }] : []),
      ...(faults.length ? [{ label: 'Change the luminaires', action: 'fixtures' }] : []),
      ...(estimate || least === null || oneSide ? [{ label: 'Load the IES file', action: 'ies' }] : []),
    ],
  };
}
