importScripts('routeWorker.js');

let state = null;
let cancel = false;
const getParallelCount = (value) => Math.max(1, Number.parseInt(value, 10) || 1);

function processFrom(index) {
    const { system, cables, results, allRoutes } = state;
    for (let i = index; i < cables.length; i++) {
        if (cancel) {
            state.index = i;
            state.pauseStart = performance.now();
            self.postMessage({ type: 'cancelled', completed: i, total: cables.length });
            return;
        }
        if (results[i]) {
            self.postMessage({ type: 'progress', completed: i + 1, total: cables.length, cableName: cables[i].name });
            continue;
        }

        const cable = cables[i];
        const cableCount = getParallelCount(cable.parallel_count);
        const cableArea = Math.PI * (cable.diameter / 2) ** 2 * cableCount;
        const routeStart = performance.now();
        const result = system.calculateRoute(
            cable.start,
            cable.end,
            cableArea,
            cable.allowed_cable_group,
            cable.manual_path || '',
            cable.raceway_ids || [],
            cable.id || cable.name || null,
            cableCount
        );
        const routeMs = performance.now() - routeStart;

        if (result.success) {
            system.updateTrayFill(result.tray_segments, cableArea, cable.allowed_cable_group, cableCount);
            system.recordSharedFieldSegments(result.route_segments);
            allRoutes.push({
                label: cable.name,
                segments: result.route_segments,
                startPoint: cable.start,
                endPoint: cable.end,
                startTag: cable.start_tag,
                endTag: cable.end_tag,
                allowed_cable_group: cable.allowed_cable_group
            });
        }

        results[i] = result;
        state.index = i + 1;
        self.postMessage({ type: 'progress', completed: i + 1, total: cables.length, cableName: cable.name, routeMs, success: result.success });
    }

    const cableMapForArea = new Map(cables.map(cable => [cable.name, cable.diameter]));
    const sharedRoutes = system.findCommonFieldRoutes(allRoutes, 6, cableMapForArea);
    const wallTime = performance.now() - state.startTime - (state.pausedDuration || 0);
    const finalUtilization = system.getTrayUtilization();
    const finalTrays = Array.from(system.trays.values()).map(t => ({ ...t }));
    self.postMessage({
        type: 'done',
        results,
        allRoutes,
        sharedRoutes,
        utilization: finalUtilization,
        finalTrays,
        wallTime
    });
    state = null;
}

// Trays a route occupies: field legs carry their tray's id but run outside it.
function routeTrayIds(route) {
    const ids = new Set();
    (Array.isArray(route.route_segments) ? route.route_segments : []).forEach(seg => {
        if (seg && seg.type === 'tray' && seg.tray_id != null && seg.tray_id !== '') ids.add(seg.tray_id);
    });
    if (!ids.size && Array.isArray(route.tray_segments)) {
        route.tray_segments.forEach(id => { if (typeof id === 'string' && id) ids.add(id); });
    }
    return Array.from(ids);
}

const isOverfilled = tray => tray.slotFills.some(fill => fill > tray.maxFill * (1 + 1e-9));

// Take a cable back out of its trays. Without slot groups the cable went to the
// emptiest slot when it was added, so take it from the fullest one now.
function removeTrayFill(system, trayIds, cableArea, cableGroup, cableCount) {
    trayIds.forEach(trayId => {
        const tray = system.trays.get(trayId);
        if (!tray) return;
        let slot = system._findSlotForCable(tray, cableGroup);
        if (tray.slotGroups.size === 0) {
            slot = tray.slotFills.reduce((best, fill, i) => (fill > tray.slotFills[best] ? i : best), 0);
        }
        if (slot < 0) return;
        tray.slotFills[slot] = Math.max(0, tray.slotFills[slot] - cableArea);
        tray.cableCount = Math.max(0, tray.cableCount - cableCount);
        system._refreshMaxFill(tray);
    });
}

/**
 * Move routed cables off overfilled trays, starting from the fill the batch run
 * left (trays[].slotFills). Locked cables and cables with a manual path or
 * raceway assignment keep their routes.
 */
