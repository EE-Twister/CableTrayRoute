// @ts-check
/** The cable order in pictures: the answer, a bar for each reel with its cuts, and the open points in groups. */
import { buildAnswer, countOf, tidyNumber, withUnit } from '../../analysis/answerModel.mjs';
import { escapeText } from '../components/resultViz.mjs';
import { stackedBarsHtml } from '../components/stackedBars.mjs';

/** Above this share of leftover a line is worth another look. @type {number} */
export const HIGH_WASTE_PCT = 30;
const FIRST_REELS = 12;
/** @param {number} value */
const feet = value => withUnit(Math.round(value * 10) / 10, 'ft');

/** @param {any} item */
export const lineName = item => [item.cable_type, item.conductors !== 'Unspecified' && item.conductors ? `${item.conductors}C` : '', item.conductor_size].filter(value => value && value !== 'Unspecified').join(' ') || 'Cable';

/**
 * Which cables have two lengths, and which of the two is ordered.
 * @param {{ tag: string, routedFt: number, scheduledFt: number }[]} gaps from lengthGaps() @param {string} basis
 */
export function lengthGapText(gaps, basis) {
  if (!gaps.length || basis === 'typed') return '';
  const named = gaps.slice(0, 3).map(gap => `${gap.tag} is ${feet(gap.scheduledFt)} in the Cable Schedule and ${feet(gap.routedFt)} on its route`).join('; ');
  return `${countOf(gaps.length, 'cables')} ${gaps.length === 1 ? 'has' : 'have'} two different lengths: ${named}${gaps.length > 3 ? `; and ${gaps.length - 3} more` : ''}. This order takes the ${basis === 'routes' ? 'route' : 'Cable Schedule'}. Find out which one is right before you order.`;
}

/** @param {any} report @param {{ basis: 'routes' | 'schedule' | 'typed', missed?: { label: string, reason: string }[], gaps?: { tag: string, routedFt: number, scheduledFt: number }[] }} from */
export function describeOrder(report, { basis, missed = [], gaps = [] }) {
  const gapText = lengthGapText(gaps, basis);
  const { summary, lineItems, coverage } = report;
  if (!lineItems.length) return null;
  const reels = lineItems.reduce((sum, item) => sum + item.num_reels, 0);
  const tooLong = lineItems.flatMap(item => item.reel_assignments.filter(reel => reel.split).flatMap(reel => reel.cuts.slice(0, 1))).map(cut => cut.cable_tag);
  const long = [...new Set(tooLong)];
  const [wasteful] = [...lineItems].sort((a, b) => b.waste_ft - a.waste_ft);
  const done = summary.total_cut_count;
  return buildAnswer({
    status: long.length ? 'fail' : gapText || missed.length || summary.avg_waste_pct > HIGH_WASTE_PCT || (basis !== 'typed' && !coverage.procurement_ready) ? 'warn' : 'pass',
    label: long.length ? 'Too long for a reel' : gapText ? 'Check the lengths' : basis === 'routes' ? 'From the routes' : 'Estimated lengths',
    headline: `Order ${countOf(reels, 'reels')}, ${feet(summary.total_ordered_ft)} in all, for ${countOf(summary.total_cut_count, 'cuts')} of ${feet(summary.total_required_ft)} together.`,
    measures: [{ label: 'Left over', value: summary.avg_waste_pct, unit: '%', digits: 0, max: HIGH_WASTE_PCT, limitName: 'worth a look', warnAt: 1, status: summary.avg_waste_pct > HIGH_WASTE_PCT ? 'warn' : 'pass' }],
    ...(long.length ? { worst: { item: long[0], text: 'longer than the largest reel that is ticked. It needs a longer reel from the maker, or a splice that the design allows.' } }
      : wasteful.waste_ft > 0 ? { worst: { item: lineName(wasteful), text: `${feet(wasteful.waste_ft)} left over, ${tidyNumber(wasteful.waste_pct, 0)}% of what is ordered` } } : {}),
    coverage: { done, total: done + missed.length, unit: 'cables', text: missed.length ? `${countOf(missed.length, 'cables')} ${missed.length === 1 ? 'has' : 'have'} no length and ${missed.length === 1 ? 'is' : 'are'} not in this order.` : 'Every cable with a length is in this order.', missed },
    meaning: `${feet(summary.total_waste_ft)} is left on the reels. ${basis === 'routes' ? 'The lengths come from the routes and include the trim allowance.' : basis === 'schedule' ? 'The lengths come from the Cable Schedule, not from routes, so treat the order as an estimate.' : 'The lengths are the ones typed here.'} Other reel sizes change what is left over.`,
    notes: gapText ? [gapText] : [],
    next: basis === 'schedule' ? [{ label: 'Route the cables', href: 'optimalRoute.html' }] : [],
  });
}

