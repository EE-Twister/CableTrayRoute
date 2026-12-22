/**
 * Field runs that cables share: the index behind the shared-route discount, and
 * the report of runs that could share one raceway. Field routes are drawn along
 * x, then y, then z, so nearly every run is parallel to one axis.
 */
import { cableGroupKey } from '../../analysis/cableGroups.mjs';

// Runs closer than this (ft) to a recorded run follow it.
const SAME_LINE_TOLERANCE = 0.1;
// Cell size (ft) of the line index.
const LINE_CELL = 1;
// Two runs share a route only when they run side by side for more than this (ft).
const MIN_SHARED_LENGTH = 0.1;

// The axis a run follows, its two constant coordinates and its extent; null for
// a zero-length, diagonal or non-finite run.
function axisRun(start, end) {
    if (![...start, ...end].every(Number.isFinite)) return null;
    let axis = -1;
    for (let d = 0; d < 3; d++) {
        if (Math.abs(end[d] - start[d]) <= 1e-9) continue;
        if (axis >= 0) return null;
        axis = d;
    }
    if (axis < 0) return null;
    const [u, v] = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];
    return { axis, c1: start[u], c2: start[v], low: Math.min(start[axis], end[axis]), high: Math.max(start[axis], end[axis]) };
}

const pointOn = (run, along) => {
    if (run.axis === 0) return [along, run.c1, run.c2];
    return run.axis === 1 ? [run.c1, along, run.c2] : [run.c1, run.c2, along];
};

// Add [low, high] to a sorted list of separate intervals.
function mergeInterval(intervals, low, high) {
    let i = 0;
    while (i < intervals.length && intervals[i][1] < low) i++;
    let j = i;
    while (j < intervals.length && intervals[j][0] <= high) {
        low = Math.min(low, intervals[j][0]);
        high = Math.max(high, intervals[j][1]);
        j++;
    }
    intervals.splice(i, j - i, [low, high]);
}

/** Recorded field runs, by axis and 1 ft cells of their constant coordinates. */
export class SharedFieldRunIndex {
    constructor() {
        this.lines = [new Map(), new Map(), new Map()];
    }

    add(start, end) {
        const run = axisRun(start, end);
        if (!run) return;
        const cells = this.lines[run.axis];
        const key = SharedFieldRunIndex.cellKey(Math.floor(run.c1 / LINE_CELL), Math.floor(run.c2 / LINE_CELL));
        const cell = cells.get(key) || [];
        if (!cell.length) cells.set(key, cell);
        let line = cell.find(item => item.c1 === run.c1 && item.c2 === run.c2);
        if (!line) {
            line = { c1: run.c1, c2: run.c2, intervals: [] };
            cell.push(line);
        }
        mergeInterval(line.intervals, run.low, run.high);
    }

    // A small integer, for speed: cells 32,768 ft apart share a key, and every line is checked again.
    static cellKey(i, j) {
        return ((i & 0x7fff) << 15) | (j & 0x7fff);
    }

    // Recorded extents along the line (c1, c2) parallel to an axis, merged; null when there are none.
    along(axis, c1, c2) {
        const cells = this.lines[axis];
        if (!cells.size) return null;
        const i1 = Math.floor((c1 - 2 * SAME_LINE_TOLERANCE) / LINE_CELL), i2 = Math.floor((c1 + 2 * SAME_LINE_TOLERANCE) / LINE_CELL);
        const j1 = Math.floor((c2 - 2 * SAME_LINE_TOLERANCE) / LINE_CELL), j2 = Math.floor((c2 + 2 * SAME_LINE_TOLERANCE) / LINE_CELL);
        let found = null;
        let merged = false;
        for (let i = i1; i <= i2; i++) {
            for (let j = j1; j <= j2; j++) {
                const cell = cells.get(SharedFieldRunIndex.cellKey(i, j));
                if (!cell) continue;
                for (const line of cell) {
                    if (Math.abs(line.c1 - c1) > SAME_LINE_TOLERANCE || Math.abs(line.c2 - c2) > SAME_LINE_TOLERANCE) continue;
                    if (!found) {
                        found = line.intervals;
                    } else {
                        if (!merged) found = found.map(interval => interval.slice());
                        merged = true;
                        line.intervals.forEach(([low, high]) => mergeInterval(found, low, high));
                    }
                }
            }
        }
        return found;
    }

