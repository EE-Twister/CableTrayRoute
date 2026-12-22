/**
 * Shortest-path search over the raceway graph. The graph is the same for every
 * cable of a run, so it is packed into arrays once; a search then only marks the
 * raceways closed to its cable and adds the cable's two ends, instead of copying
 * every node and edge.
 */

/** Binary min-heap of values with a priority; ties leave in a fixed order. */
export class MinHeap {
    constructor() {
        this.values = [];
        this.priorities = [];
    }

    push(value, priority) {
        const { values, priorities } = this;
        let i = values.length;
        values.push(value);
        priorities.push(priority);
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (priorities[parent] <= priority) break;
            values[i] = values[parent];
            priorities[i] = priorities[parent];
            i = parent;
        }
        values[i] = value;
        priorities[i] = priority;
    }

    pop() {
        const { values, priorities } = this;
        if (!values.length) return null;
        const top = values[0];
        const value = values.pop();
        const priority = priorities.pop();
        const size = values.length;
        if (size) {
            let i = 0;
            for (;;) {
                let child = 2 * i + 1;
                if (child >= size) break;
                if (child + 1 < size && priorities[child + 1] < priorities[child]) child += 1;
                if (priorities[child] >= priority) break;
                values[i] = values[child];
                priorities[i] = priorities[child];
                i = child;
            }
            values[i] = value;
            priorities[i] = priority;
        }
        return top;
    }

    isEmpty() {
        return this.values.length === 0;
    }
}

const FIELD = 0;
const TRAY = 1;

const EDGE_TYPES = ['field', 'tray', 'tray_connection'];

export class RouteGraph {
    /**
     * @param {{nodes: object, edges: object, taps: Map}} graph built by prepareBaseGraph
     * @param {object[]} trays raceways in the graph
     */
    constructor(graph, trays) {
        this.trays = trays;
        this.trayIndex = new Map(trays.map((tray, index) => [tray.tray_id, index]));
        const ids = Object.keys(graph.nodes);
        const indexOf = new Map(ids.map((id, index) => [id, index]));
        this.points = ids.map(id => graph.nodes[id].point);
        // The raceway each node lies on: a closed raceway takes its nodes along, but
        // the end of a closed one stays as a point on the raceway it meets.
        this.on = Int32Array.from(ids, id => this.trayIndex.get(graph.nodes[id].on) ?? -1);
        this.taps = trays.map(tray => (graph.taps.get(tray.tray_id) || []).map(id => indexOf.get(id)));
        const offsets = new Int32Array(ids.length + 1);
        const to = [], weight = [], type = [], along = [];
        ids.forEach((id, index) => {
            for (const [other, edge] of Object.entries(graph.edges[id] || {})) {
                to.push(indexOf.get(other));
                weight.push(edge.weight);
                type.push(EDGE_TYPES.indexOf(edge.type));
                along.push(this.trayIndex.get(edge.trayId) ?? -1);
            }
            offsets[index + 1] = to.length;
        });
        this.edges = { offsets, to: Int32Array.from(to), weight: Float64Array.from(weight), type: Uint8Array.from(type), along: Int32Array.from(along) };
    }

