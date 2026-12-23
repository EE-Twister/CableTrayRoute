// @ts-check
/** What the magnetic field check says. The page saves no study, so this is used by the page alone. */
import { withUnit } from '../answerModel.mjs';

/**
 * @param {{ bRms_uT: number, publicLimit: number, workLimit: number, distanceIn: number, publicFromIn: number, workFromIn: number }} result
 *   `publicFromIn` and `workFromIn` are the distances from the tray edge at which the field falls to each limit, 0 when it is lower everywhere
 * @returns {import('../answerModel.mjs').AnswerInput}
 */
export function describeEmf({ bRms_uT, publicLimit, workLimit, distanceIn, publicFromIn, workFromIn }) {
  const overWork = bRms_uT > workLimit;
  const overPublic = bRms_uT > publicLimit;
  const inches = value => `${Math.ceil(value * 10 - 1e-6) / 10} in`;
  const field = withUnit(bRms_uT, 'µT');
  const place = `${Number(distanceIn.toPrecision(5))} in from the tray`;
  return {
    status: overWork ? 'fail' : overPublic ? 'warn' : undefined,
    label: overWork ? 'Above both limits' : overPublic ? 'Above the public limit' : undefined,
    headline: overPublic
      ? `The field is ${field} at ${place}, above the ${overWork ? `work limit of ${workLimit}` : `public limit of ${publicLimit}`} µT.`
      : `The field is ${field} at ${place}, ${bRms_uT < publicLimit / 100 ? 'less than 1' : Math.ceil((bRms_uT / publicLimit) * 100)}% of the public limit.`,
    measures: [
      { label: 'Against the public limit', value: bRms_uT, unit: 'µT', max: publicLimit },
      { label: 'Against the limit at work', value: bRms_uT, unit: 'µT', max: workLimit },
    ],
    meaning: publicFromIn > 0
      ? `The field is above the public limit up to ${inches(publicFromIn)} from the tray edge${workFromIn > 0 ? `, and above the limit at work up to ${inches(workFromIn)}` : ''}. Keep places that are open to the public farther away.`
      : 'At this height the field stays below the public limit right up to the tray edge.',
    notes: overPublic ? ['More distance, phases closer together, or cables in trefoil lower the field.'] : [],
  };
}
