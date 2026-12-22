/**
 * Batch routing: routes a list of cables one after another, each filling the
 * raceways for the next. Runs in batchRouteWorker.js, or on the page when the
 * browser cannot start that worker (see routingRunner.mjs).
 */
import { CableRoutingSystem } from './cableRoutingSystem.mjs';
import { findSharedFieldRuns } from './sharedFieldRuns.mjs';

// Field runs this close together (ft) could share one raceway.
const SHARED_RUN_DISTANCE = 6;
// Work this long (ms) before letting messages in, so Pause is heard.
const SLICE_MS = 40;

const getParallelCount = value => Math.max(1, Number.parseInt(value, 10) || 1);
const cableArea = cable => Math.PI * (cable.diameter / 2) ** 2 * getParallelCount(cable.parallel_count);
const naturalOrder = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'en', { numeric: true });
const hasOwnPath = cable => String(cable.manual_path || '').trim() !== '' || (Array.isArray(cable.raceway_ids) && cable.raceway_ids.length > 0);

/**
 * The order cables are routed in, which decides who gets the last of a raceway.
 * It does not follow the table, so sorting the rows cannot change the routes:
 * cables with a path or raceways of their own first, then the largest, then by name.
 */
export function routingOrder(cables) {
    const keys = cables.map(cable => ({ own: hasOwnPath(cable) ? 0 : 1, area: cableArea(cable) || 0, name: cable.name, rest: JSON.stringify([cable.id ?? '', cable.start, cable.end, cable.allowed_cable_group ?? '']) }));
    return cables.map((_, index) => index).sort((a, b) => keys[a].own - keys[b].own
        || keys[b].area - keys[a].area
        || naturalOrder(keys[a].name, keys[b].name)
        || (keys[a].rest < keys[b].rest ? -1 : keys[a].rest > keys[b].rest ? 1 : 0));
}

function createSystem(trays, options) {
    const system = new CableRoutingSystem(options);
    // By name, for the same reason: equal routes are chosen by raceway order.
    [...trays].sort((a, b) => naturalOrder(a.tray_id, b.tray_id)).forEach(tray => system.addTraySegment(tray));
    system.prepareBaseGraph();
    return system;
}

// Raceways after routing, in the order they were given.
function finishedTrays(system, trays) {
    const mixed = new Map(system.mixedGroupRaceways().map(item => [item.tray_id, item.groups]));
    return trays.map(({ tray_id }) => {
        const { bend: _bend, slotKeys: _slotKeys, corridorKey: _corridorKey, ...tray } = system.trays.get(tray_id);
        return mixed.has(tray_id) ? { ...tray, mixedGroups: mixed.get(tray_id) } : tray;
    });
}

function finishedUtilization(system, trays) {
    const utilization = system.getTrayUtilization();
    return Object.fromEntries(trays.map(({ tray_id }) => [tray_id, utilization[tray_id]]));
}

function lockedResult(segments) {
    const length = list => list.reduce((sum, seg) => sum + (seg.length || 0), 0);
    return {
        success: true,
        total_length: length(segments),
        field_routed_length: length(segments.filter(seg => seg.type === 'field')),
        tray_segments: CableRoutingSystem.trayIdsFromRouteSegments(segments),
        route_segments: segments,
        manual: false,
        manual_raceway: false,
        exclusions: []
    };
}

/** One routing run. step() routes the next cable; finish() gives the outcome. */
export class BatchRun {
    constructor({ trays, options, cables }) {
        this.trays = trays;
        this.cables = cables;
        this.system = createSystem(trays, options);
        this.results = new Array(cables.length);
        this.order = routingOrder(cables);
        this.next = 0;
        // Locked cables keep their routes and take their room before any other cable.
        cables.forEach((cable, index) => {
            if (!cable.locked || !Array.isArray(cable.route_segments) || !cable.route_segments.length) return;
            this.place(cable, index, lockedResult(cable.route_segments));
        });
    }

    get completed() {
        return this.next;
    }

    get done() {
        return this.next >= this.cables.length;
    }

    place(cable, index, result) {
        this.results[index] = result;
        if (!result.success) return;
        this.system.updateTrayFill(result.tray_segments, cableArea(cable), cable.allowed_cable_group, getParallelCount(cable.parallel_count));
        this.system.recordSharedFieldSegments(result.route_segments);
    }

    step() {
        const index = this.order[this.next++];
        const cable = this.cables[index];
        if (this.results[index]) return { cable };
        const startedAt = performance.now();
        let result;
        try {
            const { mismatched_records: _records, ...routed } = this.system.calculateRoute(
                cable.start,
                cable.end,
                cableArea(cable),
                cable.allowed_cable_group,
                cable.manual_path || '',
                cable.raceway_ids || [],
                cable.id || cable.name || null,
                getParallelCount(cable.parallel_count)
            );
            result = routed;
        } catch (error) {
            // One unreadable cable must not end the run for the others.
            result = { success: false, message: `Could not route this cable: ${error?.message || error}`, exclusions: [] };
        }
        this.place(cable, index, result);
        return { cable, routeMs: performance.now() - startedAt, success: result.success };
    }

    finish() {
        const { cables, results, system, trays } = this;
        const routes = cables.flatMap((cable, index) => (results[index].success
            ? [{ label: cable.name, segments: results[index].route_segments, allowed_cable_group: cable.allowed_cable_group }]
            : []));
        return {
            results,
            sharedRoutes: findSharedFieldRuns(routes, SHARED_RUN_DISTANCE, new Map(cables.map(cable => [cable.name, cableArea(cable)]))),
            utilization: finishedUtilization(system, trays),
            finalTrays: finishedTrays(system, trays)
        };
    }
}

