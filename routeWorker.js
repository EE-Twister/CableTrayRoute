const formatDist = globalThis.units?.formatDistance || (v => `${v.toFixed(1)} ft`);

// Pull calculation helpers (fallback if not loaded separately)
const calcSidewallPressure = globalThis.calcSidewallPressure || function(bendRadius, tension) {
    if (!bendRadius) return 0;
    return tension / bendRadius;
};

const calcStiffnessTension = globalThis.calcStiffnessTension || function(sizeKcmil, outerDiameterIn, conductorMaterial, angleRad, radiusFt) {
    if (!sizeKcmil || !outerDiameterIn || !radiusFt) return 0;
    const E_PSI = { cu: 17500000, al: 10150000 };
    const ePsi   = E_PSI[conductorMaterial] ?? E_PSI.cu;
    const eLbFt2 = ePsi * 144;
    const aFt2   = (sizeKcmil * 0.000785398) / 144;
    const dFt    = outerDiameterIn / 12;
    const iFt4   = aFt2 * Math.pow(dFt / 4, 2) * 0.1;
    const EI     = eLbFt2 * iFt4;
    return EI * angleRad / (radiusFt * radiusFt);
};

const calcPullTension = globalThis.calcPullTension || function(routeSegments = [], cableProps = {}) {
    const JACKET_TEMP_ALPHA = { PVC: 0.005, XLPE: 0.003 };
    const STATIC_FRICTION_FACTOR = 1.35;
    const mu                = cableProps.coeffFriction ?? cableProps.mu ?? 0.35;
    const weight            = cableProps.weight ?? 0;
    const conductorMaterial = cableProps.conductorMaterial ?? 'cu';
    const jacketMaterial    = cableProps.jacketMaterial    ?? 'XLPE';
    const ambientTempC      = cableProps.ambientTempC      ?? 30;
    const sizeKcmil         = cableProps.sizeKcmil         ?? 0;
    const outerDiameterIn   = cableProps.outerDiameterIn   ?? 0;
    const isInitialPull     = cableProps.isInitialPull     ?? false;
    const alpha  = JACKET_TEMP_ALPHA[jacketMaterial] ?? 0.004;
    const muAdj  = Math.min(2.0 * mu, Math.max(0.5 * mu, mu * (1 + alpha * (ambientTempC - 30))));
    let tension = 0;
    let maxTension = 0;
    let maxSidewall = 0;
    let stiffnessLbs = 0;
    let staticApplied = false;
    let firstSegment = true;
    for (const seg of routeSegments) {
        if (!seg) continue;
        const muEff = (isInitialPull && firstSegment) ? muAdj * STATIC_FRICTION_FACTOR : muAdj;
        if (firstSegment) { if (isInitialPull) staticApplied = true; firstSegment = false; }
        if (seg.type === 'bend') {
            const angle  = seg.angle  || 0;
            const radius = seg.radius || 1;
            tension += weight * muEff * (seg.length || 0);
            tension *= Math.exp(muEff * angle);
            const dT = calcStiffnessTension(sizeKcmil, outerDiameterIn, conductorMaterial, angle, radius);
            tension += dT; stiffnessLbs += dT;
            const swp = calcSidewallPressure(radius, tension);
            if (swp > maxSidewall) maxSidewall = swp;
        } else {
            const L = seg.length || 0;
            const sinPhi = L > 0 ? Math.max(-1, Math.min(1, (Number(seg.rise) || 0) / L)) : 0;
            tension += weight * L * (muEff * Math.sqrt(1 - sinPhi * sinPhi) + sinPhi);
            if (tension < 0) tension = 0;
        }
        if (tension > maxTension) maxTension = tension;
    }
    return {
        totalTension: tension,
        maxTension,
        maxSidewallPressure: maxSidewall,
        allowableTension: cableProps.maxTension ?? cableProps.allowableTension ?? cableProps.max_tension ?? Infinity,
        allowableSidewallPressure: cableProps.maxSidewallPressure ?? cableProps.allowableSidewallPressure ?? cableProps.max_sidewall_pressure ?? Infinity,
        effectiveMu: muAdj,
        tempFrictionFactor: mu > 0 ? Math.round((muAdj / mu) * 10000) / 10000 : 1,
        stiffnessCorrectionLbs: Math.round(stiffnessLbs * 100) / 100,
        staticFrictionApplied: staticApplied,
    };
};
// Cell size (ft) of the shared field segment index; see _indexSharedSegment.
const SHARED_SEGMENT_CELL = 1;
// Raceways closer than this (ft, in 3D) are joined.
const JOINT_TOLERANCE = 0.1;
// Only open trays connect where they cross mid-span; a conduit is joined at an end.
const isOpenTray = tray => tray.raceway_type !== 'conduit' && tray.raceway_type !== 'ductbank' && (tray.conduit_id == null || tray.conduit_id === '');

// A conduit's width and height hold its inside diameter, so its area is a circle's.
const isConduitRaceway = tray => tray.raceway_type === 'conduit' || (tray.conduit_id != null && tray.conduit_id !== '');
const racewayInternalArea = tray => tray.width * tray.height * (isConduitRaceway(tray) ? Math.PI / 4 : 1);
// NEC Chapter 9 Table 1. This classic script cannot import racewayCapacity.mjs,
// so this is a copy; tests/conduitRoutingFill.test.mjs keeps the two alike.
const conduitFillFraction = cableCount => (cableCount === 1 ? 0.53 : cableCount === 2 ? 0.31 : 0.4);

class MinHeap {
    constructor() {
        this.heap = [];
    }

    push(node, priority) {
        this.heap.push({ node, priority });
        let i = this.heap.length - 1;
        while (i > 0) {
            const p = Math.floor((i - 1) / 2);
            if (this.heap[p].priority <= this.heap[i].priority) break;
            [this.heap[i], this.heap[p]] = [this.heap[p], this.heap[i]];
            i = p;
        }
    }

    pop() {
        if (this.heap.length === 0) return null;
        const min = this.heap[0];
        const last = this.heap.pop();
        if (this.heap.length > 0) {
            this.heap[0] = last;
            let i = 0;
            while (true) {
                let l = 2 * i + 1;
                let r = 2 * i + 2;
                let smallest = i;
                if (l < this.heap.length && this.heap[l].priority < this.heap[smallest].priority) smallest = l;
                if (r < this.heap.length && this.heap[r].priority < this.heap[smallest].priority) smallest = r;
                if (smallest === i) break;
                [this.heap[i], this.heap[smallest]] = [this.heap[smallest], this.heap[i]];
                i = smallest;
            }
        }
        return min.node;
    }

    isEmpty() {
        return this.heap.length === 0;
    }
}

class CableRoutingSystem {
    constructor(options) {
        this.fillLimit = options.fillLimit || 0.4;
        // Proximity threshold is specified in inches; convert to feet for calculations
        this.proximityThreshold = (options.proximityThreshold ?? 72.0) / 12.0;
        this.fieldPenalty = options.fieldPenalty || 3.0;
        this.sharedPenalty = options.sharedPenalty || 0.5;
        // Limit distance between generic field nodes to keep the graph from
        // growing quadratically when many trays are present
        this.maxFieldEdge = options.maxFieldEdge || 1000;
        // Limit the number of field connections per node to cap memory usage
        this.maxFieldNeighbors = options.maxFieldNeighbors || 8;
        // Optionally include ductbank outline segments lacking conduit IDs
        this.includeDuctbankOutlines = options.includeDuctbankOutlines || false;
        this.sharedFieldSegments = [];
        this.sharedSegmentIndex = new Map();
        this.sharedSegmentsByAxis = [[], [], []];
        this.sharedSegmentsUnindexed = [[], [], []];
        this.sharedFieldSegmentKeys = new Set();
        this.trays = new Map();
        this.mismatchedRecords = [];
    }

    addTraySegment(tray) {
        const numSlots = Math.max(1, parseInt(tray.num_slots) || 1);
        const isConduit = isConduitRaceway(tray);
        const slotArea = racewayInternalArea(tray) / numSlots;

        // Parse slot_groups: JSON string or plain object → Map<slotIndex, groupName>
        const slotGroups = new Map();
        const raw = tray.slot_groups;
        if (raw) {
            try {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                for (const [k, v] of Object.entries(parsed)) {
                    const idx = parseInt(k, 10);
                    if (!isNaN(idx) && idx >= 0 && idx < numSlots)
                        slotGroups.set(idx, String(v).trim());
                }
            } catch { /* invalid JSON — treat as no slot-group mapping */ }
        }

        // Seed slotFills from current_fill for backward compatibility.
        // Single-slot trays map current_fill → slotFills[0] directly.
        // Multi-slot trays without per-slot data distribute fill evenly.
        const existingFill = parseFloat(tray.current_fill) || 0;
        const slotFills = new Array(numSlots).fill(0);
        if (existingFill > 0) {
            const fillPerSlot = existingFill / numSlots;
            for (let i = 0; i < numSlots; i++) slotFills[i] = fillPerSlot;
        }

        // Preserve ductbank association for later lookups
        this.trays.set(tray.tray_id, {
            ...tray,
            ductbank_id: tray.ductbank_id, ductbankTag: tray.ductbankTag,
            numSlots, slotArea, isConduit,
            // Existing fill of unknown make-up counts as one cable, the count
            // that leaves the lowest limit for the next cable (31%).
            cableCount: existingFill > 0 ? 1 : 0,
            slotFills,
            slotGroups,
        });
        this._refreshMaxFill(this.trays.get(tray.tray_id));
    }

