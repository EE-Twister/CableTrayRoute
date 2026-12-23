// @ts-check
/** The total of an estimate as one bar, split into its parts. What has no price is hatched and named, not left out. */
import { dollars } from '../../analysis/answers/costAnswers.mjs';
import { escapeText } from '../components/resultViz.mjs';

const SERIES = { Cable: 1, Tray: 2, 'Tray Support': 5, Conduit: 3, Ductbank: 4, Contingency: 6 };
const WORDS = { priced: '', partly: 'some lines have no price', unpriced: 'no price, counted as $0', 'left out': 'not counted' };

/** @param {ReturnType<typeof import('../../analysis/costEstimateRun.mjs').costSplit>} split */
export function splitBarHtml({ total, parts }) {
  if (!parts.length) return '';
  const color = (/** @type {string} */ category) => `var(--chart-${/** @type {any} */ (SERIES)[category] || 1})`;
  const isMissing = (/** @type {string} */ state) => state === 'unpriced' || state === 'left out';
  const percent = (/** @type {number} */ share) => (share > 0 && share < 0.01 ? 'under 1%' : `${Math.round(share * 100)}%`);
  const words = (/** @type {any} */ part) => (isMissing(part.state) ? WORDS[/** @type {'unpriced'} */ (part.state)] : `${dollars(part.value)}, ${percent(part.share)}${part.state === 'partly' ? `, ${part.unpriced} of ${part.lines} lines have no price` : ''}`);
  return `<figure class="cost-split"><figcaption class="study-chart__title">What the total is made of</figcaption>
    <div class="cost-split__bar" role="img" aria-label="${escapeText(`Total ${dollars(total)}: ${parts.map(part => `${part.label} ${words(part)}`).join('; ')}`)}">${parts.map((part, index) => `<span class="cost-split__bar-fill${isMissing(part.state) ? ' cost-split__bar-fill--missing' : ''}" style="flex-grow:${isMissing(part.state) ? 0 : Math.max(part.share * 100, 0.5).toFixed(2)};--part:${color(part.category)}" title="${escapeText(`${part.label}: ${words(part)}`)}"><span class="cost-split__number">${isMissing(part.state) || part.share >= 0.04 ? index + 1 : ''}</span></span>`).join('')}</div>
    <ol class="cost-split__legend">${parts.map(part => `<li><span class="cost-split__swatch${isMissing(part.state) ? ' cost-split__bar-fill--missing' : ''}" style="--part:${color(part.category)}" aria-hidden="true"></span><strong>${escapeText(part.label)}</strong> <span>${escapeText(words(part))}</span></li>`).join('')}</ol></figure>`;
}
