// @ts-check
/** The chance pictures of the Probabilistic Load Flow page: what is assumed, and what comes out. */
import { tidyNumber, withUnit } from '../../analysis/answerModel.mjs';
import { histogram, makeRng, sampleDistribution, summarizeStats, VOLTAGE_HIGH_PU, VOLTAGE_LOW_PU } from '../../analysis/probabilisticLoadFlow.mjs';

const DRAWS = 8000;

/** The fields each kind of distribution takes, with a word for each. */
export const DISTRIBUTIONS = {
  normal: { name: 'Bell curve around an average', fields: ['mean', 'sd'] },
  uniform: { name: 'Anywhere between two values, all as likely', fields: ['min', 'max'] },
  triangular: { name: 'Between two values, most often near one', fields: ['min', 'mode', 'max'] },
  beta: { name: 'Beta, from 0 to 1, as for solar or wind output', fields: ['alpha', 'beta'] },
  empirical: { name: 'My own measured values', fields: ['values'] },
  constant: { name: 'Always the same', fields: ['mean'] },
};

/** Where a distribution can't be used, by field. @param {any} dist @returns {Array<[string, string]>} */
export function distributionProblems(dist) {
  /** @type {Array<[string, string]>} */
  const problems = [];
  const need = (field, text) => { if (!Number.isFinite(dist[field])) problems.push([field, text]); };
  if (dist.type === 'constant' && !Number.isFinite(dist.value)) problems.push(['mean', 'Enter a value, such as 1 for the load as drawn.']);
  if (dist.type === 'normal') {
    need('mean', 'Enter the average, such as 1 for the load as drawn.');
    if (!(dist.sd >= 0)) problems.push(['sd', 'Enter a spread of 0 or more, such as 0.1.']);
  }
  if (['uniform', 'triangular'].includes(dist.type)) {
    need('min', 'Enter the lowest value.');
    if (!Number.isFinite(dist.max)) problems.push(['max', 'Enter the highest value.']);
    else if (dist.max < dist.min) problems.push(['max', 'Enter a highest value above the lowest one.']);
  }
  if (dist.type === 'triangular' && !(dist.mode >= dist.min && dist.mode <= dist.max)) problems.push(['mode', 'Enter a most likely value between the lowest and the highest.']);
  if (dist.type === 'beta') ['alpha', 'beta'].forEach(field => { if (!(dist[field] > 0)) problems.push([field, 'Enter a number above 0.']); });
  if (dist.type === 'empirical' && !dist.values?.length) problems.push(['values', 'Enter your values with commas between them, such as 0.8, 0.9, 1.']);
  if (dist.clampMin > dist.clampMax) problems.push(['clampmax', 'Enter an upper cut above the lower one.']);
  return problems;
}

/** Drawn with the study's own sampler, so what shows is what the runs use. A share below 0 counts as 0 there too. @param {any} dist */
export function drawnShares(dist) {
  const random = makeRng(1);
  return Array.from({ length: DRAWS }, () => Math.max(0, sampleDistribution(random, dist)));
}

const percent = value => withUnit(value * 100, '%', 0);

/** @param {any} dist @param {string} what 'load' or 'generation' */
export function distributionWords(dist, what) {
  if (distributionProblems(dist).length) return '';
  if (dist.type === 'constant') return `Every run uses ${percent(Math.max(0, dist.value))} of the ${what} on the One-Line.`;
  const stats = summarizeStats(drawnShares(dist));
  return `In 9 of 10 runs the ${what} is between ${percent(stats.p05)} and ${percent(stats.p95)} of what is drawn. The average is ${percent(stats.mean)}.`;
}

/** Steps of a histogram as shares of all runs. @param {Array<{ x0: number, x1: number, count: number }>} bins @param {number} scale @returns {Array<[number, number]>} */
function shares(bins, scale = 1) {
  const all = bins.reduce((sum, bin) => sum + bin.count, 0) || 1;
  const wide = bins.length === 1 && bins[0].x0 === bins[0].x1 ? (Math.abs(bins[0].x0) || 1) * 0.0005 : 0;
  const first = (bins[0].x0 - wide) * scale;
  const last = (bins[bins.length - 1].x1 + wide) * scale;
  return [[first, 0], ...bins.map(bin => /** @type {[number, number]} */ ([(bin.x0 - wide) * scale, (bin.count / all) * 100])), [last, 0]];
}