    /** Length (ft) of the run from a to b along one axis that recorded runs already cover. */
    sharedLength(axis, c1, c2, a, b) {
        if (a === b) return 0;
        const intervals = this.along(axis, c1, c2);
        return intervals ? coveredLength(intervals, Math.min(a, b), Math.max(a, b)) : 0;
    }

    /** Shared length of a field route from p to q, drawn along x, then y, then z. */
    routeSharedLength(p, q) {
        return this.sharedLength(0, p[1], p[2], p[0], q[0])
            + this.sharedLength(1, q[0], p[2], p[1], q[1])
            + this.sharedLength(2, q[0], q[1], p[2], q[2]);
    }
}

export function coveredLength(intervals, low, high) {
    let covered = 0;
    for (const [from, to] of intervals) {
        if (from >= high) break;
        const length = Math.min(to, high) - Math.max(from, low);
        if (length > 0) covered += length;
    }
    return covered;
}

/**
 * Field runs of different cables that lie side by side: parallel to one axis,
 * within `tolerance` ft of each other and overlapping along it. Cables of
 * different groups are kept apart, and cables with no group only match each other.
 */
export function findSharedFieldRuns(routes, tolerance = 1, cableAreas = null) {
    const runs = new Map();
    routes.forEach((route, index) => {
        const group = cableGroupKey(route.allowed_cable_group);
        (route.segments || []).forEach(segment => {
            if (segment.type !== 'field') return;
            const run = axisRun(segment.start, segment.end);
            if (!run) return;
            const key = [run.axis, run.c1, run.c2, run.low, run.high].map(value => value.toFixed(4)).join('|') + `|${group}`;
            const known = runs.get(key);
            if (known) known.routes.add(index);
            else runs.set(key, { ...run, order: runs.size, first: index, group, label: route.allowed_cable_group || '', routes: new Set([index]) });
        });
    });

    const shared = new Map();
    const note = (run, low, high, routeIndexes) => {
        const start = pointOn(run, low);
        const end = pointOn(run, high);
        const key = [start, end].map(point => point.map(value => value.toFixed(2)).join(',')).join('|') + `|${run.group}`;
        const entry = shared.get(key) || { start, end, group: run.label, routes: new Set() };
        shared.set(key, entry);
        routeIndexes.forEach(set => set.forEach(index => entry.routes.add(index)));
    };

    // Compare a run only with runs of its axis and group in the cells around it.
    const cellSize = Math.max(tolerance, 1e-3);
    const cells = new Map();
    const cellOf = run => [Math.floor(run.c1 / cellSize), Math.floor(run.c2 / cellSize)];
    for (const run of runs.values()) {
        if (run.routes.size > 1) note(run, run.low, run.high, [run.routes]);
        const key = `${run.axis}|${cellOf(run).join('|')}|${run.group}`;
        if (cells.has(key)) cells.get(key).push(run);
        else cells.set(key, [run]);
    }
    cells.forEach(list => list.sort((a, b) => a.low - b.low));
    for (const run of runs.values()) {
        const [i, j] = cellOf(run);
        for (let di = -1; di <= 1; di++) {
            for (let dj = -1; dj <= 1; dj++) {
                for (const other of cells.get(`${run.axis}|${i + di}|${j + dj}|${run.group}`) || []) {
                    if (other.low >= run.high) break;
                    // Each pair once, on the line of the run found first.
                    if (other.order <= run.order) continue;
                    if (Math.abs(other.c1 - run.c1) > tolerance || Math.abs(other.c2 - run.c2) > tolerance) continue;
                    if (run.routes.size === 1 && other.routes.size === 1 && run.first === other.first) continue;
                    const low = Math.max(run.low, other.low);
                    const high = Math.min(run.high, other.high);
                    if (high - low > MIN_SHARED_LENGTH) note(run, low, high, [run.routes, other.routes]);
                }
            }
        }
    }

    const nameOf = index => routes[index].label || routes[index].name;
    return Array.from(shared.values())
        .map(entry => ({ ...entry, routes: Array.from(entry.routes).sort((a, b) => a - b) }))
        .sort((a, b) => a.routes[0] - b.routes[0] || a.routes[1] - b.routes[1])
        .map((entry, index) => {
            const cables = [...new Set(entry.routes.map(nameOf))];
            return {
                name: `Route ${index + 1}`,
                start: entry.start,
                end: entry.end,
                allowed_cable_group: entry.group,
                cables,
                total_area: cableAreas ? cables.reduce((sum, name) => sum + (cableAreas.get(name) || 0), 0) : 0,
                cable_count: cables.length
            };
        });
}
