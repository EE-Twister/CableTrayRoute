/** Plain-language notes on a set of routes, for the message area and screen readers. */
import { isRoutedResult } from './routeReviewModel.mjs';

const MAX_LISTED = 3;
const listed = names => `${names.slice(0, MAX_LISTED).join(', ')}${names.length > MAX_LISTED ? ` and ${names.length - MAX_LISTED} more` : ''}`;

/**
 * @param {object[]} rows result rows
 * @param {object[]} trays raceways after routing; mixedGroups lists the groups lying together in one slot
 * @returns {string[]}
 */
export function describeRouteNotices(rows = [], trays = []) {
    const notices = [];
    const failed = (rows || []).filter(row => !isRoutedResult(row) && row.message);
    failed.slice(0, MAX_LISTED).forEach(row => notices.push(`${row.cable}: ${row.message}`));
    if (failed.length > MAX_LISTED) notices.push(`${failed.length - MAX_LISTED} more cable(s) failed. Open Details in the route list for each reason.`);

    const mixed = (trays || []).filter(tray => Array.isArray(tray.mixedGroups) && tray.mixedGroups.length > 1);
    if (mixed.length) {
        const groups = [...new Set(mixed.flatMap(tray => tray.mixedGroups))].sort();
        notices.push(`${listed(mixed.map(tray => tray.tray_id))} ${mixed.length === 1 ? 'holds' : 'hold'} cables of more than one group (${groups.join(', ')}) side by side. `
            + 'To keep groups apart, give the trays an Allowed Group or label their slots, then route again.');
    }
    return notices;
}

/** One sentence on how a run went. */
export function routingOutcomeText(rows = []) {
    const routed = rows.filter(isRoutedResult).length;
    const failed = rows.length - routed;
    return `Routing complete: ${routed} of ${rows.length} cable${rows.length === 1 ? '' : 's'} routed${failed ? `, ${failed} failed` : ''}.`;
}

/** The router writes distances in feet; show them in the units in use. */
export function localizeDistances(text, formatDistance) {
    if (typeof formatDistance !== 'function') return text;
    return String(text ?? '').replace(/(\d+(?:\.\d+)?) ft\b(?!²)/g, (_, feet) => formatDistance(Number(feet), 1));
}

/** A route's breakdown for the detail table: points and lengths in the units in use. */
export function localizeBreakdown(breakdown, units) {
    if (!units?.distanceToDisplay) return breakdown.map(segment => ({ ...segment, length: `${segment.length} ft` }));
    const place = point => pointText(point, units.distanceToDisplay);
    return breakdown.map(segment => {
        const { start, end } = segment.sourceSegment || {};
        return {
            ...segment,
            length: units.formatDistance(Number(segment.length)),
            ...(start && end ? { from: place(start), to: place(end) } : {})
        };
    });
}

/** `(x, y, z)` in the units in use. */
export const pointText = (point, toDisplay = value => value) => `(${point.map(value => toDisplay(Number(value)).toFixed(1)).join(', ')})`;

/** A raceway's end as entered, in feet; one with a coordinate missing is named instead of shown as NaN. */
export const enteredPointText = point => (point.every(value => Number.isFinite(value)) ? `(${point.join(', ')})` : 'not entered');

/**
 * How much of a route lies in raceways, in words. A route with any run in the
 * field never reads "100%", however short that run is.
 */
export function containedText(total, field) {
    if (!(total > 0)) return '0% contained';
    const percent = Math.max(0, 100 - (field / total) * 100);
    if (field > 0 && percent > 99) return '>99% contained';
    if (percent > 0 && percent < 1) return '<1% contained';
    return `${percent.toFixed(0)}% contained`;
}

/** Whether a piece of a route lies in a raceway. Saved routes may name the kind of raceway where the router says "tray". */
export const inRaceway = segment => ['tray', 'conduit', 'ductbank', 'raceway'].includes(segment?.type);

/** Times the routes leave the raceways: a run in the field counts once, not once per leg. */
export function countFieldJumps(routes = []) {
    return routes.reduce((count, route) => count + (route.segments || [])
        .filter((segment, i, all) => !inRaceway(segment) && (i === 0 || inRaceway(all[i - 1]))).length, 0);
}