// Trays a route occupies: field legs carry their tray's id but run outside it.
function routeTrayIds(route) {
    const ids = CableRoutingSystem.trayIdsFromRouteSegments(route.route_segments);
    if (ids.length || !Array.isArray(route.tray_segments)) return ids;
    return [...new Set(route.tray_segments.filter(id => id != null && id !== '' && typeof id !== 'object'))];
}

const isOverfilled = tray => tray.slotFills.some(fill => fill > tray.maxFill * (1 + 1e-9));

/**
 * Move routed cables off overfilled trays, starting from the fill the batch run
 * left (trays[].slotFills). Locked cables and cables with a manual path or
 * raceway assignment keep their routes.
 */
export function rebalanceRoutes({ trays, options, routes }, onProgress = () => {}) {
    const system = createSystem(trays, options);
    const routed = routes.filter(route => route && route.routed);
    routed.forEach(route => {
        route.trayIds = routeTrayIds(route);
        route.count = getParallelCount(route.parallel_count);
        route.area = cableArea(route);
        system.updateTrayFill(route.trayIds, route.area, route.allowed_cable_group, route.count);
        system.recordSharedFieldSegments(route.route_segments || []);
    });
    // The run's own figures replace the sum just made, which knows only the cables
    // and the schedule fill; a tray saved without them keeps the sum.
    trays.forEach(({ tray_id, slotFills, slotOccupants }) => {
        const tray = system.trays.get(tray_id);
        const fills = Array.isArray(slotFills) ? slotFills.map(Number) : [];
        if (fills.length !== tray.numSlots || !fills.every(Number.isFinite)) return;
        tray.slotFills = fills;
        if (Array.isArray(slotOccupants) && slotOccupants.length === fills.length) tray.slotOccupants = slotOccupants.map(item => ({ ...item }));
    });

    const overfilledIds = () => trays.map(tray => tray.tray_id).filter(id => isOverfilled(system.trays.get(id)));
    const overfilled = overfilledIds();
    const overfilledSet = new Set(overfilled);
    const onOverfilled = routed.filter(route => route.trayIds.some(id => overfilledSet.has(id)));
    const candidates = onOverfilled.filter(route => !route.locked && !hasOwnPath(route));

    const rerouted = [];
    const failed = [];
    candidates.forEach((route, i) => {
        system.removeTrayFill(route.trayIds, route.area, route.allowed_cable_group, route.count);
        const { mismatched_records: _records, ...result } = system.calculateRoute(
            route.start, route.end, route.area, route.allowed_cable_group, '', [], route.id || route.name || null, route.count
        );
        const trayIds = result.success ? result.tray_segments : route.trayIds;
        system.updateTrayFill(trayIds, route.area, route.allowed_cable_group, route.count);
        if (result.success) {
            system.recordSharedFieldSegments(result.route_segments);
            rerouted.push({ index: route.index, result });
        } else {
            failed.push({ index: route.index, error: result.message || null });
        }
        onProgress(i + 1, candidates.length);
    });

    return {
        overfilled,
        stillOverfilled: overfilledIds(),
        fixedCount: onOverfilled.length - candidates.length,
        rerouted,
        failed,
        utilization: finishedUtilization(system, trays),
        finalTrays: finishedTrays(system, trays)
    };
}

/**
 * Message handler of the routing worker: { type: 'start' | 'cancel' | 'resume' |
 * 'rebalance' }. A run works in short slices between which it reads messages, so
 * Pause takes effect; any fault is posted as { type: 'error' }.
 */
export function createBatchRouteHandler(post, { sliceMs = SLICE_MS, defer = work => setTimeout(work, 0) } = {}) {
    let run = null;
    let paused = false;
    let startedAt = 0;
    let pausedAt = 0;

    const guarded = work => {
        try {
            work();
        } catch (error) {
            run = null;
            post({ type: 'error', message: error?.message || String(error) });
        }
    };
    const work = () => guarded(() => {
        if (!run || paused) return;
        const total = run.cables.length;
        const sliceStart = performance.now();
        while (!run.done) {
            const { cable, routeMs, success } = run.step();
            post({ type: 'progress', completed: run.completed, total, cableName: cable.name, routeMs, success });
            if (!run.done && performance.now() - sliceStart > sliceMs) {
                defer(work);
                return;
            }
        }
        const outcome = run.finish();
        run = null;
        post({ type: 'done', ...outcome, wallTime: performance.now() - startedAt });
    });

    return message => guarded(() => {
        if (message.type === 'start') {
            startedAt = performance.now();
            paused = false;
            run = new BatchRun(message);
            work();
        } else if (message.type === 'cancel' && run && !paused) {
            paused = true;
            pausedAt = performance.now();
            post({ type: 'cancelled', completed: run.completed, total: run.cables.length });
        } else if (message.type === 'resume' && run && paused) {
            paused = false;
            startedAt += performance.now() - pausedAt;
            work();
        } else if (message.type === 'rebalance') {
            const outcome = rebalanceRoutes(message, (completed, total) => post({ type: 'rebalance-progress', completed, total }));
            post({ type: 'rebalanced', ...outcome });
        }
    });
}