    // Fill limit (in²) of one slot once the raceway holds cableCount cables. A
    // conduit follows NEC Chapter 9 Table 1; the planning limit only applies to
    // it when set below 40%, and then lowers the three limits in proportion.
    _slotFillLimit(tray, cableCount) {
        if (!tray.isConduit) return tray.slotArea * this.fillLimit;
        return tray.slotArea * conduitFillFraction(cableCount) * Math.min(1, this.fillLimit / 0.4);
    }

    // maxFill is the limit for what the raceway holds now; a conduit's changes with its cable count.
    _refreshMaxFill(tray) {
        tray.maxFill = this._slotFillLimit(tray, tray.cableCount);
    }

    // Return the slot index a cable should occupy, or -1 if no slot is available.
    _findSlotForCable(tray, cableGroup) {
        if (tray.slotGroups.size === 0) {
            // No group mapping — use the slot with most remaining capacity.
            let bestSlot = 0;
            let bestRemaining = tray.maxFill - tray.slotFills[0];
            for (let i = 1; i < tray.numSlots; i++) {
                const rem = tray.maxFill - tray.slotFills[i];
                if (rem > bestRemaining) { bestRemaining = rem; bestSlot = i; }
            }
            return bestSlot;
        }
        // Group mapping — find the slot whose group matches the cable group.
        const group = (cableGroup || '').trim();
        for (const [idx, slotGroup] of tray.slotGroups) {
            if (!slotGroup || !group || slotGroup === group) return idx;
        }
        return -1; // no matching slot
    }

    // Return true when the cable fits in the correct slot for its group.
    _trayHasCapacityForCable(tray, cableArea, cableGroup, cableCount = 1) {
        const slot = this._findSlotForCable(tray, cableGroup);
        if (slot < 0) return false;
        return (tray.slotFills[slot] + cableArea) <= this._slotFillLimit(tray, tray.cableCount + cableCount);
    }

    _overCapacityMessage(tray, cableArea, cableGroup, cableCount = 1) {
        const slot = this._findSlotForCable(tray, cableGroup);
        const fill = (slot >= 0 ? tray.slotFills[slot] : 0) + cableArea;
        if (tray.isConduit && tray.slotArea > 0) {
            const count = tray.cableCount + cableCount;
            const maxPct = (this._slotFillLimit(tray, count) / tray.slotArea) * 100;
            return `Rejected ${tray.tray_id}: ${((fill / tray.slotArea) * 100).toFixed(1)}% of conduit area > Max ${maxPct.toFixed(0)}% for ${count} cable${count === 1 ? '' : 's'}`;
        }
        const fillPct = tray.maxFill ? (fill / tray.maxFill) * 100 : 0;
        return `Rejected ${tray.tray_id}: ${fillPct.toFixed(1)}% fill > Max ${(this.fillLimit * 100).toFixed(0)}%`;
    }

    // Parallel conduits in a ductbank share a routing corridor even when their
    // modeled centerlines are offset by row/column. Group those siblings by
    // ductbank, direction, and longitudinal extents so conduit selection can be
    // balanced independently from corridor pathfinding.
    _ductbankCorridorKey(tray) {
        const ductbankId = String(tray.ductbankTag || tray.ductbank_tag || tray.ductbank_id || '').trim();
        if (!ductbankId || tray.conduit_id == null || tray.conduit_id === '') return '';
        const start = [Number(tray.start_x), Number(tray.start_y), Number(tray.start_z)];
        const end = [Number(tray.end_x), Number(tray.end_y), Number(tray.end_z)];
        if (![...start, ...end].every(Number.isFinite)) return '';
        const delta = end.map((value, index) => value - start[index]);
        const length = Math.hypot(...delta);
        if (length <= 1e-6) return '';
        const direction = delta.map(value => value / length);
        const firstDirection = direction.find(value => Math.abs(value) > 1e-6) || 0;
        if (firstDirection < 0) direction.forEach((value, index) => { direction[index] = -value; });
        const startStation = start.reduce((sum, value, index) => sum + value * direction[index], 0);
        const endStation = end.reduce((sum, value, index) => sum + value * direction[index], 0);
        const stationMin = Math.min(startStation, endStation);
        const stationMax = Math.max(startStation, endStation);
        return [
            ductbankId.toUpperCase(),
            ...direction.map(value => value.toFixed(5)),
            stationMin.toFixed(2),
            stationMax.toFixed(2)
        ].join('|');
    }

    _selectDuctbankConduits(cableArea, cableGroup, cableCount = 1) {
        const corridors = new Map();
        this.trays.forEach(tray => {
            const key = this._ductbankCorridorKey(tray);
            if (!key) return;
            if (!corridors.has(key)) corridors.set(key, []);
            corridors.get(key).push(tray);
        });

        const selected = new Map();
        corridors.forEach((siblings, key) => {
            const eligible = siblings.filter(tray => {
                if (tray.allowed_cable_group && tray.allowed_cable_group !== cableGroup) return false;
                return this._trayHasCapacityForCable(tray, cableArea, cableGroup, cableCount);
            });
            if (!eligible.length) return;
            eligible.sort((left, right) => {
                const leftSlot = this._findSlotForCable(left, cableGroup);
                const rightSlot = this._findSlotForCable(right, cableGroup);
                const leftLimit = this._slotFillLimit(left, left.cableCount + cableCount);
                const rightLimit = this._slotFillLimit(right, right.cableCount + cableCount);
                const leftProjected = leftLimit ? (left.slotFills[leftSlot] + cableArea) / leftLimit : Infinity;
                const rightProjected = rightLimit ? (right.slotFills[rightSlot] + cableArea) / rightLimit : Infinity;
                if (Math.abs(leftProjected - rightProjected) > 1e-9) return leftProjected - rightProjected;
                const leftRow = Number.isFinite(Number(left.row)) ? Number(left.row) : Number.MAX_SAFE_INTEGER;
                const rightRow = Number.isFinite(Number(right.row)) ? Number(right.row) : Number.MAX_SAFE_INTEGER;
                if (leftRow !== rightRow) return leftRow - rightRow;
                const leftColumn = Number.isFinite(Number(left.column ?? left.col)) ? Number(left.column ?? left.col) : Number.MAX_SAFE_INTEGER;
                const rightColumn = Number.isFinite(Number(right.column ?? right.col)) ? Number(right.column ?? right.col) : Number.MAX_SAFE_INTEGER;
                if (leftColumn !== rightColumn) return leftColumn - rightColumn;
                return String(left.tray_id).localeCompare(String(right.tray_id), undefined, { numeric: true });
            });
            selected.set(key, eligible[0].tray_id);
        });
        return selected;
    }

    /**
     * Raceway ids a route occupies, for fill bookkeeping. Field legs carry the
     * id of the tray they join but run outside it, so only 'tray' segments
     * count, and each raceway counts once per cable.
     */
    static trayIdsFromRouteSegments(segments) {
        if (!Array.isArray(segments)) return [];
        const ids = new Set();
        segments.forEach(seg => {
            if (seg && seg.type === 'tray' && seg.tray_id != null && seg.tray_id !== '') ids.add(seg.tray_id);
        });
        return Array.from(ids);
    }

    updateTrayFill(trayIds, cableArea, cableGroup = '', cableCount = 1) {
         if (!Array.isArray(trayIds)) return;
         // A cable occupies a raceway once, even if a manual path lists it twice.
         new Set(trayIds).forEach(trayId => {
            if (!this.trays.has(trayId)) return;
            const tray = this.trays.get(trayId);
            const slot = this._findSlotForCable(tray, cableGroup);
            if (slot >= 0) {
                tray.slotFills[slot] += cableArea;
                tray.cableCount += cableCount;
                this._refreshMaxFill(tray);
            }
         });
    }

    getTrayUtilization() {
        const utilization = {};
        for (const [id, tray] of this.trays.entries()) {
            const totalFill   = tray.slotFills.reduce((a, b) => a + b, 0);
            const worstFill   = Math.max(...tray.slotFills);
            const totalMax    = tray.maxFill * tray.numSlots;
            const slots = tray.slotFills.map((fill, i) => ({
                slot_index: i,
                group: tray.slotGroups.get(i) ?? null,
                current_fill: fill,
                max_fill: tray.maxFill,
                utilization_percentage: tray.maxFill ? (fill / tray.maxFill) * 100 : 0,
            }));
            utilization[id] = {
                current_fill: totalFill,
                max_fill: totalMax,
                utilization_percentage: totalMax ? (totalFill / totalMax) * 100 : 0,
                available_capacity: totalMax - totalFill,
                worst_slot_utilization: tray.maxFill ? (worstFill / tray.maxFill) * 100 : 0,
                slots,
            };
        }
        return utilization;
    }

    _formatMismatchedRecords() {
        return this.mismatchedRecords.map(r => {
            const base = { tray_id: r.tray_id, reason: r.reason, cable_id: r.cable_id };
            if (r.conduit_id) base.conduit_id = r.conduit_id;
            if (r.ductbank_tag) base.ductbank_tag = r.ductbank_tag;
            if (r.filter) base.filter = r.filter;
            return base;
        });
    }

    // Geometric helper: 3D distance
    distance(p1, p2) {
        return Math.sqrt(Math.pow(p1[0] - p2[0], 2) + Math.pow(p1[1] - p2[1], 2) + Math.pow(p1[2] - p2[2], 2));
    }

    // Manhattan distance used for field routing
    manhattanDistance(p1, p2) {
        return Math.abs(p1[0] - p2[0]) + Math.abs(p1[1] - p2[1]) + Math.abs(p1[2] - p2[2]);
    }
    