    /**
     * @param {number[]} start
     * @param {number[]} end
     * @param {object} options
     * @param {Uint8Array} options.closed raceways the cable may not use, by index
     * @param {Float64Array} options.alongCost cost multiplier along each raceway
     * @param {Float64Array} options.tapCost multiplier from a cable end's point on a raceway to a node of it
     * @param {(p: number[], q: number[]) => number} options.fieldCost cost of a field run from p to q
     * @param {number} [options.fieldRate] least that a foot in the field can cost
     * @param {(tray: object, p: number[], which: 'start'|'end') => number[]|null} options.access where a cable end at p taps a raceway, if it can
     * @param {(tray: object, p: number[], q: number[]) => number} options.distanceAlong length of raceway between two points on it
     * @param {boolean} [options.mustUseRaceway] leave out the direct field run
     * @returns {{point: number[], trayId: string|null, edge: {type: string, trayId: string|null}|null}[]|null}
     *   the nodes passed, each with the edge that led to it
     */
    search(start, end, { closed, alongCost, tapCost, fieldCost, fieldRate = 0, access, distanceAlong, mustUseRaceway = false }) {
        const { points, on, trays, taps, edges } = this;
        const count = points.length;
        const START = count;
        const END = count + 1;
        // Each raceway's tap for the start is node END + 1 + 2k, and for the end the one after it.
        const startTap = [];
        const endTap = [];
        trays.forEach((tray, k) => {
            if (closed[k]) return;
            startTap[k] = access(tray, start, 'start');
            endTap[k] = access(tray, end, 'end');
        });
        const pointOf = node => {
            if (node < count) return points[node];
            if (node === START) return start;
            if (node === END) return end;
            const k = (node - END - 1) >> 1;
            return ((node - END - 1) & 1 ? endTap : startTap)[k];
        };
        const total = END + 1 + 2 * trays.length;
        const cost = new Float64Array(total).fill(Infinity);
        const from = new Int32Array(total).fill(-1);
        const via = new Uint8Array(total);
        const viaTray = new Int32Array(total).fill(-1);
        const settled = new Uint8Array(total);
        const heap = new MinHeap();
        cost[START] = 0;
        heap.push(START, 0);

        let node = START;
        const reach = (next, weight, type, k) => {
            const value = cost[node] + weight;
            if (value < cost[next]) {
                cost[next] = value;
                from[next] = node;
                via[next] = type;
                viaTray[next] = k;
                heap.push(next, value);
            }
        };
        // Leave the raceways for the cable's end, unless even the cheapest field run could not win.
        const runToEnd = p => {
            const steps = Math.abs(p[0] - end[0]) + Math.abs(p[1] - end[1]) + Math.abs(p[2] - end[2]);
            if (cost[node] + steps * fieldRate * (1 - 1e-9) < cost[END]) reach(END, fieldCost(p, end), FIELD, -1);
        };
        while (!heap.isEmpty()) {
            node = heap.pop();
            if (node === END) break;
            if (settled[node]) continue;
            settled[node] = 1;
            if (node === START) {
                for (let i = 0; i < count; i++) {
                    if (on[i] < 0 || !closed[on[i]]) reach(i, fieldCost(start, points[i]), FIELD, -1);
                }
                if (!mustUseRaceway) reach(END, fieldCost(start, end), FIELD, -1);
                startTap.forEach((point, k) => {
                    if (point) reach(END + 1 + 2 * k, fieldCost(start, point), FIELD, -1);
                });
            } else if (node < count) {
                for (let e = edges.offsets[node]; e < edges.offsets[node + 1]; e++) {
                    const next = edges.to[e];
                    if (settled[next] || (on[next] >= 0 && closed[on[next]])) continue;
                    const k = edges.along[e];
                    reach(next, edges.type[e] === TRAY && k >= 0 ? edges.weight[e] * alongCost[k] : edges.weight[e], edges.type[e], k);
                }
                runToEnd(points[node]);
                const k = on[node];
                if (k >= 0 && endTap[k]) reach(END + 2 + 2 * k, distanceAlong(trays[k], points[node], endTap[k]) * tapCost[k], TRAY, k);
            } else {
                const k = (node - END - 1) >> 1;
                const point = pointOf(node);
                if ((node - END - 1) & 1) {
                    runToEnd(point);
                } else {
                    for (const next of taps[k]) reach(next, distanceAlong(trays[k], point, points[next]) * tapCost[k], TRAY, k);
                    if (endTap[k]) reach(END + 2 + 2 * k, distanceAlong(trays[k], point, endTap[k]) * tapCost[k], TRAY, k);
                }
            }
        }
        if (cost[END] === Infinity) return null;

        const path = [];
        const trayIdOf = k => (k >= 0 ? trays[k].tray_id : null);
        for (let at = END; at >= 0; at = from[at]) {
            const k = at < count ? on[at] : at > END ? (at - END - 1) >> 1 : -1;
            path.unshift({
                point: pointOf(at),
                trayId: trayIdOf(k),
                edge: from[at] >= 0 ? { type: EDGE_TYPES[via[at]], trayId: trayIdOf(viaTray[at]) } : null
            });
        }
        path.cost = cost[END];
        return path;
    }
}

