// @ts-check
/** How a typed or stored harmonic spectrum is read. Every harmonic study and the One-Line preview read it here. */

/** The "order:percent" parts of a typed spectrum. Spaces around the colon don't split a pair. @param {any} text */
const partsOf = text => String(text).replace(/%/g, '').replace(/\s*([:=])\s*/g, '$1').split(/[,;\s]+/).filter(Boolean);

/** @param {string} part "5:20" @returns {[number, number] | null} null for a part that is no pair of numbers */
function readPart(part) {
  const [orderText, percentText, more] = part.split(/[:=]/);
  if (!orderText || !percentText || more !== undefined) return null;
  const [order, percent] = [Number(orderText), Number(percentText)];
  return Number.isFinite(order) && Number.isFinite(percent) ? [order, percent] : null;
}

/**
 * Convert a spectrum description to a map of harmonic order to percent. It takes "5:20%", "5: 20", "5=20" and
 * "5:20; 7:14", a list that starts at order 1, or an object.
 * @param {any} spec
 * @returns {Record<string, number>}
 */
export function parseSpectrum(spec) {
  if (!spec) return {};
  /** @type {Array<[number, number] | null>} */
  const pairs = Array.isArray(spec) ? spec.map((percent, index) => [index + 1, Number(percent)])
    : typeof spec === 'object' ? Object.entries(spec).map(([order, percent]) => [Number(order), Number(percent)])
      : partsOf(spec).map(readPart);
  /** @type {Record<string, number>} */
  const parsed = {};
  pairs.forEach(pair => {
    if (pair && pair[0] > 1 && Number.isFinite(pair[1]) && pair[1] !== 0) parsed[pair[0]] = pair[1];
  });
  return parsed;
}

/**
 * The parts of a typed spectrum that can't be used, so that a page can ask for them: no "order:percent" pair, an order
 * below 2 or between two orders, or a negative percent. Spectrum tables start with the fundamental, "1:100", which is
 * no mistake.
 * @param {any} spec such as "5:20, 7;14" @returns {string[]} here "7" and "14"
 */
export const unreadSpectrumParts = spec => (typeof spec === 'string' ? partsOf(spec).filter(part => {
  const pair = readPart(part);
  if (!pair) return true;
  const [order, percent] = pair;
  return !(order === 1 && percent === 100) && (!Number.isInteger(order) || order < 2 || percent < 0);
}) : []);

const HOW_TO_TYPE = 'Use "order:percent" pairs such as 5:20, 7:14, 11:9.';

/** Why a spectrum can't be judged: it is blank, or all or part of it can't be read. '' for one that was read whole. @param {any} rawSpectrum @param {Record<string, number>} [parsed] */
export function spectrumProblem(rawSpectrum, parsed = parseSpectrum(rawSpectrum)) {
  if (!Object.keys(parsed).length) {
    // "5:0" says that there is none, which is an answer.
    if (typeof rawSpectrum === 'string' && partsOf(rawSpectrum).length && partsOf(rawSpectrum).every(readPart)) return '';
    const blank = rawSpectrum && typeof rawSpectrum === 'object' ? !Object.keys(rawSpectrum).length : !String(rawSpectrum ?? '').trim();
    return blank ? 'No harmonic spectrum was entered, so distortion is 0% by default. Enter "order:percent" pairs such as 5:20, 7:14, 11:9.'
      : `The harmonic spectrum could not be read. ${HOW_TO_TYPE}`;
  }
  // Only what the study leaves out. An order between two others is counted in the distortion.
  const unread = typeof rawSpectrum === 'string' ? partsOf(rawSpectrum).filter(part => !readPart(part)) : [];
  return unread.length ? `Part of the harmonic spectrum could not be read and was left out: ${unread.join(', ')}. ${HOW_TO_TYPE}` : '';
}

/**
 * Plain-language problems with a harmonic spectrum that would otherwise show up as a misleading 0% distortion.
 * @param {Record<string, number>} parsedSpectrum @param {any} rawSpectrum @returns {string[]}
 */
export function spectrumWarnings(parsedSpectrum, rawSpectrum) {
  const values = Object.values(parsedSpectrum || {}).map(Number);
  return [
    spectrumProblem(rawSpectrum, parsedSpectrum || {}),
    values.length && Math.max(...values) <= 1 ? 'Every harmonic magnitude is 1% or less. Spectrum values are percent of the fundamental (20 means 20%, not 0.2).' : '',
  ].filter(Boolean);
}
