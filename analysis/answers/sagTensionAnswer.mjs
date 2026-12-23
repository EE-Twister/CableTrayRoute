// @ts-check
/** What a saved Sag-Tension result says: whether the line clears the ground, and how hard the conductor pulls. */
import { tidyNumber, withUnit } from '../answerModel.mjs';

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
  const { groundClearanceFt: afterLoad, inputs = {} } = result;
  // A result saved with a clearance of 0 or less was checked against nothing.
  const required = inputs.requiredClearanceFt > 0 ? inputs.requiredClearanceFt : null;
  const loaded = Math.max(...(result.loadingCases || []).map((/** @type {any} */ item) => item.tensionPctUts), known(result.designTensionPctUts) ? result.designTensionPctUts : 0);
  const unloaded = result.unloaded60FPctUts;
  const checked = known(afterLoad) && known(required);
  // A result from before creep was allowed for has no word on the long run, so its clearance is not settled.
  const longTerm = result.longTerm || { from: 'old', sagFt: null, clearanceFt: null, open: 'old', label: '' };
  const maker = longTerm.from === 'maker';
  const clearance = longTerm.clearanceFt ?? afterLoad;
  const tooHigh = loaded > LOADED_LIMIT_PCT;
  const tight = known(unloaded) && unloaded > UNLOADED_LIMIT_PCT;
  const feet = (/** @type {number} */ value) => withUnit(value, 'ft', 1);
  const cause = `${largest.label.charAt(0).toLowerCase()}${largest.label.slice(1)}`;
  const span = `The ${withUnit(largest.spanFt, 'ft', 0)} span sags`;
  const sag = maker ? `${span} ${feet(longTerm.sagFt)} by the final sag that you entered.`
    : `${span} ${feet(largest.sagFt)} after the design load (${cause})${known(longTerm.sagFt) ? `, and up to ${feet(longTerm.sagFt)} after years of creep` : ''}.`;
  const lowest = maker ? clearance : afterLoad;
  const short = checked && lowest < required;
  const incomplete = checked && !short && (Boolean(longTerm.open) || clearance < required);
  const need = `${withUnit(required, 'ft')} is needed`;
  const open = `The line clears the ground by ${feet(lowest)} ${maker ? 'with the final sag that you entered' : 'after the design load'}, and ${need}. `;
  const why = /** @type {Record<string, string>} */ ({
    old: 'Creep is not in this result. Run the study again.',
    kind: 'Creep is not in it. Choose what the conductor is made of, or enter its final sag from the maker’s table or a SAG10 run.',
    steel: 'The page does not know how much steel this conductor has, and with little steel it creeps faster when it runs this hot. Choose the conductor from the list, or enter its final sag from the maker’s table or a SAG10 run.',
    hot: 'This conductor creeps faster when it runs this hot, and that is not in it. Enter its final sag from the maker’s table or a SAG10 run.',
    low: `That sag is much less than the ${feet(largest.sagFt)} worked out here. Check that it is for this conductor, span, tension and temperature.`,
  });
  return {
    status: short || tooHigh ? 'fail' : checked ? (tight || incomplete ? 'warn' : 'pass') : tight ? 'warn' : 'info',
    ...(!short && !tooHigh && (tight || incomplete) ? { label: incomplete ? 'Incomplete' : checked ? 'Clears, tension is high' : 'Tension is high' } : {}),
    headline: short ? `The line hangs ${feet(required - lowest)} too low. ${sag}`
      : incomplete ? `${open}${why[longTerm.open] || `Years of creep can bring that down to ${feet(clearance)}. Enter the final sag from the maker’s table or a SAG10 run.`}`
        : checked ? `The line clears the ground by ${feet(clearance)}${maker ? '' : ' after years of creep'}, and ${need}. ${sag}` : sag,
    measures: [
      ...(known(afterLoad) && !maker ? [{ label: 'Clearance after the design load', value: afterLoad, unit: 'ft', digits: 1, min: known(required) ? required : null, limitName: 'needed', ...(incomplete ? { status: /** @type {'na'} */ ('na') } : {}) }] : []),
      ...(known(longTerm.clearanceFt) ? [{ label: maker ? 'Clearance with the final sag' : 'Clearance after years of creep', value: clearance, unit: 'ft', digits: 1, min: known(required) ? required : null, limitName: 'needed', ...(incomplete ? { status: /** @type {'na'} */ ('na') } : {}) }] : []),
      { label: maker ? 'Largest sag worked out here' : 'Largest sag', value: largest.sagFt, unit: 'ft', digits: 2, note: largest.label },
      { label: 'Highest tension under load', value: loaded, unit: '%', digits: 1, max: LOADED_LIMIT_PCT, limitName: 'NESC limit', warnAt: 1 },
      ...(known(unloaded) ? [{ label: 'Tension without load at 60 °F', value: unloaded, unit: '%', digits: 1, max: UNLOADED_LIMIT_PCT, limitName: 'usual limit', status: /** @type {'pass' | 'warn'} */ (tight ? 'warn' : 'pass'), note: tight ? 'Add vibration dampers or lower the design tension.' : '' }] : []),
    ],
    meaning: [
      known(afterLoad) ? '' : 'Enter the height of the attachments and the clearance you need to check the line against the ground.',
      known(inputs.maxOperatingTempF) ? 'Hold the largest sag against the ground, not the sag under ice.' : 'The hot sag is for the highest temperature of the table. In service the conductor can get hotter and sag more, so enter its highest temperature.',
      longTerm.from === 'allowance' ? `Creep is allowed for as ${tidyNumber(longTerm.strain * 100, 3)}% more length in 10 years, which is generous. A final sag from the maker’s table or a SAG10 run may be less, and decides when you enter it.` : '',
    ].filter(Boolean).join(' '),
    next: [{ label: 'Export the tables', action: 'export' }],
  };
}