    // Geometric helper: Project point p onto line segment [a, b]
    projectPointOnSegment(p, a, b) {
        const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
        const magAbSq = ab[0]*ab[0] + ab[1]*ab[1] + ab[2]*ab[2];
        if (magAbSq === 0) return a;
        
        const dot = ap[0]*ab[0] + ap[1]*ab[1] + ap[2]*ab[2];
        const t = Math.max(0, Math.min(1, dot / magAbSq));
        
        return [a[0] + t * ab[0], a[1] + t * ab[1], a[2] + t * ab[2]];
    }

    _consolidateSegments(segments) {
        if (segments.length === 0) return [];

        const consolidated = [];
        let current = { ...segments[0] };

        for (let i = 1; i < segments.length; i++) {
            const next = segments[i];
            // Consolidate consecutive tray segments belonging to the same tray
            if (next.type === current.type && next.type === 'tray' && next.tray_id === current.tray_id) {
                current.end = next.end; // Extend the end point
                current.length += next.length; // Add to the length
            } else {
                consolidated.push(current);
                current = { ...next };
            }
        }
        consolidated.push(current); // Add the last segment
        return consolidated;
    }

    _segmentOrientation(seg) {
        if (seg.start[0] !== seg.end[0]) return { axis: 0, const1: 1, const2: 2 };
        if (seg.start[1] !== seg.end[1]) return { axis: 1, const1: 0, const2: 2 };
        return { axis: 2, const1: 0, const2: 1 };
    }

    _segmentsOverlap(segA, segB, tol) {
        const oA = this._segmentOrientation(segA);
        const oB = this._segmentOrientation(segB);
        if (oA.axis !== oB.axis) return null;
        if (Math.abs(segA.start[oA.const1] - segB.start[oB.const1]) > tol) return null;
        if (Math.abs(segA.start[oA.const2] - segB.start[oB.const2]) > tol) return null;

        const a1 = Math.min(segA.start[oA.axis], segA.end[oA.axis]);
        const a2 = Math.max(segA.start[oA.axis], segA.end[oA.axis]);
        const b1 = Math.min(segB.start[oB.axis], segB.end[oB.axis]);
        const b2 = Math.max(segB.start[oB.axis], segB.end[oB.axis]);

        const start = Math.max(a1, b1);
        const end = Math.min(a2, b2);
        if (end + tol < start) return null;

        const pointStart = segA.start.slice();
        const pointEnd = segA.start.slice();
        pointStart[oA.axis] = start;
        pointEnd[oA.axis] = end;
        return { start: pointStart, end: pointEnd };
    }

    findCommonFieldRoutes(routes, tolerance = 1, cableMap = null) {
        const map = {};
        const keyFor = (s, e, group) => {
            const rounded = arr => arr.map(v => v.toFixed(2)).join(',');
            return `${rounded(s)}|${rounded(e)}|${group || ''}`;
        };
        for (let i = 0; i < routes.length; i++) {
            const a = routes[i];
            for (let j = i + 1; j < routes.length; j++) {
                const b = routes[j];
                if (a.allowed_cable_group && b.allowed_cable_group && a.allowed_cable_group !== b.allowed_cable_group) continue;
                for (const segA of a.segments) {
                    if (segA.type !== 'field') continue;
                    for (const segB of b.segments) {
                        if (segB.type !== 'field') continue;
                        const ov = this._segmentsOverlap(segA, segB, tolerance);
                        if (ov) {
                            const key = keyFor(ov.start, ov.end, a.allowed_cable_group);
                            if (!map[key]) {
                                map[key] = { start: ov.start, end: ov.end, group: a.allowed_cable_group, cables: new Set() };
                            }
                            map[key].cables.add(a.label || a.name);
                            map[key].cables.add(b.label || b.name);
                        }
                    }
                }
            }
        }
        let count = 1;
        return Object.values(map).map(r => {
            const cables = Array.from(r.cables);
            let totalArea = 0;
            if (cableMap) {
                cables.forEach(n => {
                    const d = cableMap.get(n);
                    if (d) totalArea += Math.PI * (d / 2) ** 2;
                });
            }
            return {
                name: `Route ${count++}`,
                start: r.start,
                end: r.end,
                allowed_cable_group: r.group,
                cables,
                total_area: totalArea,
                cable_count: cables.length
            };
        });
    }

    // Shared field segments are indexed by orientation axis and by 1 ft cells
    // of their two constant coordinates, so _isSharedSegment checks only the
    // segments that could lie within tolerance instead of every one recorded.
    _indexSharedSegment(seg) {
        const o = this._segmentOrientation(seg);
        this.sharedSegmentsByAxis[o.axis].push(seg);
        const c1 = seg.start[o.const1];
        const c2 = seg.start[o.const2];
        if (typeof c1 !== 'number' || typeof c2 !== 'number' || !Number.isFinite(c1) || !Number.isFinite(c2)) {
            // NaN/Infinity compare as "within tolerance" in _segmentsOverlap; always check these.
            this.sharedSegmentsUnindexed[o.axis].push(seg);
            return;
        }
        const key = `${o.axis}|${Math.floor(c1 / SHARED_SEGMENT_CELL)}|${Math.floor(c2 / SHARED_SEGMENT_CELL)}`;
        const bucket = this.sharedSegmentIndex.get(key);
        if (bucket) bucket.push(seg);
        else this.sharedSegmentIndex.set(key, [seg]);
    }

    _isSharedSegment(seg, tol = 0.1) {
        const o = this._segmentOrientation(seg);
        const overlaps = list => list.some(existing => this._segmentsOverlap(seg, existing, tol));
        if (overlaps(this.sharedSegmentsUnindexed[o.axis])) return true;
        const q1 = seg.start[o.const1];
        const q2 = seg.start[o.const2];
        if (typeof q1 !== 'number' || typeof q2 !== 'number' || !Number.isFinite(q1) || !Number.isFinite(q2)
            || typeof tol !== 'number' || !Number.isFinite(tol) || tol < 0) {
            return overlaps(this.sharedSegmentsByAxis[o.axis]);
        }
        // Search a margin wider than tol so float rounding can never skip a match.
        const cellRange = q => {
            const margin = 2 * tol + 1e-9 * Math.max(1, Math.abs(q));
            return [Math.floor((q - margin) / SHARED_SEGMENT_CELL), Math.floor((q + margin) / SHARED_SEGMENT_CELL)];
        };
        const [i1, i2] = cellRange(q1);
        const [j1, j2] = cellRange(q2);
        if ((i2 - i1 + 1) * (j2 - j1 + 1) > 64) return overlaps(this.sharedSegmentsByAxis[o.axis]);
        for (let i = i1; i <= i2; i++) {
            for (let j = j1; j <= j2; j++) {
                const bucket = this.sharedSegmentIndex.get(`${o.axis}|${i}|${j}`);
                if (bucket && overlaps(bucket)) return true;
            }
        }
        return false;
    }

    _removeTrayBacktracking(segments) {
        const result = [];
        let i = 0;
        while (i < segments.length) {
            const curr = { ...segments[i], start: segments[i].start.slice(), end: segments[i].end.slice() };
            if (curr.type === 'tray' && i + 1 < segments.length) {
                const next = { ...segments[i + 1], start: segments[i + 1].start.slice(), end: segments[i + 1].end.slice() };
                if (next.type === 'field') {
                    const oTray = this._segmentOrientation(curr);
                    // The trim moves one coordinate, so it only suits a tray along that
                    // axis, and a cable cannot leave a conduit before its end.
                    const alongAxis = isOpenTray(this.trays.get(curr.tray_id) || {}) && curr.start[oTray.const1] === curr.end[oTray.const1] && curr.start[oTray.const2] === curr.end[oTray.const2];
                    const oField = this._segmentOrientation(next);
                    if (alongAxis && oTray.axis === oField.axis) {
                        const trayDir = Math.sign(curr.end[oTray.axis] - curr.start[oTray.axis]);
                        const fieldDir = Math.sign(next.end[oField.axis] - next.start[oField.axis]);
                        if (trayDir !== 0 && fieldDir !== 0 && trayDir !== fieldDir) {
                            const overshoot = Math.min(Math.abs(next.end[oField.axis] - next.start[oField.axis]), curr.length);
                            curr.end[oTray.axis] -= trayDir * overshoot;
                            curr.length -= overshoot;
                            next.start[oField.axis] -= trayDir * overshoot;
                            next.length -= overshoot;
                            if (curr.length > 0.0001) result.push(curr);
                            if (next.length > 0.0001) {
                                result.push(next);
                            }
                            i += 2;
                            continue;
                        }
                    }
                }
            }
            result.push(curr);
            i++;
        }
        return result;
    }

    // One segment per run along a raceway, without the zero-length steps between
    // joined trays. Lengths and occupied trays are read from the result, so they
    // always agree with the segments.
    _cleanRouteSegments(segments) {
        const runs = this._consolidateSegments(segments.filter(seg => seg.type === 'field' || seg.length > 1e-9));
        return this._consolidateSegments(this._removeTrayBacktracking(runs));
    }

