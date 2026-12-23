// @ts-check
// Planning capacity of a raceway in the router's tray data.
import { conduitFillLimit } from '../../analysis/conduitFill.mjs';
import { trayPlanningAllowance } from '../../analysis/trayAllowance.mjs';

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
 * The cable area (in²) a tray is planned to: its NEC 392.22 area, or the planning
 * limit's share of the cross-section where that is less. 40% of a 12 x 4 in ladder
 * tray is 19.2 in², and the NEC allows 14.0. Without `necTrayLimit` only the share counts.
 * @param {RoutingRaceway} tray
 * @param {number} fillLimit planning limit as a fraction
 * @param {boolean} [necTrayLimit]
 * @returns {number}
 */
export function trayPlanningArea(tray, fillLimit, necTrayLimit = true) {
    const share = (racewayInternalArea(tray) || 0) * fillLimit;
    const allowance = necTrayLimit && tray.raceway_type !== 'ductbank' ? trayPlanningAllowance(tray) : null;
    return allowance === null ? share : Math.min(share, allowance);
}

/**
 * Planning capacity (in²) of an empty raceway: trayPlanningArea() for a tray,
 * NEC Table 1's 40% for a conduit, lowered in proportion by a planning limit
 * below 40%.
 * @param {RoutingRaceway} raceway
 * @param {number} fillLimit planning limit as a fraction
 * @param {boolean} [necTrayLimit]
 * @returns {number}
 */
export function racewayPlanningCapacity(raceway, fillLimit, necTrayLimit = true) {
    if (!isConduitRaceway(raceway)) return trayPlanningArea(raceway, fillLimit, necTrayLimit);
    return (racewayInternalArea(raceway) || 0) * conduitFillFraction(0) * Math.min(1, fillLimit / 0.4);
}