/** One bar for each reel. @param {any} report @param {boolean} [all] */
export function reelBarsHtml(report, all = false) {
  const reels = report.lineItems.flatMap(item => item.reel_assignments.map((reel, index) => {
    // A cable over several reels fills each one it is on; its other cuts stand on the last.
    const shares = reel.split && reel.used >= reel.size.feet && reel.cuts.length === 1 ? [{ cut: reel.cuts[0], length: reel.used }] : reel.cuts.map((cut, place) => ({ cut, length: reel.split && place === 0 ? reel.used - reel.cuts.slice(1).reduce((sum, other) => sum + other.length_ft, 0) : cut.length_ft }));
    const left = Math.max(0, reel.size.feet - reel.used);
    return {
      label: `${lineName(item)}, reel ${index + 1}`,
      parts: [...shares.map(({ cut, length }) => ({ name: cut.cable_tag, value: length, text: `${cut.cable_tag}: ${feet(length)}` })), ...(left > 0.05 ? [{ name: 'Left over', value: left, text: `${feet(left)} left`, tone: /** @type {'rest'} */ ('rest') }] : [])],
      valueText: `${feet(reel.used)} of ${feet(reel.size.feet)}`,
      status: /** @type {any} */ (reel.split ? 'fail' : left / reel.size.feet > HIGH_WASTE_PCT / 100 ? 'warn' : 'pass'),
      statusText: reel.split ? 'Longer than a reel' : `${tidyNumber((left / reel.size.feet) * 100, 0)}% left`,
      left,
    };
  })).sort((a, b) => b.left - a.left);
  const shown = all ? reels : reels.slice(0, FIRST_REELS);
  // Each bar is one reel, so each is full width: the share of the reel is the point, and its size stands beside it.
  return { html: shown.map(reel => stackedBarsHtml([reel], { label: reel.label, max: reel.parts.reduce((sum, part) => sum + part.value, 0), partText: true, legend: false })).join(''), total: reels.length, shown: shown.length };
}

/** @param {any} warning What a warning says about a cable, without its name. */
function remark(warning) {
  if (warning.code === 'missing-schedule-record') return 'not found in the Cable Schedule';
  if (warning.code === 'invalid-route-length') return 'without a length';
  if (warning.code === 'missing-catalog-identity') return 'without a manufacturer and model';
  if (warning.code === 'material-from-size-fallback') return 'with a conductor material that was read from the size text';
  if (String(warning.code).startsWith('missing-')) return `without ${String(warning.code).slice(8).replaceAll('-', ' ').replace('cable rating', 'cable voltage rating').replace('insulation rating', 'insulation temperature rating').replace(/^conductors$/, 'conductor count')}`;
  return '';
}

/** The same remark for many cables is one line with their names. @param {any[]} warnings */
export function groupWarnings(warnings) {
  /** @type {Map<string, { severity: string, text: string, cables: string[] }>} */
  const groups = new Map();
  warnings.forEach(warning => {
    const tag = String(warning.cable_tag ?? warning.cable ?? String(warning.message).split(':')[0]);
    const rest = String(warning.message).replace(new RegExp(`^${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`), '');
    const id = `${warning.severity} ${rest}`;
    /** @type {{ severity: string, text: string, cables: string[] }} */
    const group = groups.get(id) || { severity: warning.severity, text: remark(warning) || rest, cables: [] };
    if (!group.cables.includes(tag)) group.cables.push(tag);
    groups.set(id, group);
  });
  return [...groups.values()].sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error') || b.cables.length - a.cables.length);
}

/** @param {any[]} warnings @param {(tags: string[]) => string} linkOf */
export const warningGroupsHtml = (warnings, linkOf) => groupWarnings(warnings).map(group => `<li><strong>${group.severity === 'error' ? 'Needed' : 'To check'}:</strong> ${countOf(group.cables.length, 'cables')} ${/^(not|without|with) /.test(group.text) ? group.text : `(${escapeText(group.text.replace(/\.$/, ''))})`}.
  <a href="${escapeText(linkOf(group.cables))}">Open ${group.cables.length === 1 ? 'it' : 'them'} in the Cable Schedule</a> <span class="field-hint">${escapeText(group.cables.slice(0, 6).join(', '))}${group.cables.length > 6 ? ` and ${group.cables.length - 6} more` : ''}</span></li>`).join('');