    // For each tray, the trays whose bounding boxes come within the joint
    // tolerance, as indexes in tray order. Sweeps along the axis where the trays
    // overlap least instead of comparing every pair. Trays without finite
    // coordinates touch nothing.
    _nearbyTrays(trays) {
        const near = trays.map(() => []);
        const boxes = [];
        trays.forEach((tray, index) => {
            const a = [tray.start_x, tray.start_y, tray.start_z].map(Number);
            const b = [tray.end_x, tray.end_y, tray.end_z].map(Number);
            if (![...a, ...b].every(Number.isFinite)) return;
            boxes.push({ index, low: a.map((v, d) => Math.min(v, b[d])), high: a.map((v, d) => Math.max(v, b[d]) + JOINT_TOLERANCE) });
        });
        const overlap = [0, 1, 2].map(d => {
            const spread = boxes.reduce((m, box) => Math.max(m, box.high[d]), -Infinity) - boxes.reduce((m, box) => Math.min(m, box.low[d]), Infinity);
            return boxes.reduce((sum, box) => sum + box.high[d] - box.low[d], 0) / spread;
        });
        const axis = overlap.indexOf(Math.min(...overlap));
        const [d1, d2] = [0, 1, 2].filter(d => d !== axis);
        boxes.sort((l, r) => l.low[axis] - r.low[axis]);
        let open = [];
        boxes.forEach(box => {
            open = open.filter(other => other.high[axis] >= box.low[axis]);
            open.forEach(other => {
                if (other.high[d1] < box.low[d1] || box.high[d1] < other.low[d1]) return;
                if (other.high[d2] < box.low[d2] || box.high[d2] < other.low[d2]) return;
                near[box.index].push(other.index);
                near[other.index].push(box.index);
            });
            open.push(box);
        });
        near.forEach(list => list.sort((l, r) => l - r));
        return near;
    }

    // The points where two trays pass within the joint tolerance in 3D, both
    // between their ends; null when they are parallel or apart (an end that
    // touches the other tray is a projection, not a crossing).
    _trayCrossing(a1, b1, a2, b2) {
        const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
        const u = b1.map((v, d) => v - a1[d]);
        const v = b2.map((w, d) => w - a2[d]);
        const r = a1.map((w, d) => w - a2[d]);
        const uu = dot(u, u), vv = dot(v, v), uv = dot(u, v), ur = dot(u, r), vr = dot(v, r);
        const denominator = uu * vv - uv * uv;
        if (!(denominator > 1e-9 * uu * vv)) return null;
        const s = (uv * vr - ur * vv) / denominator;
        const t = (uu * vr - uv * ur) / denominator;
        if (!(s > 0 && s < 1 && t > 0 && t < 1)) return null;
        const p = a1.map((w, d) => w + s * u[d]);
        const q = a2.map((w, d) => w + t * v[d]);
        return this.distance(p, q) < JOINT_TOLERANCE ? [p, q] : null;
    }

    // Where a cable passes from one tray to the next: the point on each, at the
    // joint nearest to `from`; null when the two do not meet.
    _trayJoint(trayA, trayB, from) {
        const [a, b] = [trayA, trayB].map(tray => [[tray.start_x, tray.start_y, tray.start_z], [tray.end_x, tray.end_y, tray.end_z]]);
        const pairs = [
            ...a.map(end => [end, this.projectPointOnSegment(end, ...b)]),
            ...b.map(end => [this.projectPointOnSegment(end, ...a), end])
        ].filter(([p, q]) => this.distance(p, q) <= JOINT_TOLERANCE);
        const crossing = isOpenTray(trayA) && isOpenTray(trayB) ? this._trayCrossing(...a, ...b) : null;
        if (crossing) pairs.push(crossing);
        const reach = pair => this.distance(pair[0], from) || 0;
        return pairs.reduce((best, pair) => (!best || reach(pair) < reach(best) ? pair : best), null);
    }

    // Where a cable end joins the first or last raceway of a path that goes on to
    // `other`: the nearest point of an open tray, but an end of a conduit. A cable
    // end without coordinates takes the raceway's far end.
    _accessPoint(tray, ends, point, other) {
        const located = point.every(Number.isFinite);
        if (located && isOpenTray(tray)) return this.projectPointOnSegment(point, ...ends);
        const away = other ? ends.filter(end => this.distance(end, other) > JOINT_TOLERANCE) : ends;
        const choices = away.length ? away : ends;
        const rank = located ? end => this.distance(end, point) : end => (other ? -this.distance(end, other) : 0);
        return choices.reduce((best, end) => (rank(end) < rank(best) ? end : best));
    }

    prepareBaseGraph() {
        // taps: every node on each tray, in order along it.
        const graph = { nodes: {}, edges: {}, taps: new Map() };
        // on is the tray a node lies on; it differs from owner for the end of one tray projected onto another.
        const addNode = (id, point, type = 'generic', owner = null, on = owner) => {
            // owner is the tray a node belongs to; replaces parsing the node id, which
            // broke for tray ids containing '_' (TR_1 and TR_2 looked like one tray).
            graph.nodes[id] = { point, type, owner, on };
            graph.edges[id] = {};
        };
        const addEdge = (id1, id2, weight, type, trayId = null) => {
            if (!graph.edges[id1]) graph.edges[id1] = {};
            if (!graph.edges[id2]) graph.edges[id2] = {};
            graph.edges[id1][id2] = { weight, type, trayId };
            graph.edges[id2][id1] = { weight, type, trayId };
        };

        const allTrays = Array.from(this.trays.values());
        const missingDuctbank = allTrays.filter(t => (t.raceway_type === 'ductbank' || t.ductbank_id) &&
            (t.conduit_id == null || t.conduit_id === ''));
        if (missingDuctbank.length) {
            console.warn(`${missingDuctbank.length} ductbank segment(s) without conduit_id; ` +
                (this.includeDuctbankOutlines ? 'treated as generic raceways.' : 'ignored.'));
        }
        let trays;
        if (this.includeDuctbankOutlines) {
            let placeholder = 0;
            trays = allTrays.map(t => {
                if (t.raceway_type === 'ductbank' && (t.conduit_id == null || t.conduit_id === '')) {
                    const tray_id = t.tray_id || `ductbank_outline_${placeholder++}`;
                    return { ...t, tray_id };
                }
                return t;
            });
        } else {
            trays = allTrays.filter(t => t.raceway_type !== 'ductbank' ||
                (t.conduit_id != null && t.conduit_id !== ''));
        }

        trays.forEach(tray => {
            const startId = `${tray.tray_id}_start`;
            const endId = `${tray.tray_id}_end`;
            addNode(startId, [tray.start_x, tray.start_y, tray.start_z], 'tray_endpoint', tray.tray_id);
            addNode(endId, [tray.end_x, tray.end_y, tray.end_z], 'tray_endpoint', tray.tray_id);
            const trayLength = this.distance(graph.nodes[startId].point, graph.nodes[endId].point);
            addEdge(startId, endId, trayLength, 'tray', tray.tray_id);
            graph.taps.set(tray.tray_id, [startId, endId]);
        });

        const nearby = this._nearbyTrays(trays);
        trays.forEach((trayA, indexA) => {
            const startA = `${trayA.tray_id}_start`;
            const endA = `${trayA.tray_id}_end`;
            const endpoints = [
                { id: startA, point: graph.nodes[startA].point },
                { id: endA, point: graph.nodes[endA].point }
            ];
            nearby[indexA].forEach(indexB => {
                const trayB = trays[indexB];
                const startB = `${trayB.tray_id}_start`;
                const endB = `${trayB.tray_id}_end`;
                const a = graph.nodes[startB].point;
                const b = graph.nodes[endB].point;
                endpoints.forEach(ep => {
                    const proj = this.projectPointOnSegment(ep.point, a, b);
                    if (this.distance(ep.point, proj) < JOINT_TOLERANCE) {
                        const projId = `${ep.id}_on_${trayB.tray_id}`;
                        addNode(projId, proj, 'projection', trayA.tray_id, trayB.tray_id);
                        graph.taps.get(trayB.tray_id).push(projId);
                        addEdge(ep.id, projId, 0.1, 'tray_connection', trayB.tray_id);
                        addEdge(projId, startB, this.distance(proj, a), 'tray', trayB.tray_id);
                        addEdge(projId, endB, this.distance(proj, b), 'tray', trayB.tray_id);
                    }
                });
            });
        });

        // Trays that cross between their ends connect there, unless an end already does.
        trays.forEach((trayA, indexA) => {
            nearby[indexA].forEach(indexB => {
                const trayB = trays[indexB];
                if (indexB < indexA || !isOpenTray(trayA) || !isOpenTray(trayB)) return;
                const ends = [trayA, trayB].map(tray => ['start', 'end'].map(end => `${tray.tray_id}_${end}`));
                const points = ends.map(ids => ids.map(id => graph.nodes[id].point.map(Number)));
                const crossing = this._trayCrossing(...points[0], ...points[1]);
                if (!crossing) return;
                const teed = ends.some((ids, i) => ids.some((id, j) => graph.nodes[`${id}_on_${(i ? trayA : trayB).tray_id}`]
                    && this.distance(points[i][j], crossing[i]) < JOINT_TOLERANCE));
                if (teed) return;
                const onA = `${trayB.tray_id}_cross_on_${trayA.tray_id}`;
                const onB = `${trayA.tray_id}_cross_on_${trayB.tray_id}`;
                addNode(onA, crossing[0], 'crossing', trayA.tray_id);
                addNode(onB, crossing[1], 'crossing', trayB.tray_id);
                graph.taps.get(trayA.tray_id).push(onA);
                graph.taps.get(trayB.tray_id).push(onB);
                addEdge(onA, onB, 0.1, 'tray_connection', trayB.tray_id);
            });
        });

        // Link neighbours along each tray, so a cable can leave where it needs
        // to instead of running on to the tray's end.
        graph.taps.forEach((ids, trayId) => {
            const origin = graph.nodes[ids[0]].point;
            const stations = new Map(ids.map(id => [id, this.distance(origin, graph.nodes[id].point)]));
            ids.sort((l, r) => stations.get(l) - stations.get(r));
            for (let i = 1; i < ids.length; i++) {
                if (graph.edges[ids[i - 1]][ids[i]]) continue;
                addEdge(ids[i - 1], ids[i], this.distance(graph.nodes[ids[i - 1]].point, graph.nodes[ids[i]].point), 'tray', trayId);
            }
        });

        const nodeIds = Object.keys(graph.nodes);
        const candidates = this._fieldEdgeCandidates(graph, nodeIds);

        nodeIds.forEach(id1 => {
            candidates[id1].sort((a,b) => a.dist - b.dist);
            candidates[id1].slice(0, this.maxFieldNeighbors).forEach(({id: id2, dist}) => {
                if (graph.edges[id1][id2]) return;
                let weight, type;
                if (dist < 0.1) {
                    weight = 0.1;
                    type = 'tray_connection';
                } else {
                    weight = dist * this.fieldPenalty;
                    type = 'field';
                }
                addEdge(id1, id2, weight, type);
            });
        });

        this.baseGraph = graph;
        this._indexBaseGraphTrayNodes();
        if (this.mismatchedRecords.length) {
            const formatted = this._formatMismatchedRecords();
            console.warn('Mismatched raceway segments:', formatted);
        }
    }

