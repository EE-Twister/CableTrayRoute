// @ts-check
// Planning capacity of a raceway in the router's tray data.
import { conduitFillLimit } from '../../analysis/conduitFill.mjs';

/**
 * Cables laid side by side for one schedule row.
 * @param {unknown} value
 * @returns {number}
 */
export function getParallelCount(value) {
    return Math.max(1, Number.parseInt(String(value), 10) || 1);
}

/** @typedef {{ raceway_type?: string, conduit_id?: string | number | null, width?: number | string, height?: number | string }} RoutingRaceway */

/**
 * @param {RoutingRaceway} raceway
 * @returns {boolean}
 */
export function isConduitRaceway(raceway) {
    return raceway.raceway_type === 'conduit' || (raceway.conduit_id != null && raceway.conduit_id !== '');
}

/**
 * Inside area in in². A conduit's width and height hold its inside diameter.
 * @param {RoutingRaceway} raceway
 * @returns {number}
 */
export function racewayInternalArea(raceway) {
    return Number(raceway.width) * Number(raceway.height) * (isConduitRaceway(raceway) ? Math.PI / 4 : 1);
}

/**
 * NEC Chapter 9 Table 1 fraction by cable count; an empty conduit shows the
 * limit for three or more.
 * @param {number} cableCount
 * @returns {number}
 */
export function conduitFillFraction(cableCount) {
    return conduitFillLimit(cableCount) ?? 0.4;
}

/**
 * Planning capacity (in²) of an empty raceway: the planning limit for a tray,
 * NEC Table 1's 40% for a conduit, lowered in proportion by a planning limit
 * below 40%.
 * @param {RoutingRaceway} raceway
 * @param {number} fillLimit planning limit as a fraction
 * @returns {number}
 */
export function racewayPlanningCapacity(raceway, fillLimit) {
    const limit = isConduitRaceway(raceway) ? conduitFillFraction(0) * Math.min(1, fillLimit / 0.4) : fillLimit;
    return (racewayInternalArea(raceway) || 0) * limit;
}
