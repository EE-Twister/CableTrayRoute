// @ts-check
/** What a saved Conduit Bend Schedule says: where the marks go, how many degrees each run uses, and whether each pull box is large enough. */
import { countOf } from '../answerModel.mjs';

/** NEC 358.26 and its counterparts for IMC, RMC and LFMC. */
export const DEGREES_BETWEEN_PULL_POINTS = 360;

const BENDS = Object.freeze({ offset: 'an offset', saddle: 'a saddle' });
/** Two decimals, since an electrician reads the tape to a sixteenth. @param {number} value */
const inches = value => `${Number(value.toFixed(2))} in`;
const tooShort = (/** @type {any} */ bend) => bend.type === '90' && !bend.noTakeUp && bend.markSpacing <= 0;

/** Where the marks of one bend go. @param {any} bend */
function markWords(bend) {
  if (bend.noTakeUp) return 'There is no take-up for this size of rigid conduit or IMC, so the mark is not worked out.';
  if (tooShort(bend)) return `A stub of ${inches(bend.dimension)} is too short for this bender. Bend it longer and cut it back.`;
  if (bend.type === '90') return `Mark the conduit ${inches(bend.markSpacing)} from its end for a stub of ${inches(bend.dimension)}.`;
  if (bend.type === 'kick') return `Bend ${inches(bend.markSpacing)} before the point that has to be ${inches(bend.dimension)} off the line.`;
  return `Put the marks ${inches(bend.markSpacing)} apart for ${BENDS[/** @type {'offset'} */ (bend.type)] || 'a bend'} of ${inches(bend.dimension)}.`;
}

/** @param {any} result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeConduitBendSchedule(result) {
  const runs = Array.isArray(result?.runs) ? result.runs : null;
  if (!runs?.length) return null;
  const boxes = result.pullBoxResults || [];
  const limit = DEGREES_BETWEEN_PULL_POINTS;
  const over = runs.filter((/** @type {any} */ run) => run.totalDegrees > limit);
  // A bend without a height is left out of the total, so its run can't pass.
  const unsure = runs.filter((/** @type {any} */ run) => !run.nec358_24Pass && run.totalDegrees <= limit);
  const empty = runs.filter((/** @type {any} */ run) => run.nec358_24Pass && !run.bends.length);
  const most = [...runs].sort((a, b) => b.totalDegrees - a.totalDegrees)[0];
  const bends = runs.flatMap((/** @type {any} */ run) => run.bends);
  const short = bends.filter(tooShort);
  const custom = boxes.filter((/** @type {any} */ box) => box.standardBox && !box.standardBox.adequate);
  const wrong = boxes.filter((/** @type {any} */ box) => box.error);
  // The degrees of such a run are known, but not where its mark goes.
  const unmarked = runs.filter((/** @type {any} */ run) => !unsure.includes(run) && run.bends.some((/** @type {any} */ bend) => bend.noTakeUp));
  const open = boxes.filter((/** @type {any} */ box) => box.incomplete);
  const largest = boxes.filter((/** @type {any} */ box) => box.minLength).sort((/** @type {any} */ a, /** @type {any} */ b) => Math.max(b.minLength, b.minWidth) - Math.max(a.minLength, a.minWidth))[0];
  const checked = runs.length - unsure.length - empty.length;
  const total = runs.length + boxes.length;
  const degrees = `${most.label} uses ${most.totalDegrees}° of the ${limit}° allowed between pull points.`;
  return {
    status: over.length ? 'fail' : short.length || custom.length ? 'warn' : checked ? 'pass' : 'na',
    ...(!over.length && short.length ? { label: 'Stub too short' } : !over.length && custom.length ? { label: 'Needs a custom box' } : {}),
    headline: over.length
      ? `${most.label} has ${most.totalDegrees}° of bends, ${most.totalDegrees - limit}° over the ${limit}° allowed between pull points.${over.length > 1 ? ` ${countOf(over.length, 'runs')} are over.` : ''}`
      : bends.length === 1 ? `${markWords(bends[0])} ${degrees}` : bends.length ? `${short.length ? `${markWords(short[0])} ` : ''}${degrees}` : 'No bend has a height yet.',
    measures: [
      { label: 'Most degrees between pull points', value: bends.length ? most.totalDegrees : null, unit: '°', max: limit, limitName: 'NEC limit', warnAt: 1, item: runs.length > 1 ? most.label : '' },
      ...(largest ? [{ label: 'Largest pull box needed', value: Math.max(largest.minLength, largest.minWidth), unit: 'in', item: boxes.length > 1 ? largest.label : '', note: largest.standardBox.adequate ? `The next standard box is ${largest.standardBox.length} x ${largest.standardBox.width} in.` : 'Larger than the standard boxes in the list.' }] : []),
    ],
    worst: runs.length > 1 ? { item: most.label, text: `${most.totalDegrees}°` } : null,
    coverage: {
      done: total - unsure.length - empty.length - wrong.length - open.length - unmarked.length, total, unit: 'runs and boxes',
      ...(unsure.length + empty.length + wrong.length + open.length + unmarked.length ? {} : { text: boxes.length ? `${countOf(runs.length, 'runs')} and ${countOf(boxes.length, 'pull boxes', 'pull box')} checked.` : `${countOf(runs.length, 'runs')} checked. No pull box is entered.` }),
      missed: [
        ...unsure.map((/** @type {any} */ run) => ({ label: run.label, reason: 'a bend has no height' })),
        ...empty.map((/** @type {any} */ run) => ({ label: run.label, reason: 'it has no bends' })),
        ...wrong.map((/** @type {any} */ box) => ({ label: box.label, reason: box.error })),
        ...open.map((/** @type {any} */ box) => ({ label: box.label, reason: box.incomplete })),
        ...unmarked.map((/** @type {any} */ run) => ({ label: run.label, reason: 'no take-up for this conduit' })),
      ],
    },
    meaning: over.length ? 'Add a pull box or a conduit body between the bends. The count starts again at each pull point.'
      : 'The marks are for a hand bender with the usual take-up. Check them against the chart of your own bender before you bend.',
    next: over.length ? [{ label: 'Add a pull point', action: 'add-pull-point' }] : [{ label: 'Check the pull in Pull Cards', href: 'pullcards.html' }],
  };
}