    // Field-edge candidates of every node, keyed by node id: the nodes within
    // maxFieldEdge (Manhattan), leaving out nodes of the same tray and nodes
    // already joined by an edge, in order of distance and then of position in
    // nodeIds. prepareBaseGraph keeps the first maxFieldNeighbors of each list.
    // A uniform grid finds those nearest nodes without comparing every pair, so
    // each list holds only them; they are the same nodes, in the same order, as
    // the all-pairs scan's stable sort by distance gives (ties are common:
    // co-located endpoints, and every node of a regular tray grid). Inputs the
    // grid cannot bound exactly (non-finite coordinates or options) use the
    // all-pairs scan.
    _fieldEdgeCandidates(graph, nodeIds) {
        const n = nodeIds.length;
        const maxDist = this.maxFieldEdge;
        const maxCount = this.maxFieldNeighbors;
        if (typeof maxDist !== 'number' || !Number.isFinite(maxDist) || !(maxDist > 0) ||
            typeof maxCount !== 'number' || !Number.isFinite(maxCount) || !(maxCount >= 0)) {
            return this._fieldEdgeCandidatesAllPairs(graph, nodeIds);
        }
        const keep = Math.floor(maxCount);
        const points = nodeIds.map(id => graph.nodes[id].point);
        const coords = new Float64Array(n * 3);
        const low = [Infinity, Infinity, Infinity];
        const high = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < n; i++) {
            for (let d = 0; d < 3; d++) {
                const raw = points[i]?.[d];
                const kind = typeof raw;
                // Same coercion as the subtraction in manhattanDistance; anything
                // else (NaN, Infinity, objects) keeps the all-pairs behaviour.
                if ((kind !== 'number' && kind !== 'string' && kind !== 'boolean' && raw !== null) ||
                    !Array.isArray(points[i])) {
                    return this._fieldEdgeCandidatesAllPairs(graph, nodeIds);
                }
                const v = Number(raw);
                if (!Number.isFinite(v) || Math.abs(v) > 1e100) {
                    return this._fieldEdgeCandidatesAllPairs(graph, nodeIds);
                }
                coords[i * 3 + d] = v;
                if (v < low[d]) low[d] = v;
                if (v > high[d]) high[d] = v;
            }
        }
        const candidates = {};
        nodeIds.forEach(id => candidates[id] = []);
        if (!n || keep === 0) return candidates;

        // Cell size: about two nodes per cell along the spread the nodes really
        // use (a line, a plane or a volume), capped at 2^17 cells per axis.
        const spans = [high[0] - low[0], high[1] - low[1], high[2] - low[2]].sort((a, b) => b - a);
        const MAX_CELLS = 131072;
        let cell = 2 * Math.max(spans[0] / n, Math.sqrt(spans[0] * spans[1] / n),
            Math.cbrt(spans[0] * spans[1] * spans[2] / n));
        cell = Math.max(cell, spans[0] / MAX_CELLS, 1e-9);
        const STRIDE = MAX_CELLS + 4;
        const cellOf = new Int32Array(n * 3);
        const maxCell = [0, 0, 0];
        const buckets = new Map();
        for (let i = 0; i < n; i++) {
            for (let d = 0; d < 3; d++) {
                const c = Math.floor((coords[i * 3 + d] - low[d]) / cell);
                cellOf[i * 3 + d] = c;
                if (c > maxCell[d]) maxCell[d] = c;
            }
            const key = (cellOf[i * 3] * STRIDE + cellOf[i * 3 + 1]) * STRIDE + cellOf[i * 3 + 2];
            const bucket = buckets.get(key);
            if (bucket) bucket.push(i); else buckets.set(key, [i]);
        }

        const byDistanceThenOrder = (a, b) => a.dist - b.dist || a.index - b.index;
        // Cells to look at for one node before scanning every node instead.
        const cellBudget = Math.max(512, n);
        for (let i = 0; i < n; i++) {
            const found = [];
            const consider = j => {
                if (j === i) return;
                // Same operand order as the all-pairs scan (lower index first).
                const lo = i < j ? i : j;
                const hi = i < j ? j : i;
                const id1 = nodeIds[lo];
                const id2 = nodeIds[hi];
                const owner1 = graph.nodes[id1].owner;
                const isSameTray = owner1 != null && owner1 === graph.nodes[id2].owner;
                if (graph.edges[id1][id2] || isSameTray) return;
                const dist = this.manhattanDistance(points[lo], points[hi]);
                if (dist > maxDist) return;
                found.push({ id: nodeIds[j], dist, index: j });
            };
            const cx = cellOf[i * 3];
            const cy = cellOf[i * 3 + 1];
            const cz = cellOf[i * 3 + 2];
            let looked = 0;
            for (let r = 0; ; r++) {
                const x0 = Math.max(cx - r, 0), x1 = Math.min(cx + r, maxCell[0]);
                const y0 = Math.max(cy - r, 0), y1 = Math.min(cy + r, maxCell[1]);
                const z0 = Math.max(cz - r, 0), z1 = Math.min(cz + r, maxCell[2]);
                looked += (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
                if (looked > cellBudget) {
                    found.length = 0;
                    for (let j = 0; j < n; j++) consider(j);
                    break;
                }
                for (let gx = x0; gx <= x1; gx++) {
                    for (let gy = y0; gy <= y1; gy++) {
                        for (let gz = z0; gz <= z1; gz++) {
                            if (Math.max(Math.abs(gx - cx), Math.abs(gy - cy), Math.abs(gz - cz)) !== r) continue;
                            const bucket = buckets.get((gx * STRIDE + gy) * STRIDE + gz);
                            if (bucket) bucket.forEach(consider);
                        }
                    }
                }
                if (x0 === 0 && y0 === 0 && z0 === 0 &&
                    x1 === maxCell[0] && y1 === maxCell[1] && z1 === maxCell[2]) break;
                // A node outside rings 0..r differs from node i by more than r
                // cells on some axis, so its distance exceeds (r - 1e-6) cells
                // (the margin covers rounding in the cell indices).
                const reach = (r - 1e-6) * cell;
                if (reach >= maxDist) break;
                if (found.length >= keep) {
                    found.sort(byDistanceThenOrder);
                    if (found[keep - 1].dist <= reach) break;
                }
            }
            found.sort(byDistanceThenOrder);
            if (found.length > keep) found.length = keep;
            candidates[nodeIds[i]] = found;
        }
        return candidates;
    }

    // The all-pairs scan: every candidate of every node, in nodeIds order.
    _fieldEdgeCandidatesAllPairs(graph, nodeIds) {
        const candidates = {};
        nodeIds.forEach(id => candidates[id] = []);

        for (let i = 0; i < nodeIds.length; i++) {
            for (let j = i + 1; j < nodeIds.length; j++) {
                const id1 = nodeIds[i];
                const id2 = nodeIds[j];
                const p1 = graph.nodes[id1].point;
                const p2 = graph.nodes[id2].point;

                const owner1 = graph.nodes[id1].owner;
                const isSameTray = owner1 != null && owner1 === graph.nodes[id2].owner;
                if (graph.edges[id1][id2] || isSameTray) continue;

                const dist = this.manhattanDistance(p1, p2);
                if (dist > this.maxFieldEdge) continue;
                candidates[id1].push({ id: id2, dist });
                candidates[id2].push({ id: id1, dist });
            }
        }
        return candidates;
    }

    // Nodes that go when a tray is excluded: those lying on it. The end of an
    // excluded tray stays as a point on the tray it meets, whose links run through it.
    _indexBaseGraphTrayNodes() {
        this.baseGraphTrayNodes = new Map();
        Object.entries(this.baseGraph?.nodes || {}).forEach(([nodeId, node]) => {
            const nodes = this.baseGraphTrayNodes.get(node.on);
            if (nodes) nodes.push(nodeId); else this.baseGraphTrayNodes.set(node.on, [nodeId]);
        });
    }

