// @ts-check
/** Sentences that several sizing answers share. */
import { countOf, numberOrNull } from '../answerModel.mjs';

/** @param {any} value a number above 0, or null */
export const positive = value => { const number = numberOrNull(value); return number !== null && number > 0 ? number : null; };

/** Which loads of the project a study was sized for. @param {any} result */
export function servedLoadsNote(result) {
  const { count, total } = result?.servedLoads || {};
  if (!positive(total)) return '';
  return `Sized for ${count === total ? `all ${countOf(total, 'loads')}` : `${count} of ${countOf(total, 'loads')}`} in the Load List.`;
}

/** Site values the result rests on that nobody entered. @param {any} result */
export const startingValuesNote = result => (result?.startingValues?.length
  ? `Nobody entered these, they are the page’s starting values: ${result.startingValues.join(', ')}.` : '');

/** "a 90 A", "an 80 A": the article as the number is said. @param {string} text starts with a number */
export const aOrAn = text => `${/^(8|11(,\d{3})?(?![\d,])|18(,\d{3})?(?![\d,]))/.test(text) ? 'an' : 'a'} ${text}`;