/** @param {any} dist @param {string} what @returns {import('../components/chartKit.mjs').LineModel | null} */
export function distributionChart(dist, what) {
  if (distributionProblems(dist).length || dist.type === 'constant') return null;
  const bins = histogram(drawnShares(dist), 24);
  return {
    type: 'line', title: `How often each ${what} comes up`, x: { label: `Share of the ${what} on the One-Line`, unit: '%', digits: 0 }, y: { label: 'Share of the runs', unit: '%', min: 0 }, height: 150,
    series: [{ name: what, step: true, points: shares(bins, 100) }], limits: [{ value: 100, axis: 'x', label: 'As drawn' }],
  };
}

/** The lowest voltage of each run, always with the limit on the axis. @param {any} result @returns {{ chart: import('../components/chartKit.mjs').LineModel, words: string } | null} */
export function lowestVoltageChart(result) {
  const bins = result.minVoltageHistogram || [];
  if (!bins.length) return null;
  const points = shares(bins);
  const low = Math.min(points[0][0], VOLTAGE_LOW_PU);
  const high = Math.max(points[points.length - 1][0], VOLTAGE_LOW_PU);
  const room = Math.max((high - low) * 0.08, 0.005);
  const below = bins.reduce((sum, bin) => sum + (bin.x1 <= VOLTAGE_LOW_PU ? bin.count : 0), 0);
  const all = bins.reduce((sum, bin) => sum + bin.count, 0) || 1;
  // The bar across the limit can't be split, so the share comes from the study and not from the bars.
  const share = Number.isFinite(result.belowLimitShare) ? result.belowLimitShare : low < VOLTAGE_LOW_PU && result.minVoltageStats?.max < VOLTAGE_LOW_PU ? 1 : result.minVoltageStats?.min >= VOLTAGE_LOW_PU ? 0 : null;
  return {
    chart: {
      type: 'line', title: 'The lowest voltage of each run', x: { label: 'Lowest voltage at any bus', unit: 'pu', digits: 3, min: low - room, max: high + room }, y: { label: 'Share of the runs', unit: '%', min: 0 }, height: 190,
      series: [{ name: 'Runs', step: true, points }], limits: [{ value: VOLTAGE_LOW_PU, axis: 'x', label: `Lowest allowed ${VOLTAGE_LOW_PU}` }],
      bands: [{ from: low - room, to: VOLTAGE_LOW_PU, axis: 'x', status: 'fail', label: 'Too low' }],
    },
    words: share === null ? `At least ${tidyNumber((below / all) * 100, 1)}% of the runs go below ${VOLTAGE_LOW_PU} pu. Run the study again for the exact share.`
      : `${withUnit(share * 100, '%', share > 0 && share < 1 ? 1 : 0)} of the runs go below ${VOLTAGE_LOW_PU} pu.${result.maxVoltageStats?.max > VOLTAGE_HIGH_PU ? ` The highest voltage reaches ${result.maxVoltageStats.max.toFixed(3)} pu, above ${VOLTAGE_HIGH_PU}.` : ''}`,
  };
}

/** @param {any} result @returns {import('../components/chartKit.mjs').LineModel | null} */
export function lossChart(result) {
  const bins = result.lossHistogram || [];
  if (!bins.length) return null;
  return {
    type: 'line', title: 'Loss in cables and transformers', x: { label: 'Loss', unit: 'kW' }, y: { label: 'Share of the runs', unit: '%', min: 0 }, height: 170,
    series: [{ name: 'Runs', step: true, points: shares(bins) }], ...(Number.isFinite(result.lossStats?.mean) ? { limits: [{ value: result.lossStats.mean, axis: 'x', label: 'Average' }] } : {}),
  };
}

/** What a run was set to, in one sentence. @param {any} inputs of the saved result */
export function runWords(inputs = {}) {
  const { samples, seed, loadDist, genDist } = inputs;
  if (!loadDist) return '';
  const numbers = value => tidyNumber(value, 3).replace(/\.?0+$/, '');
  const words = dist => ({
    constant: () => `always ${numbers(dist.value ?? dist.mean ?? 1)}`, normal: () => `a bell curve, average ${numbers(dist.mean)}, spread ${numbers(dist.sd)}`, uniform: () => `anywhere from ${numbers(dist.min)} to ${numbers(dist.max)}`,
    triangular: () => `from ${numbers(dist.min)} to ${numbers(dist.max)}, most often ${numbers(dist.mode)}`, beta: () => `beta ${numbers(dist.alpha)}, ${numbers(dist.beta)}`, empirical: () => `${dist.values?.length || 0} measured values`,
  })[dist?.type]?.() || 'as drawn';
  return `This is the result of ${tidyNumber(samples, 0)} runs with seed ${seed}. Load: ${words(loadDist)}. Generation: ${words(genDist)}.`;
}