    // Shortest route over the assigned raceways, in either direction and from any
    // point along them. Field length costs 1000 times tray length, so the cable
    // stays in its raceways wherever they lead; the field between two that do not
    // touch, or from a distant cable end, is still bridged.
    _searchAssigned(ids, startPoint, endPoint) {
        const network = new CableRoutingSystem({
            fieldPenalty: 1000, sharedPenalty: 1, proximityThreshold: Infinity,
            maxFieldEdge: Infinity, maxFieldNeighbors: Infinity, includeDuctbankOutlines: true
        });
        ids.forEach(id => network.trays.set(id, this.trays.get(id)));
        network.prepareBaseGraph();
        const result = network._searchRoute(network.baseGraph, startPoint, endPoint, [], true);
        return result.success ? result : { tray_segments: [] };
    }

    // Every assigned raceway at full length, for a cable whose ends have no coordinates.
    _wholeRaceways(ids) {
        const route_segments = ids.map(id => {
            const tray = this.trays.get(id);
            const start = [tray.start_x, tray.start_y, tray.start_z];
            const end = [tray.end_x, tray.end_y, tray.end_z];
            return { type: 'tray', start, end, length: this.distance(start, end), tray_id: id, conduit_id: tray.conduit_id, ductbankTag: tray.ductbankTag };
        });
        const total_length = route_segments.reduce((sum, seg) => sum + seg.length, 0);
        return { route_segments, tray_segments: ids, total_length, field_routed_length: 0, coordinatesMissing: true };
    }

    // Screening records for the field runs an assignment leaves: between two
    // raceways that do not touch, or from a cable end beyond the proximity limit.
    _assignedGaps(segments) {
        const records = [];
        let field = 0;
        let from = null;
        const note = to => {
            if (field > JOINT_TOLERANCE && from && to) {
                records.push({ tray_id: to, reason: 'raceway_gap', message: `Assigned raceways ${from} and ${to} do not meet: ${formatDist(field)} between them is field-routed` });
            } else if (field > this.proximityThreshold) {
                const end = from ? 'end' : 'start';
                records.push({ tray_id: from || to, reason: `${end}_beyond_proximity`, message: `Assigned raceways leave ${formatDist(field)} to the cable's ${end} > Max ${formatDist(this.proximityThreshold)}` });
            }
        };
        segments.forEach(seg => {
            if (seg.type === 'field') {
                field += seg.length;
                return;
            }
            note(seg.tray_id);
            from = seg.tray_id;
            field = 0;
        });
        note(null);
        return records;
    }

    recordSharedFieldSegments(segments) {
        segments.forEach(s => {
            if (s.type === 'field') {
                const orientation = this._segmentOrientation(s);
                const start = Math.min(s.start[orientation.axis], s.end[orientation.axis]);
                const end = Math.max(s.start[orientation.axis], s.end[orientation.axis]);
                const key = [
                    orientation.axis,
                    s.start[orientation.const1],
                    s.start[orientation.const2],
                    start,
                    end
                ].map(value => Number(value).toFixed(6)).join('|');
                if (this.sharedFieldSegmentKeys.has(key)) return;
                this.sharedFieldSegmentKeys.add(key);
                const stored = { start: s.start.slice(), end: s.end.slice() };
                this.sharedFieldSegments.push(stored);
                this._indexSharedSegment(stored);
            }
        });
    }