function rebalanceRoutes({ trays, options, routes }, onProgress = () => {}) {
    const system = new CableRoutingSystem(options);
    trays.forEach(t => system.addTraySegment(t));
    system.prepareBaseGraph();

    const unseeded = new Set();
    trays.forEach(t => {
        const tray = system.trays.get(t.tray_id);
        if (!tray) return;
        const fills = Array.isArray(t.slotFills) ? t.slotFills.map(Number) : null;
        if (fills && fills.length === tray.numSlots && fills.every(Number.isFinite)) {
            tray.slotFills = fills;
        } else {
            unseeded.add(t.tray_id);
        }
    });
    const routed = routes.filter(r => r && r.routed);
    routed.forEach(route => {
        route.trayIds = routeTrayIds(route);
        route.count = getParallelCount(route.parallel_count);
        route.area = Math.PI * (route.diameter / 2) ** 2 * route.count;
        // A tray saved without per-slot fill only holds its schedule fill; add the routed cables.
        const missing = route.trayIds.filter(id => unseeded.has(id));
        if (missing.length) system.updateTrayFill(missing, route.area, route.allowed_cable_group, route.count);
        // Count the cables behind the per-slot fill the batch run left.
        route.trayIds.forEach(id => {
            const tray = unseeded.has(id) ? null : system.trays.get(id);
            if (!tray) return;
            tray.cableCount += route.count;
            system._refreshMaxFill(tray);
        });
        system.recordSharedFieldSegments(route.route_segments || []);
    });

    const overfilled = Array.from(system.trays.values()).filter(isOverfilled).map(t => t.tray_id);
    const overfilledSet = new Set(overfilled);
    const isFixed = route => route.locked
        || String(route.manual_path || '').trim() !== ''
        || (Array.isArray(route.raceway_ids) && route.raceway_ids.length > 0);
    const onOverfilled = routed.filter(route => route.trayIds.some(id => overfilledSet.has(id)));
    const candidates = onOverfilled.filter(route => !isFixed(route));

    const rerouted = [];
    const failed = [];
    candidates.forEach((route, i) => {
        removeTrayFill(system, route.trayIds, route.area, route.allowed_cable_group, route.count);
        const result = system.calculateRoute(
            route.start,
            route.end,
            route.area,
            route.allowed_cable_group,
            '',
            [],
            route.id || route.name || null,
            route.count
        );
        if (result.success) {
            system.updateTrayFill(result.tray_segments, route.area, route.allowed_cable_group, route.count);
            system.recordSharedFieldSegments(result.route_segments);
            rerouted.push({ index: route.index, result });
        } else {
            system.updateTrayFill(route.trayIds, route.area, route.allowed_cable_group, route.count);
            failed.push({ index: route.index, error: result.error || result.message || null });
        }
        onProgress(i + 1, candidates.length);
    });

    return {
        overfilled,
        stillOverfilled: Array.from(system.trays.values()).filter(isOverfilled).map(t => t.tray_id),
        fixedCount: onOverfilled.length - candidates.length,
        rerouted,
        failed,
        utilization: system.getTrayUtilization(),
        finalTrays: Array.from(system.trays.values()).map(t => ({ ...t }))
    };
}

self.onmessage = function(e) {
    const { type } = e.data;
    if (type === 'start') {
        const { trays, options, cables } = e.data;
        const system = new CableRoutingSystem(options);
        trays.forEach(t => system.addTraySegment(t));
        system.prepareBaseGraph();
        state = {
            system,
            cables,
            results: [],
            allRoutes: [],
            index: 0,
            startTime: performance.now(),
            pausedDuration: 0
        };
        cancel = false;
        cables.forEach((c, idx) => {
            if (c.locked && Array.isArray(c.route_segments) && c.route_segments.length) {
                const count = getParallelCount(c.parallel_count);
                const area = Math.PI * (c.diameter / 2) ** 2 * count;
                const traySegs = CableRoutingSystem.trayIdsFromRouteSegments(c.route_segments);
                system.updateTrayFill(traySegs, area, c.allowed_cable_group, count);
                system.recordSharedFieldSegments(c.route_segments);
                const total = c.route_segments.reduce((s, seg) => s + (seg.length || 0), 0);
                const fieldLen = c.route_segments.filter(seg => seg.type === 'field').reduce((s, seg) => s + (seg.length || 0), 0);
                state.results[idx] = {
                    success: true,
                    total_length: total,
                    field_routed_length: fieldLen,
                    tray_segments: traySegs,
                    route_segments: c.route_segments,
                    manual: false,
                    manual_raceway: false,
                    exclusions: [],
                    mismatched_records: []
                };
                state.allRoutes.push({
                    label: c.name,
                    segments: c.route_segments,
                    startPoint: c.start,
                    endPoint: c.end,
                    startTag: c.start_tag,
                    endTag: c.end_tag,
                    allowed_cable_group: c.allowed_cable_group
                });
            }
        });
        processFrom(0);
    } else if (type === 'rebalance') {
        const outcome = rebalanceRoutes(e.data, (completed, total) => {
            self.postMessage({ type: 'rebalance-progress', completed, total });
        });
        self.postMessage({ type: 'rebalanced', ...outcome });
    } else if (type === 'cancel') {
        if (state && !cancel) {
            cancel = true;
        }
    } else if (type === 'resume') {
        if (state && cancel) {
            cancel = false;
            state.pausedDuration += performance.now() - (state.pauseStart || performance.now());
            processFrom(state.index);
        }
    }
};
