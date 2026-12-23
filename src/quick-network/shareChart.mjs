// @ts-check
/** What holds the fault current back at one place: each part's share of the impedance, as bars that add up to the whole. */
import { impedanceShares } from '../../analysis/quickNetwork.mjs';
import { partName } from '../../analysis/answers/quickNetworkAnswers.mjs';

const MOST = 7;
const capital = (/** @type {string} */ text) => text[0].toUpperCase() + text.slice(1);

/**
 * @param {any} result one location of a short circuit result
 * @param {{ named?: boolean }} [options] `named` shows the tags of the project in place of "Supply" and "Transformer"
 * @returns {import('../components/chartKit.mjs').ChartModel | null}
 */
export function shareChart(result, { named = false } = {}) {
  const parts = impedanceShares(result);
  if (!parts.length) return null;
  // On a long path the small ones go together, so that the chart stays readable.
  const small = parts.length > MOST ? [...parts].sort((a, b) => a.share - b.share).slice(0, parts.length - MOST + 1) : [];
  const shown = parts.filter(part => !small.includes(part));
  return {
    type: 'buildup', title: 'What holds the fault current back', unit: '%', digits: 0,
    steps: [
      ...shown.map(part => ({ label: named ? String(part.tag) : capital(partName(part).replace(/^the /, '')), value: part.share * 100, ...(part.detail ? { note: part.detail } : {}) })),
      ...(small.length ? [{ label: `${small.length} smaller parts`, value: small.reduce((sum, part) => sum + part.share * 100, 0) }] : []),
      { label: 'Whole path', value: 100, total: true },
    ],
  };
}