    _manualRoute(startPoint, endPoint, cableArea, allowedGroup, manualPath, cableCount = 1) {
        const path = manualPath.trim();
        if (!path) return null;
        if (/[a-zA-Z]/.test(path)) {
            const trayIds = path.split(/[>\s]+/).filter(Boolean);
            const pathTrays = [];
            for (const id of trayIds) {
                const tray = this.trays.get(id);
                if (!tray) return { success: false, manual: true, manual_raceway: false, message: `Tray ${id} not found`, error: { tray_id: id, reason: 'not_found' } };
                const segment = tray.ductbankTag ? `Conduit ${tray.conduit_id} in ductbank ${tray.ductbankTag}` : `Tray ${id}`;
                const filter = tray.ductbankTag ? `racewayschedule.html?db=${encodeURIComponent(tray.ductbankTag)}` : `racewayschedule.html?tray=${encodeURIComponent(id)}`;
                if (tray.allowed_cable_group && allowedGroup && tray.allowed_cable_group !== allowedGroup) {
                    return {
                        success: false,
                        manual: true,
                        manual_raceway: false,
                        message: `${segment} not allowed`,
                        error: { tray_id: id, reason: 'not_allowed', conduit_id: tray.conduit_id, ductbank_tag: tray.ductbankTag, filter },
                    };
                }
                if (!this._trayHasCapacityForCable(tray, cableArea, allowedGroup, cableCount)) {
                    return {
                        success: false,
                        manual: true,
                        manual_raceway: false,
                        message: `${segment} over capacity`,
                        error: { tray_id: id, reason: 'over_capacity', conduit_id: tray.conduit_id, ductbank_tag: tray.ductbankTag, filter },
                    };
                }
                pathTrays.push(tray);
            }
            // Follow each tray from where the cable joins it to where it leaves,
            // whichever way the tray was drawn.
            const ends = pathTrays.map(tray => [[tray.start_x, tray.start_y, tray.start_z], [tray.end_x, tray.end_y, tray.end_z]]);
            const joints = [];
            for (let i = 1; i < pathTrays.length; i++) {
                const joint = this._trayJoint(pathTrays[i - 1], pathTrays[i], i > 1 ? joints[i - 2][1] : startPoint);
                if (!joint) return { success: false, manual: true, manual_raceway: false, message: `Tray sequence mismatch at ${trayIds[i]}`, error: { tray_id: trayIds[i], reason: 'sequence_mismatch' } };
                joints.push(joint);
            }
            const last = pathTrays.length - 1;
            let enter = this._accessPoint(pathTrays[0], ends[0], startPoint, last ? joints[0][0] : null);
            let leave = this._accessPoint(pathTrays[last], ends[last], endPoint, last ? joints[last - 1][1] : enter);
            if (!last && !isOpenTray(pathTrays[0])) {
                // One conduit is always run end to end: take the direction with the shorter field legs.
                const legs = (from, to) => (this.distance(startPoint, from) + this.distance(endPoint, to)) || 0;
                [enter, leave] = legs(...ends[0]) <= legs(ends[0][1], ends[0][0]) ? ends[0] : [ends[0][1], ends[0][0]];
            }
            const segments = [];
            const addField = (from, to) => {
                if (this.distance(from, to) > 0) segments.push({ start: from, end: to, length: this.distance(from, to), type: 'field' });
            };
            addField(startPoint.slice(), enter);
            pathTrays.forEach((tray, i) => {
                const from = i ? joints[i - 1][1] : enter;
                const to = i < last ? joints[i][0] : leave;
                segments.push({ start: from, end: to, length: this.distance(from, to), type: 'tray', tray_id: trayIds[i] });
            });
            addField(leave, endPoint);
            const total = segments.reduce((s, seg) => s + seg.length, 0);
            const fieldLen = segments.filter(seg => seg.type === 'field').reduce((s, seg) => s + seg.length, 0);
            return {
                success: true,
                manual: true,
                manual_raceway: false,
                route_segments: segments,
                tray_segments: trayIds,
                total_length: total,
                field_routed_length: fieldLen,
                exclusions: [],
            };
        } else {
            const points = path.split(/\s*;\s*/).filter(Boolean).map(p => p.split(',').map(Number));
            if (points.some(pt => pt.length !== 3 || pt.some(isNaN))) {
                return { success: false, manual: true, manual_raceway: false, message: 'Invalid waypoint format', error: { reason: 'invalid_waypoint' } };
            }
            const segments = [];
            let prev = startPoint.slice();
            points.forEach(pt => {
                segments.push({ start: prev, end: pt, length: this.distance(prev, pt), type: 'field' });
                prev = pt;
            });
            segments.push({ start: prev, end: endPoint, length: this.distance(prev, endPoint), type: 'field' });
            const total = segments.reduce((s, seg) => s + seg.length, 0);
            return {
                success: true,
                manual: true,
                manual_raceway: false,
                route_segments: segments,
                tray_segments: [],
                total_length: total,
                field_routed_length: total,
                exclusions: [],
            };
        }
    }
    _racewayRoute(startPoint, endPoint, cableArea, allowedGroup, racewayIds, cableId = null, cableCount = 1) {
        if (!Array.isArray(racewayIds) || racewayIds.length === 0) return null;

        const resolvedIds = [];
        const unknownIds = [];
        const exclusions = [];

        for (const id of racewayIds) {
            if (this.trays.has(id)) {
                resolvedIds.push(id);
                continue;
            }
            let trayId = null;
            for (const [tId, tray] of this.trays.entries()) {
                if (tray.conduit_id === id) {
                    trayId = tId;
                    break;
                }
            }
            if (trayId) {
                resolvedIds.push(trayId);
            } else {
                unknownIds.push(id);
                exclusions.push({ id, reason: 'not_found', message: `Rejected ${id}: not found` });
            }
        }

        if (unknownIds.length > 0) {
            console.warn(`Unknown raceway IDs: ${unknownIds.join(', ')}`);
        }
        if (resolvedIds.length === 0) {
            return { success: false, manual: true, manual_raceway: true, exclusions, fallback: true };
        }
        for (const id of resolvedIds) {
            const tray = this.trays.get(id);
            const segment = tray.ductbankTag ? `conduit ${tray.conduit_id} in ductbank ${tray.ductbankTag}` : `tray ${id}`;
            const filter = tray.ductbankTag ? `racewayschedule.html?db=${encodeURIComponent(tray.ductbankTag)}` : `racewayschedule.html?tray=${encodeURIComponent(id)}`;
            if (tray.allowed_cable_group && allowedGroup && tray.allowed_cable_group !== allowedGroup) {
                const record = { tray_id: id, reason: 'group_mismatch', cable_id: cableId, conduit_id: tray.conduit_id, ductbank_tag: tray.ductbankTag, filter, message: `Rejected ${id}: group mismatch` };
                exclusions.push(record);
                this.mismatchedRecords.push(record);
                return { success: false, manual: true, manual_raceway: true, message: `${segment} not allowed`, exclusions, mismatched_records: this._formatMismatchedRecords() };
            }
            if (!this._trayHasCapacityForCable(tray, cableArea, allowedGroup, cableCount)) {
                const record = { tray_id: id, reason: 'over_capacity', cable_id: cableId, conduit_id: tray.conduit_id, ductbank_tag: tray.ductbankTag, filter, message: this._overCapacityMessage(tray, cableArea, allowedGroup, cableCount) };
                exclusions.push(record);
                this.mismatchedRecords.push(record);
                return { success: false, manual: true, manual_raceway: true, message: `${segment} over capacity`, exclusions, mismatched_records: this._formatMismatchedRecords() };
            }
        }
        // The assignment is a set, not a sequence: search a network of those raceways alone.
        const ids = [...new Set(resolvedIds)];
        const list = names => `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}`;
        const result = [...startPoint, ...endPoint].every(Number.isFinite)
            ? this._searchAssigned(ids, startPoint, endPoint)
            : this._wholeRaceways(ids);
        const used = new Set(result.tray_segments);
        ids.filter(id => !used.has(id)).forEach(id => exclusions.push({
            tray_id: id, reason: 'raceway_unused', message: `${id} is assigned but not on the way between the cable's ends`
        }));
        if (!used.size) {
            return { success: false, manual: true, manual_raceway: true, message: `Assigned raceways (${list(ids)}) do not lead from the cable's start to its end`, exclusions, mismatched_records: this._formatMismatchedRecords() };
        }
        if (result.coordinatesMissing) {
            exclusions.push({ tray_id: ids[0], reason: 'coordinates_missing', message: 'Cable start or end coordinates are missing: the length is the full length of the assigned raceways, without the runs to them' });
        } else {
            this._assignedGaps(result.route_segments).forEach(gap => exclusions.push(gap));
        }
        return {
            success: true,
            manual: true,
            manual_raceway: true,
            route_segments: result.route_segments,
            tray_segments: result.tray_segments,
            total_length: result.total_length,
            field_routed_length: result.field_routed_length,
            exclusions,
            mismatched_records: this._formatMismatchedRecords(),
        };
    }
    calculateRoute(startPoint, endPoint, cableArea, allowedGroup, manualPath = '', racewayIds = [], cableId = null, cableCount = 1) {
        this.mismatchedRecords = [];
        if (manualPath && manualPath.trim()) {
            return this._manualRoute(startPoint, endPoint, cableArea, allowedGroup, manualPath, cableCount);
        }
        let exclusions = [];
        if (racewayIds && racewayIds.length > 0) {
            const manualResult = this._racewayRoute(startPoint, endPoint, cableArea, allowedGroup, racewayIds, cableId, cableCount);
            if (manualResult && !manualResult.fallback) return manualResult;
            if (manualResult && manualResult.exclusions) exclusions = exclusions.concat(manualResult.exclusions);
        }
        if (!this.baseGraph) this.prepareBaseGraph();
        // 1. Start from the precomputed graph.
        // Shallow-copy both the nodes and edge maps so that deleting excluded tray
        // entries and adding start/end nodes doesn't mutate baseGraph.  Individual
        // edge objects are shared by reference and only cloned lazily when their
        // weight needs to be modified (utilization multiplier).  This avoids the
        // O(nodes + edges) deep-clone that would otherwise happen for every cable.
        const cloneGraph = (base) => {
            const g = {
                nodes: Object.assign(Object.create(null), base.nodes),
                edges: {},
                taps: base.taps
            };
            for (const id in base.edges) {
                g.edges[id] = Object.assign(Object.create(null), base.edges[id]);
            }
            return g;
        };
        const graph = cloneGraph(this.baseGraph);
        const selectedDuctbankConduits = this._selectDuctbankConduits(cableArea, allowedGroup, cableCount);
        if (!this.baseGraphTrayNodes) this._indexBaseGraphTrayNodes();
        const graphNodesToRemove = new Set();

        // Remove trays without remaining capacity or group mismatch
        this.trays.forEach(tray => {
            const segment = tray.ductbankTag ? `conduit ${tray.conduit_id} in ductbank ${tray.ductbankTag}` : `tray ${tray.tray_id}`;
            const filter = tray.ductbankTag ? `racewayschedule.html?db=${encodeURIComponent(tray.ductbankTag)}` : `racewayschedule.html?tray=${encodeURIComponent(tray.tray_id)}`;
            if (!this._trayHasCapacityForCable(tray, cableArea, allowedGroup, cableCount)) {
                const record = { tray_id: tray.tray_id, reason: 'over_capacity', cable_id: cableId, conduit_id: tray.conduit_id, ductbank_tag: tray.ductbankTag, filter, message: this._overCapacityMessage(tray, cableArea, allowedGroup, cableCount) };
                exclusions.push(record);
                this.mismatchedRecords.push(record);
            } else if (tray.allowed_cable_group && tray.allowed_cable_group !== allowedGroup) {
                const record = { tray_id: tray.tray_id, reason: 'group_mismatch', cable_id: cableId, conduit_id: tray.conduit_id, ductbank_tag: tray.ductbankTag, filter, message: `Rejected ${tray.tray_id}: group mismatch` };
                exclusions.push(record);
                this.mismatchedRecords.push(record);
            } else {
                const corridorKey = this._ductbankCorridorKey(tray);
                const selectedTrayId = corridorKey ? selectedDuctbankConduits.get(corridorKey) : '';
                if (!selectedTrayId || selectedTrayId === tray.tray_id) return; // tray is usable
            }
            (this.baseGraphTrayNodes.get(tray.tray_id) || []).forEach(nodeId => graphNodesToRemove.add(nodeId));
        });
        graphNodesToRemove.forEach(nodeId => {
            delete graph.nodes[nodeId];
            delete graph.edges[nodeId];
        });
        Object.values(graph.edges).forEach(edgeMap => {
            graphNodesToRemove.forEach(nodeId => { delete edgeMap[nodeId]; });
        });

        if (this.mismatchedRecords.length) {
            const formatted = this._formatMismatchedRecords();
            console.warn('Mismatched raceway segments:', formatted);
        }

        // Adjust tray edge weights based on current utilization so that
        // highly filled trays become less desirable during routing.
        // The weight multiplier is 1 + (current_fill / maxFill).
        // Clone edge objects lazily before mutation to avoid corrupting baseGraph.
        for (const [fromId, edgeMap] of Object.entries(graph.edges)) {
            for (const [toId, edge] of Object.entries(edgeMap)) {
                if (edge.type === 'tray' && edge.trayId && this.trays.has(edge.trayId)) {
                    const t = this.trays.get(edge.trayId);
                    const worstFill = Math.max(...t.slotFills);
                    const util = t.maxFill ? worstFill / t.maxFill : 0;
                    if (util > 0) {
                        // Lazy clone: only copy the edge object when we actually mutate it
                        const cloned = { weight: edge.weight * (1 + util), type: edge.type, trayId: edge.trayId };
                        graph.edges[fromId][toId] = cloned;
                    }
                }
            }
        }

        return this._searchRoute(graph, startPoint, endPoint, exclusions);
    }

