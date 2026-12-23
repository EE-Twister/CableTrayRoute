/**
 * Between the router's results and the rows Optimal Route shows and saves. Rows
 * are matched to cables by id, then by tag, never by position: the cable table
 * can be sorted or edited while a run is going and after it.
 */
import { createRouteBreakdown } from './routeBreakdown.mjs';
import { getParallelCount } from './racewayCapacity.mjs';
import { recommendRaceway } from './racewaySizingModel.mjs';

const hasId = id => id != null && id !== '';

/** The cable a result row is for; null when it is gone or its tag fits several. */
export function cableForRow(row, cables) {
    if (!row) return null;
    if (hasId(row.cable_id)) {
        const byId = cables.filter(cable => String(cable.id) === String(row.cable_id));
        if (byId.length === 1) return byId[0];
        if (byId.length === 0 && cables.every(cable => hasId(cable.id))) return null;
    }
    const byName = cables.filter(cable => cable.name === row.cable);
    return byName.length === 1 ? byName[0] : null;
}

/** The index of a cable's row in the results, or -1. */
export function rowIndexForCable(cable, rows, cables) {
    return rows.findIndex(row => cableForRow(row, cables) === cable);
}

/** One result row, and the route and voltage drop it leaves on its cable. */
export function applyResultToCable(cable, result, { voltageDrop, pullCheck = null }) {
    const routed = Boolean(result.success);
    // voltageDrop gives null when the cable lacks the data (load, voltage,
    // supported size); that must not abort the batch. It gets the cable with its
    // new route, because the conduit on it decides the resistance.
    cable.route_segments = routed ? result.route_segments : [];
    const drop = routed ? voltageDrop(cable, result.total_length) : null;
    cable.voltage_drop_pct = Number.isFinite(drop) ? drop : null;
    const pull = routed && pullCheck ? pullCheck(cable, result.route_segments) : null;
    let mode = 'Automatic';
    if (cable.locked) mode = 'Locked';
    else if (result.manual) mode = result.manual_raceway ? 'Manual Raceway' : 'Manual Path';
    return {
        cable: cable.name,
        ...(hasId(cable.id) ? { cable_id: cable.id } : {}),
        status: routed ? 'Routed' : 'Failed',
        ...(!routed && result.message ? { message: result.message } : {}),
        mode,
        manual_raceway: Boolean(result.manual_raceway),
        total_length: routed ? result.total_length.toFixed(2) : 'N/A',
        field_length: routed ? result.field_routed_length.toFixed(2) : 'N/A',
        tray_segments_count: routed ? result.tray_segments.length : 0,
        segments_count: routed ? result.route_segments.length : 0,
        tray_segments: routed ? result.tray_segments : [],
        route_segments: routed ? result.route_segments : [],
        voltage_drop_pct: Number.isFinite(drop) ? drop.toFixed(2) : null,
        ...(pull ? { pull_check: pull } : {}),
        exclusions: result.exclusions || []
    };
}

/** Cables in each raceway: { tray_id: [cable, ...] }, each cable once per raceway and conduit. */
export function buildTrayCableMap(rows, cables, formatPoint, segmentType) {
    const map = {};
    rows.forEach(row => {
        const cable = cableForRow(row, cables);
        if (!cable) return;
        createRouteBreakdown(row, formatPoint, segmentType).forEach(({ tray_id, conduit_id }) => {
            if (!tray_id || tray_id === 'Field Route' || tray_id === 'N/A') return;
            const entry = conduit_id ? { ...cable, conduit_id } : cable;
            const list = (map[tray_id] ||= []);
            if (!list.some(item => item.name === entry.name && (!conduit_id || item.conduit_id === conduit_id))) list.push(entry);
        });
    });
    return map;
}

/** Size a raceway for each shared field route, counting every parallel cable. */
export function sizeSharedRoutes(routes, cables, sizing) {
    const byName = new Map(cables.map(cable => [cable.name, cable]));
    return routes.map(route => {
        const physical = route.cables.flatMap(name => {
            const cable = byName.get(name);
            return cable ? Array(getParallelCount(cable.parallel_count)).fill(cable) : [];
        });
        const { recommendation, tradeSize, traySize } = recommendRaceway(physical, { ...sizing, totalAreaOverride: route.total_area });
        return {
            ...route,
            cable_count: physical.length,
            recommendation,
            trade_size: recommendation === 'conduit' ? tradeSize || 'N/A' : null,
            tray_size: traySize
        };
    });
}
