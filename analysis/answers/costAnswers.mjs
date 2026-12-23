// @ts-check
/** What a cost estimate comes to, in words: the total, what is missing from it, and what it rests on. */
import { buildAnswer, countOf, nothingChecked } from '../answerModel.mjs';
import { costSplit, partName } from '../costEstimateRun.mjs';
import { fallbackPricedItems, summarizeCosts } from '../costEstimate.mjs';

export const dollars = (/** @type {number} */ value) => `$${Math.round(value || 0).toLocaleString('en-US')}`;
const listed = (/** @type {string[]} */ names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const lower = (/** @type {string} */ text) => text[0].toLowerCase() + text.slice(1);

/**
 * @param {any[]} lineItems
 * @param {{
 *   contingencyPct: number, leftOut?: string[], typed?: boolean, routesAreOld?: boolean, usesSchedule?: boolean, routeScoped?: boolean, builtInPrices?: boolean
 * }} context `contingencyPct` is a share, 0.15 for 15%
 */
export function describeCost(lineItems, { contingencyPct, leftOut = [], typed = false, routesAreOld = false, usesSchedule = false, routeScoped = false, builtInPrices = true }) {
  const counted = lineItems.filter(item => Number(item.quantity) > 0);
  if (!counted.length) return nothingChecked(typed ? 'Type an item, a size and a length, and its price shows here.' : 'There are no lengths to price.');
  const summary = summarizeCosts(lineItems);
  const { total, parts } = costSplit(lineItems, summary.grandTotal * contingencyPct, leftOut);
  const missing = parts.filter(part => part.state === 'unpriced' || part.state === 'left out');
  const partly = parts.filter(part => part.state === 'partly');
  const priced = counted.filter(item => Number(item.totalCost) > 0);
  const largest = parts.filter(part => part.category !== 'Contingency').sort((a, b) => b.value - a.value)[0];
  const general = fallbackPricedItems(lineItems).filter(item => item.unitPrice > 0);
  return buildAnswer({
    status: missing.length || partly.length ? 'warn' : 'info', label: missing.length || partly.length ? 'Incomplete' : 'Result',
    headline: `The estimate is ${dollars(total)}${contingencyPct > 0 ? `, with ${Math.round(contingencyPct * 100)}% contingency` : ''}.${missing.length ? ` Not included: ${listed(missing.map(part => lower(part.label)))}.` : ''}`,
    coverage: { done: priced.length, total: counted.length, unit: 'lines', text: priced.length === counted.length ? counted.length === 1 ? 'The line has a price.' : `All ${counted.length} lines have a price.` : `${priced.length} of ${countOf(counted.length, 'lines')} have a price. The rest count as $0, so the total is too low.`, missed: counted.filter(item => !(Number(item.totalCost) > 0)).map(item => ({ label: `${partName(item.category)} ${item.id}`, reason: item.description })) },
    meaning: `Material is ${dollars(summary.grandMaterial)} and labor ${dollars(summary.grandLabor)}.${largest && largest.value > 0 ? ` The largest part is ${lower(largest.label)}, ${Math.round(largest.share * 100)}% of the total.` : ''} This is a rough estimate to plan with, not a bid.${builtInPrices ? ' It uses the built-in 2024 prices. Import your own prices before you share it.' : ''}`,
    next: [
      ...(routesAreOld && !usesSchedule ? [{ label: 'Use the lengths of the schedules instead', action: 'schedule-lengths' }, { label: 'Run Optimal Route again', href: 'optimalRoute.html' }] : []),
      ...(parts.some(part => part.unpriced) ? [{ label: 'Add the missing prices', action: 'prices' }] : []),
      ...(!typed && !routeScoped && !routesAreOld ? [{ label: 'Route the cables in Optimal Route', href: 'optimalRoute.html' }] : []),
    ],
    notes: [
      ...(routesAreOld && !usesSchedule ? ['The routes are older than the schedules. The lengths come from the old routes.'] : []),
      ...(!typed && usesSchedule ? ['The lengths come from the schedules, not from routes.'] : []),
      ...(leftOut.length ? [`Tray supports and ductbank are counted from routes. ${usesSchedule ? 'This estimate uses none.' : 'Some cables have none yet, so they are left out.'}`] : []),
      ...(general.length ? [`${countOf(general.length, 'lines')} ${general.length === 1 ? 'uses' : 'use'} a general price, because none is listed for the size: ${listed(general.slice(0, 5).map(item => `${item.id} (${item.description})`))}${general.length > 5 ? ` and ${general.length - 5} more` : ''}.`] : []),
    ],
  });
}

/** The checks behind an estimate, in groups a person can act on. @type {Array<{ codes: RegExp, one: string, many: (count: number) => string }>} */
const SENTENCES = [
  { codes: /ROUTES-MISSING|SEGMENTS-MISSING|CABLE-SCHEDULE-MISSING|RACEWAY-SCHEDULE-MISSING|RACEWAY-LENGTH-MISSING|LENGTH-MISMATCH|QUANTITY-MISMATCH$/, one: 'One quantity can’t be traced to a route and a schedule row.', many: count => `${count} quantities can’t be traced to a route and a schedule row.` },
  { codes: /PRICE-BOOK-MISSING|PRICE-SOURCE-MISSING|PRICE-DATE-MISSING/, one: 'No price book with a source and a date is loaded.', many: () => 'No price book with a source and a date is loaded.' },
  { codes: /UNIT-PRICE-MISSING|LINE-ITEM-UNPRICED|SUPPORTS-UNPRICED|ASSEMBLY-UNPRICED/, one: 'One line has no price and counts as $0.', many: count => `${count} lines have no price and count as $0.` },
  { codes: /PRICE-UNGOVERNED/, one: 'One material price isn’t from your price book.', many: count => `${count} material prices aren’t from your price book.` },
  { codes: /LABOR-RATE-UNGOVERNED|PRODUCTIVITY-UNGOVERNED|LABOR-UNIT-HOURS-UNGOVERNED|PRODUCTIVITY-BASIS-MISSING|LABOR-EXTENSION-BASIS-MISSING/, one: 'One labor rate or time isn’t from your price book.', many: count => `${count} labor rates or times aren’t from your price book.` },
  { codes: /INDEX-MISSING/, one: 'A price index was applied without naming its series.', many: () => 'Price indexes were applied without naming their series.' },
  { codes: /SPACING-ASSUMED/, one: 'Tray supports are counted at an assumed spacing.', many: () => 'Tray supports are counted at an assumed spacing.' },
  { codes: /CATALOG-IDENTITY-MISSING/, one: 'One line names no manufacturer part.', many: count => `${count} lines name no manufacturer part.` },
  { codes: /DUCTBANK-BOM/, one: 'One ductbank has an incomplete list of materials.', many: count => `${count} ductbanks have an incomplete list of materials.` },
];

/**
 * The coded checks of an estimate as a few sentences with counts.
 * @param {any} assurance @returns {string[]}
 */
export function costCheckSentences(assurance) {
  const issues = [...(assurance?.blockingIssues || []), ...(assurance?.warnings || [])];
  const groups = SENTENCES.map(sentence => ({ sentence, count: issues.filter(issue => sentence === SENTENCES.find(item => item.codes.test(issue.code))).length }));
  const others = issues.filter(issue => !SENTENCES.some(item => item.codes.test(issue.code))).length;
  return [...groups.filter(group => group.count).map(({ sentence, count }) => (count === 1 ? sentence.one : sentence.many(count))), ...(others ? [`${countOf(others, 'other checks')} did not pass.`] : [])];
}