    // Shortest route between two points over a prepared graph, which it extends
    // with the points themselves. For assigned raceways the route must use one,
    // and a conduit is entered at an end.
    _searchRoute(graph, startPoint, endPoint, exclusions = [], assigned = false) {
        const addNode = (id, point, type = 'generic', owner = null) => {
            // owner is the tray a node belongs to; replaces parsing the node id, which
            // broke for tray ids containing '_' (TR_1 and TR_2 looked like one tray).
            graph.nodes[id] = { point, type, owner, on: owner };
            graph.edges[id] = {};
        };
        const addEdge = (id1, id2, weight, type, trayId = null) => {
            if (!graph.edges[id1]) graph.edges[id1] = {};
            if (!graph.edges[id2]) graph.edges[id2] = {};
            graph.edges[id1][id2] = { weight, type, trayId };
            graph.edges[id2][id1] = { weight, type, trayId };
        };

        // Join a cable end's point on a tray to every node along it: the nearest
        // are enough for the shortest path, but the walk between them carries the
        // fill multiplier, which the first and last tray of a route never had.
        const linkToTaps = (projId, point, trayId) => {
            const taps = graph.taps?.get(trayId) || [`${trayId}_start`, `${trayId}_end`];
            taps.forEach(tapId => addEdge(projId, tapId, this.distance(point, graph.nodes[tapId].point), 'tray', trayId));
        };

        addNode('start', startPoint, 'start');
        addNode('end', endPoint, 'end');

        const nodeIds = Object.keys(graph.nodes);
        nodeIds.forEach(id => {
            if (id === 'start' || id === 'end') return;
            const p = graph.nodes[id].point;
            const segS = { start: startPoint, end: p };
            const segE = { start: endPoint, end: p };
            const penS = this._isSharedSegment(segS) ? this.fieldPenalty * this.sharedPenalty : this.fieldPenalty;
            const penE = this._isSharedSegment(segE) ? this.fieldPenalty * this.sharedPenalty : this.fieldPenalty;
            addEdge('start', id, this.manhattanDistance(startPoint, p) * penS, 'field');
            addEdge('end', id, this.manhattanDistance(endPoint, p) * penE, 'field');
        });

        const segSE = { start: startPoint, end: endPoint };
        const penSE = this._isSharedSegment(segSE) ? this.fieldPenalty * this.sharedPenalty : this.fieldPenalty;
        if (!assigned) addEdge('start', 'end', this.manhattanDistance(startPoint, endPoint) * penSE, 'field');
        
        // Add projection nodes for start/end points onto trays. A tray out of an
        // endpoint's reach is not a real candidate, so it is not recorded per tray;
        // the nearest one is reported only when no raceway is within reach.
        const nearestBeyond = { start: null, end: null };
        const inReach = { start: false, end: false };
        const noteBeyond = (end, tray, dist) => {
            if (!nearestBeyond[end] || dist < nearestBeyond[end].dist) nearestBeyond[end] = { tray, dist };
        };
        this.trays.forEach(tray => {
            const startId = `${tray.tray_id}_start`;
            if (!graph.nodes[startId]) return; // Skip if tray was full
            if (assigned && !isOpenTray(tray)) return;
            
            const a = graph.nodes[startId].point;
            const b = graph.nodes[`${tray.tray_id}_end`].point;
            
            // Project cable's start point
            const projStart = this.projectPointOnSegment(startPoint, a, b);
            const distToProjStart = this.manhattanDistance(startPoint, projStart);
            if (distToProjStart <= this.proximityThreshold) {
                inReach.start = true;
                const projId = `proj_start_on_${tray.tray_id}`;
                addNode(projId, projStart, 'projection', tray.tray_id);
                const penStart = this._isSharedSegment({ start: startPoint, end: projStart }) ? this.fieldPenalty * this.sharedPenalty : this.fieldPenalty;
                addEdge('start', projId, distToProjStart * penStart, 'field');
                linkToTaps(projId, projStart, tray.tray_id);
            } else {
                noteBeyond('start', tray, distToProjStart);
            }

            // Project cable's end point
            const projEnd = this.projectPointOnSegment(endPoint, a, b);
            const distToProjEnd = this.manhattanDistance(endPoint, projEnd);
            if (distToProjEnd <= this.proximityThreshold) {
                inReach.end = true;
                const projId = `proj_end_on_${tray.tray_id}`;
                addNode(projId, projEnd, 'projection', tray.tray_id);
                const penEnd = this._isSharedSegment({ start: endPoint, end: projEnd }) ? this.fieldPenalty * this.sharedPenalty : this.fieldPenalty;
                addEdge('end', projId, distToProjEnd * penEnd, 'field');
                linkToTaps(projId, projEnd, tray.tray_id);
                if (distToProjStart <= this.proximityThreshold) {
                    addEdge(`proj_start_on_${tray.tray_id}`, projId, this.distance(projStart, projEnd), 'tray', tray.tray_id);
                }
            } else {
                noteBeyond('end', tray, distToProjEnd);
            }
        });
        
        ['start', 'end'].forEach(end => {
            const nearest = nearestBeyond[end];
            if (inReach[end] || !nearest) return;
            const trayId = nearest.tray.tray_id;
            exclusions.push({
                tray_id: trayId,
                reason: `${end}_beyond_proximity`,
                message: `Rejected ${trayId}: ${end} ${formatDist(nearest.dist)} > Max ${formatDist(this.proximityThreshold)} (nearest raceway; none within range)`
            });
        });

        // 2. Dijkstra Search Algorithm
        const distances = {};
        const prev = {};
        Object.keys(graph.nodes).forEach(node => (distances[node] = Infinity));
        distances['start'] = 0;

        const pq = new MinHeap();
        pq.push('start', 0);

        while (!pq.isEmpty()) {
            const u = pq.pop();
            if (u === 'end') break;

            for (const v in graph.edges[u]) {
                const edge = graph.edges[u][v];
                const alt = distances[u] + edge.weight;
                if (alt < distances[v]) {
                    distances[v] = alt;
                    prev[v] = { node: u, edge };
                    pq.push(v, alt);
                }
            }
        }

        // 3. Reconstruct path and results
        if (distances['end'] === Infinity) {
            return { success: false, error: "No valid path could be found." };
        }

        const path = [];
        let current = 'end';
        while (current) {
            path.unshift(current);
            current = prev[current] ? prev[current].node : null;
        }
        
        const routeSegments = [];

        for (let i = 0; i < path.length - 1; i++) {
            const u = path[i];
            const v = path[i+1];
            const edge = graph.edges[u][v] || graph.edges[v][u];
            const p1 = graph.nodes[u].point;
            const p2 = graph.nodes[v].point;
            const length = edge.type === 'field' ? this.manhattanDistance(p1, p2) : this.distance(p1, p2);
            let type = edge.type;
            if (type === 'tray_connection') type = 'tray'; // Treat connections as trays for segment breakdown
            
            let tray_id = edge.trayId;
            if (!tray_id) { // Infer tray_id if not on edge
                const inferred = graph.nodes[u].on ?? graph.nodes[v].on ?? null;
                tray_id = (inferred != null && this.trays.has(inferred)) ? inferred : null;
            }

            const conduit_id = this.trays.get(tray_id)?.conduit_id;
            const ductbankTag = this.trays.get(tray_id)?.ductbankTag;

            if (edge.type === 'field') {
                let curr = p1.slice();
                if (p2[0] !== curr[0]) {
                    const next = [p2[0], curr[1], curr[2]];
                    routeSegments.push({ type, start: curr, end: next, length: Math.abs(p2[0]-curr[0]), tray_id, conduit_id, ductbankTag, radius: edge.radius });
                    curr = next;
                }
                if (p2[1] !== curr[1]) {
                    const next = [curr[0], p2[1], curr[2]];
                    routeSegments.push({ type, start: curr, end: next, length: Math.abs(p2[1]-curr[1]), tray_id, conduit_id, ductbankTag, radius: edge.radius });
                    curr = next;
                }
                if (p2[2] !== curr[2]) {
                    const next = [curr[0], curr[1], p2[2]];
                    routeSegments.push({ type, start: curr, end: next, length: Math.abs(p2[2]-curr[2]), tray_id, conduit_id, ductbankTag, radius: edge.radius });
                    curr = next;
                }
            } else {
                routeSegments.push({ type, start: p1, end: p2, length, tray_id, conduit_id, ductbankTag, radius: edge.radius });
            }
        }

        const cleaned = this._cleanRouteSegments(routeSegments);

        return {
            success: true,
            total_length: cleaned.reduce((sum, seg) => sum + seg.length, 0),
            field_routed_length: cleaned.reduce((sum, seg) => sum + (seg.type === 'field' ? seg.length : 0), 0),
            route_segments: cleaned,
            tray_segments: CableRoutingSystem.trayIdsFromRouteSegments(cleaned),
            warnings: [],
            manual: false,
            manual_raceway: false,
            exclusions,
            mismatched_records: this._formatMismatchedRecords(),
        };
    }
}

function gatherPullSegments(segs) {
    if (!Array.isArray(segs) || segs.length === 0) return [];
    const pullSegs = [];
    const vec = s => [s.end[0]-s.start[0], s.end[1]-s.start[1], s.end[2]-s.start[2]];
    let prev = vec(segs[0]);
    pullSegs.push({ type: 'straight', length: segs[0].length, rise: segs[0].end[2] - segs[0].start[2] });
    for (let i = 1; i < segs.length; i++) {
        const seg = segs[i];
        const curr = vec(seg);
        const prevMag = Math.hypot(...prev);
        const currMag = Math.hypot(...curr);
        if (prevMag > 0 && currMag > 0) {
            const dot = prev[0]*curr[0] + prev[1]*curr[1] + prev[2]*curr[2];
            const cos = Math.max(-1, Math.min(1, dot/(prevMag*currMag)));
            const angle = Math.acos(cos);
            if (angle > 1e-6) {
                const computedRadius = Math.min(prevMag, currMag) / 2 || 1;
                const radius = seg.radius || computedRadius;
                pullSegs.push({ type: 'bend', radius, angle, length: radius * angle });
            }
        }
        pullSegs.push({ type: 'straight', length: seg.length, rise: seg.end[2] - seg.start[2] });
        prev = curr;
    }
    return pullSegs;
}

self.onmessage = function(e) {
    try {
        const { trays, options, baseGraph, cable, cableArea } = e.data;
        if (!cable || !Array.isArray(trays)) {
            self.postMessage({ success: false, error: 'Invalid routing input data.' });
            return;
        }
        const system = new CableRoutingSystem(options);
        trays.forEach(t => system.addTraySegment(t));
        system.baseGraph = baseGraph;
        const result = system.calculateRoute(
            cable.start,
            cable.end,
            cableArea,
            cable.allowed_cable_group,
            cable.manual_path || '',
            cable.raceway_ids || [],
            cable.id || cable.name || null,
            Math.max(1, Number.parseInt(cable.parallel_count, 10) || 1)
        );
        if (result && result.success) {
            const pullSegs = gatherPullSegments(result.route_segments || []);
            const pull = calcPullTension(pullSegs, cable);
            result.pull_check = pull;
        }
        self.postMessage(result);
    } catch (err) {
        self.postMessage({ success: false, error: err && err.message ? err.message : 'Routing calculation failed.' });
    }
};

// Allow Node.js test environment to import the routing class directly.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { CableRoutingSystem };
}
