// @ts-check
/** What a saved Sag-Tension result says: whether the line clears the ground, and how hard the conductor pulls. */
import { withUnit } from '../answerModel.mjs';

/** NESC lets the loaded conductor reach 60% of its rated strength. Unloaded at 60 °F, 25% is the usual limit without dampers. */
export const LOADED_LIMIT_PCT = 60;
export const UNLOADED_LIMIT_PCT = 25;

/** @param {any} value @returns {value is number} */
const known = value => typeof value === 'number' && Number.isFinite(value);

/** @param {any} result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeSagTension(result) {
  if (!known(result?.designSagFt)) return null;
  // Results from before the hot sag was worked out for the longest span hold only the loaded sag and the table.
  const table = result.stringingTable || [];
  const hottest = [...table].sort((a, b) => b.sagFt - a.sagFt)[0];
  const largest = result.maximumSag || (hottest?.sagFt > result.designSagFt
    ? { sagFt: hottest.sagFt, label: `Hot, ${hottest.tempF} °F`, spanFt: result.rulingSpan } : { sagFt: result.designSagFt, label: 'Under ice and wind', spanFt: result.rulingSpan });
  const { groundClearanceFt: clearance, inputs = {} } = result;
  const required = inputs.requiredClearanceFt;
  const loaded = Math.max(...(result.loadingCases || []).map((/** @type {any} */ item) => item.tensionPctUts), known(result.designTensionPctUts) ? result.designTensionPctUts : 0);
  const unloaded = result.unloaded60FPctUts;
  const checked = known(clearance) && known(required);
  const tooHigh = loaded > LOADED_LIMIT_PCT;
  const tight = known(unloaded) && unloaded > UNLOADED_LIMIT_PCT;
  const feet = (/** @type {number} */ value) => withUnit(value, 'ft', 1);
  const cause = `${largest.label.charAt(0).toLowerCase()}${largest.label.slice(1)}`;
  const sag = `The ${withUnit(largest.spanFt, 'ft', 0)} span sags ${feet(largest.sagFt)} at most (${cause}).`;
  const short = checked && clearance < required;
  return {
    status: short || tooHigh ? 'fail' : checked ? (tight ? 'warn' : 'pass') : tight ? 'warn' : 'info',
    ...(tight && !short && !tooHigh ? { label: checked ? 'Clears, tension is high' : 'Tension is high' } : {}),
    headline: short ? `The line hangs ${feet(required - clearance)} too low. ${sag}`
      : checked ? `The line clears the ground by ${feet(clearance)}, and ${withUnit(required, 'ft')} is needed. ${sag}` : sag,
    measures: [
      ...(known(clearance) ? [{ label: 'Clearance to ground', value: clearance, unit: 'ft', digits: 1, min: known(required) ? required : null, limitName: 'needed' }] : []),
      { label: 'Largest sag', value: largest.sagFt, unit: 'ft', digits: 2, note: largest.label },
      { label: 'Highest tension under load', value: loaded, unit: '%', digits: 1, max: LOADED_LIMIT_PCT, limitName: 'NESC limit', warnAt: 1 },
      ...(known(unloaded) ? [{ label: 'Tension without load at 60 °F', value: unloaded, unit: '%', digits: 1, max: UNLOADED_LIMIT_PCT, limitName: 'usual limit', status: /** @type {'pass' | 'warn'} */ (tight ? 'warn' : 'pass'), note: tight ? 'Add vibration dampers or lower the design tension.' : '' }] : []),
    ],
    meaning: [
      known(clearance) ? '' : 'Enter the height of the attachments and the clearance you need to check the line against the ground.',
      known(inputs.maxOperatingTempF) ? 'Hold the largest sag against the ground, not the sag under ice.' : 'The hot sag is for the highest installation temperature. In service the conductor can get hotter and sag more, so enter its highest temperature.',
    ].filter(Boolean).join(' '),
    next: [{ label: 'Export the stringing table', action: 'export' }],
  };
}
