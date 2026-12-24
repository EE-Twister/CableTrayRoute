/**
 * The routing engine: raceway capacity and cable groups, the raceway graph, and
 * the shortest-path search over it. The batch worker (batchRouteWorker.js) and
 * every test run this one module.
 */
import { cableGroupKey, hasUnreadableSlotGroups } from '../../analysis/cableGroups.mjs';
import { conduitFillFraction, isConduitRaceway, racewayInternalArea, trayPlanningArea } from './racewayCapacity.mjs';
import { bentRacewayPath, pathStations, pointsBetweenStations, projectOnPath } from './racewayGeometry.mjs';
import { RouteGraph } from './routeSearch.mjs';
import { SharedFieldRunIndex } from './sharedFieldRuns.mjs';

// Messages give feet; the page converts them to the units in use (localizeDistances).
const formatDist = value => `${value.toFixed(1)} ft`;
// Raceways closer than this (ft, in 3D) are joined.
const JOINT_TOLERANCE = 0.1;
// A foot in a tray that already holds another cable group costs this many times
// more, so groups take separate trays where the network has them.
const MIXED_GROUP_COST = 1.5;
// Only open trays connect where they cross mid-span; a conduit is joined at an end.
const isOpenTray = tray => tray.raceway_type !== 'conduit' && tray.raceway_type !== 'ductbank' && (tray.conduit_id == null || tray.conduit_id === '');

export class CableRoutingSystem {
    constructor(options = {}) {
        this.warningLog = typeof options.warningLog === 'function' ? options.warningLog : () => {};
        this.fillLimit = options.fillLimit || 0.4;
        // A tray also keeps to its NEC 392.22 area, unless a what-if run asks for the share alone.
        this.necTrayLimit = options.necTrayLimit !== false;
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
        this.sharedFieldSegmentKeys = new Set();
        this.sharedRuns = new SharedFieldRunIndex();
        this.trays = new Map();
        this.mismatchedRecords = [];
    }

    addTraySegment(tray) {
        const numSlots = Math.max(1, parseInt(tray.num_slots) || 1);
        const isConduit = isConduitRaceway(tray);
        const slotArea = racewayInternalArea(tray) / numSlots;
        const planned = isConduit ? 0 : trayPlanningArea(tray, this.fillLimit, this.necTrayLimit) / numSlots;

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
            } catch { /* invalid JSON: see slotGroupsUnreadable */ }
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

        // Only a conduit or ductbank follows a bent path; a tray is one straight run.
        const path = isOpenTray(tray) ? null : bentRacewayPath(tray.path);

        this.trays.set(tray.tray_id, {
            ...tray,
            numSlots, slotArea, isConduit,
            slotLimit: planned, limitedByNec: planned < slotArea * this.fillLimit * (1 - 1e-9),
            bend: path ? { points: path, stations: pathStations(path) } : null,
            groupKey: cableGroupKey(tray.allowed_cable_group),
            slotGroupsUnreadable: hasUnreadableSlotGroups(tray),
            corridorKey: this._ductbankCorridorKey(tray),
            // Existing fill of unknown make-up counts as one cable, the count
            // that leaves the lowest limit for the next cable (31%).
            cableCount: existingFill > 0 ? 1 : 0,
            slotFills,
            slotGroups,
            slotKeys: slotFills.map((_, i) => cableGroupKey(slotGroups.get(i))),
            // Cables of each group routed into each slot: [{ POWER: 3 }, ...].
            slotOccupants: slotFills.map(() => ({})),
        });
        this._refreshMaxFill(this.trays.get(tray.tray_id));
    }

    // Fill limit (in²) of one slot once the raceway holds cableCount cables. A
    // conduit follows NEC Chapter 9 Table 1; the planning limit only applies to
    // it when set below 40%, and then lowers the three limits in proportion.
    _slotFillLimit(tray, cableCount) {
        if (!tray.isConduit) return tray.slotLimit;
        return tray.slotArea * conduitFillFraction(cableCount) * Math.min(1, this.fillLimit / 0.4);
    }

    // maxFill is the limit for what the raceway holds now; a conduit's changes with its cable count.
    _refreshMaxFill(tray) {
        tray.maxFill = this._slotFillLimit(tray, tray.cableCount);
    }

    // The slot a cable should occupy, or -1 when no slot takes its group. A slot
    // labeled with a group takes only that group; an unlabeled slot takes any.
    // Of those: one with room, then one labeled for the group, then one without
    // cables of another group, then the emptiest. When the labels cannot be read
    // the slot kept for another group is unknown, so no slot is offered.
    _findSlotForCable(tray, cableGroup, cableArea = 0, cableCount = 0) {
        if (tray.slotGroupsUnreadable) return -1;
        const group = cableGroupKey(cableGroup);
        const limit = this._slotFillLimit(tray, tray.cableCount + cableCount);
        let best = -1;
        let bestRank = Infinity;
        for (let i = 0; i < tray.numSlots; i++) {
            const label = tray.slotKeys[i];
            if (label && label !== group) continue;
            const fits = tray.slotFills[i] + cableArea <= limit;
            const rank = (fits ? 0 : 4) + (label || !group ? 0 : 2) + (this._mixesGroups(tray, i, group) ? 1 : 0);
            if (rank < bestRank || (rank === bestRank && tray.slotFills[i] < tray.slotFills[best])) {
                best = i;
                bestRank = rank;
            }
        }
        return best;
    }

    // Would a cable of this group lie beside cables of another one?
    _mixesGroups(tray, slot, group) {
        return Boolean(group) && Object.keys(tray.slotOccupants[slot]).some(other => other && other !== group);
    }

    // Return true when the cable fits in the correct slot for its group.
    _trayHasCapacityForCable(tray, cableArea, cableGroup, cableCount = 1) {
        const slot = this._findSlotForCable(tray, cableGroup, cableArea, cableCount);
        if (slot < 0) return false;
        return (tray.slotFills[slot] + cableArea) <= this._slotFillLimit(tray, tray.cableCount + cableCount);
    }

    _emptiestSlot(tray) {
        return tray.slotFills.indexOf(Math.min(...tray.slotFills));
    }

    // Why a cable may not use a raceway, or null when it may. Someone who assigns
    // a cable without a group to a raceway with labels has made that choice, so it
    // is let in and counted in the emptiest slot; the search never does that.
    _screenRaceway(tray, cableArea, cableGroup, cableCount, chosenByUser = false) {
        const group = cableGroupKey(cableGroup);
        const id = tray.tray_id;
        const openChoice = chosenByUser && !group;
        let slot = this._findSlotForCable(tray, cableGroup, cableArea, cableCount);
        if (slot < 0 && openChoice) slot = this._emptiestSlot(tray);
        if (slot < 0 && tray.slotGroupsUnreadable) return { reason: 'group_mismatch', message: `Rejected ${id}: its slot groups cannot be read. Enter them again on the Raceway Schedule` };
        if (slot < 0) return { reason: 'group_mismatch', message: `Rejected ${id}: no slot for ${group ? `cable group ${cableGroup}` : 'a cable without a group'}` };
        if (tray.groupKey && tray.groupKey !== group && !openChoice) return { reason: 'group_mismatch', message: `Rejected ${id}: group mismatch` };
        if (tray.slotFills[slot] + cableArea <= this._slotFillLimit(tray, tray.cableCount + cableCount)) return null;
        return { reason: 'over_capacity', message: this._overCapacityMessage(tray, slot, cableArea, cableCount) };
    }

    _overCapacityMessage(tray, slot, cableArea, cableCount) {
        const fill = tray.slotFills[slot] + cableArea;
        if (tray.isConduit && tray.slotArea > 0) {
            const count = tray.cableCount + cableCount;
            const maxPct = (this._slotFillLimit(tray, count) / tray.slotArea) * 100;
            return `Rejected ${tray.tray_id}: ${((fill / tray.slotArea) * 100).toFixed(1)}% of conduit area > Max ${maxPct.toFixed(0)}% for ${count} cable${count === 1 ? '' : 's'}`;
        }
        const fillPct = tray.maxFill ? (fill / tray.maxFill) * 100 : 0;
        const limit = tray.limitedByNec ? 'its NEC 392.22 allowance' : `the ${(this.fillLimit * 100).toFixed(0)}% limit on its cross-section`;
        return `Rejected ${tray.tray_id}: it would hold ${fillPct.toFixed(1)}% of ${limit}`;
    }

    // Screening record of a raceway a cable may not use, as the results list shows it.
    _rejection(tray, screened, cableId) {
        const filter = tray.ductbankTag ? `racewayschedule.html?db=${encodeURIComponent(tray.ductbankTag)}` : `racewayschedule.html?tray=${encodeURIComponent(tray.tray_id)}`;
        return { tray_id: tray.tray_id, reason: screened.reason, cable_id: cableId, conduit_id: tray.conduit_id, ductbank_tag: tray.ductbankTag, filter, message: screened.message };
    }

    // Cost multiplier of a foot along a raceway for this cable: 1 when empty, up
    // to 2 when full, and more beside another group, though never as much as
    // running in the field.
    _racewayCost(tray, cableGroup, cableArea, cableCount) {
        const worstFill = Math.max(...tray.slotFills);
        const crowding = 1 + (tray.maxFill ? worstFill / tray.maxFill : 0);
        const slot = this._findSlotForCable(tray, cableGroup, cableArea, cableCount);
        const mixed = slot >= 0 && this._mixesGroups(tray, slot, cableGroupKey(cableGroup));
        const dearer = cost => Math.max(cost, Math.min(cost * MIXED_GROUP_COST, 0.9 * this.fieldPenalty));
        return { along: mixed ? dearer(crowding) : crowding, tap: mixed ? dearer(1) : 1 };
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
            const key = tray.corridorKey;
            if (!key) return;
            if (!corridors.has(key)) corridors.set(key, []);
            corridors.get(key).push(tray);
        });

        const selected = new Map();
        corridors.forEach((siblings, key) => {
            const eligible = siblings.filter(tray => !this._screenRaceway(tray, cableArea, cableGroup, cableCount));
            if (!eligible.length) return;
            eligible.sort((left, right) => {
                const leftSlot = this._findSlotForCable(left, cableGroup, cableArea, cableCount);
                const rightSlot = this._findSlotForCable(right, cableGroup, cableArea, cableCount);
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
            const group = cableGroupKey(cableGroup);
            let slot = this._findSlotForCable(tray, cableGroup, cableArea, cableCount);
            // A locked or assigned cable may have no slot of its own; its area still counts.
            if (slot < 0) slot = this._emptiestSlot(tray);
            tray.slotFills[slot] += cableArea;
            tray.slotOccupants[slot][group] = (tray.slotOccupants[slot][group] || 0) + 1;
            tray.cableCount += cableCount;
            this._refreshMaxFill(tray);
         });
    }

    // Take a cable back out of its raceways: from the fullest slot that holds its group.
    removeTrayFill(trayIds, cableArea, cableGroup = '', cableCount = 1) {
        const group = cableGroupKey(cableGroup);
        trayIds.forEach(trayId => {
            const tray = this.trays.get(trayId);
            if (!tray) return;
            const holding = tray.slotFills.map((_, i) => i).filter(i => tray.slotOccupants[i][group] > 0);
            const slot = holding.reduce((best, i) => (best < 0 || tray.slotFills[i] > tray.slotFills[best] ? i : best), -1);
            if (slot < 0) return;
            tray.slotFills[slot] = Math.max(0, tray.slotFills[slot] - cableArea);
            if (!(tray.slotOccupants[slot][group] -= 1)) delete tray.slotOccupants[slot][group];
            tray.cableCount = Math.max(0, tray.cableCount - cableCount);
            this._refreshMaxFill(tray);
        });
    }

    /** Raceways where cables of different groups lie in one slot: [{ tray_id, groups }]. */
    mixedGroupRaceways() {
        return Array.from(this.trays.values()).flatMap(tray => {
            const groups = new Set(tray.slotOccupants.flatMap((occupants, slot) => {
                const named = new Set([tray.slotKeys[slot], ...Object.keys(occupants)].filter(Boolean));
                return named.size > 1 ? [...named] : [];
            }));
            return groups.size ? [{ tray_id: tray.tray_id, groups: [...groups].sort() }] : [];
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
            if (next.type === current.type && next.type === 'tray' && next.tray_id === current.tray_id && !this._turns(current, next)) {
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

    // Does a bent raceway change direction between two of its segments?
    _turns(a, b) {
        if (!this.trays.get(a.tray_id)?.bend) return false;
        const [u, v] = [a, b].map(seg => seg.end.map((value, d) => value - seg.start[d]));
        const sizes = Math.hypot(...u) * Math.hypot(...v);
        return sizes > 0 && u.reduce((sum, value, d) => sum + value * v[d], 0) < sizes * (1 - 1e-9);
    }

    _segmentOrientation(seg) {
        if (seg.start[0] !== seg.end[0]) return { axis: 0, const1: 1, const2: 2 };
        if (seg.start[1] !== seg.end[1]) return { axis: 1, const1: 0, const2: 2 };
        return { axis: 2, const1: 0, const2: 1 };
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

    // Every point a raceway runs through: its two ends, and the bends between them.
    _racewayPoints(tray) {
        return tray.bend ? tray.bend.points : [[tray.start_x, tray.start_y, tray.start_z], [tray.end_x, tray.end_y, tray.end_z]];
    }

    // Nearest point of a raceway to p.
    _projectOnRaceway(p, tray) {
        return tray.bend ? projectOnPath(p, tray.bend.points, tray.bend.stations).point : this.projectPointOnSegment(p, ...this._racewayPoints(tray));
    }

    // Distance from p to q along a raceway they both lie on.
    _racewayDistance(tray, p, q) {
        if (!tray?.bend) return this.distance(p, q);
        const { points, stations } = tray.bend;
        return Math.abs(projectOnPath(p, points, stations).station - projectOnPath(q, points, stations).station);
    }

    // The straight runs from p to q along a raceway they both lie on.
    _runAlong(tray, p, q) {
        const corners = tray?.bend
            ? pointsBetweenStations(tray.bend.points, tray.bend.stations, ...[p, q].map(end => projectOnPath(end, tray.bend.points, tray.bend.stations).station))
            : [];
        const stops = [p, ...corners, q];
        return stops.slice(1).map((end, i) => ({ start: stops[i], end, length: this.distance(stops[i], end) }));
    }

    // For each tray, the trays whose bounding boxes come within the joint
    // tolerance, as indexes in tray order. Sweeps along the axis where the trays
    // overlap least instead of comparing every pair. Trays without finite
    // coordinates touch nothing.
    _nearbyTrays(trays) {
        const near = trays.map(() => []);
        const boxes = [];
        trays.forEach((tray, index) => {
            const points = this._racewayPoints(tray).map(point => point.map(Number));
            if (!points.every(point => point.every(Number.isFinite))) return;
            boxes.push({
                index,
                low: [0, 1, 2].map(d => Math.min(...points.map(point => point[d]))),
                high: [0, 1, 2].map(d => Math.max(...points.map(point => point[d])) + JOINT_TOLERANCE)
            });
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
        const ends = tray => [this._racewayPoints(tray)[0], this._racewayPoints(tray).at(-1)];
        const [a, b] = [ends(trayA), ends(trayB)];
        const pairs = [
            ...a.map(end => [end, this._projectOnRaceway(end, trayB)]),
            ...b.map(end => [this._projectOnRaceway(end, trayA), end])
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
        // Two points on one raceway join by the length of raceway between them.
        const alongRaceway = (tray, id1, id2) => this._racewayDistance(tray, graph.nodes[id1].point, graph.nodes[id2].point);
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
            this.warningLog(`${missingDuctbank.length} ductbank segment(s) without conduit_id; ` +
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
            const points = this._racewayPoints(tray);
            addNode(startId, points[0], 'tray_endpoint', tray.tray_id);
            addNode(endId, points.at(-1), 'tray_endpoint', tray.tray_id);
            addEdge(startId, endId, alongRaceway(tray, startId, endId), 'tray', tray.tray_id);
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
                endpoints.forEach(ep => {
                    const proj = this._projectOnRaceway(ep.point, trayB);
                    if (this.distance(ep.point, proj) < JOINT_TOLERANCE) {
                        const projId = `${ep.id}_on_${trayB.tray_id}`;
                        addNode(projId, proj, 'projection', trayA.tray_id, trayB.tray_id);
                        graph.taps.get(trayB.tray_id).push(projId);
                        addEdge(ep.id, projId, 0.1, 'tray_connection', trayB.tray_id);
                        addEdge(projId, startB, alongRaceway(trayB, projId, startB), 'tray', trayB.tray_id);
                        addEdge(projId, endB, alongRaceway(trayB, projId, endB), 'tray', trayB.tray_id);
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
        const trayById = new Map(trays.map(tray => [tray.tray_id, tray]));
        graph.taps.forEach((ids, trayId) => {
            const tray = trayById.get(trayId);
            const origin = ids[0];
            const stations = new Map(ids.map(id => [id, alongRaceway(tray, origin, id)]));
            ids.sort((l, r) => stations.get(l) - stations.get(r));
            for (let i = 1; i < ids.length; i++) {
                if (graph.edges[ids[i - 1]][ids[i]]) continue;
                addEdge(ids[i - 1], ids[i], alongRaceway(tray, ids[i - 1], ids[i]), 'tray', trayId);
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
        this.routeGraph = new RouteGraph(graph, trays, this.trays);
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
        const result = network._searchRoute(startPoint, endPoint, { assigned: true });
        return result.success ? result : { tray_segments: [] };
    }

    // Every assigned raceway at full length, for a cable whose ends have no coordinates.
    _wholeRaceways(ids) {
        const route_segments = ids.flatMap(id => {
            const tray = this.trays.get(id);
            const points = this._racewayPoints(tray);
            return this._runAlong(tray, points[0], points.at(-1))
                .map(run => ({ type: 'tray', ...run, tray_id: id, conduit_id: tray.conduit_id, ductbankTag: tray.ductbankTag }));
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
            if (s.type !== 'field') return;
            const ends = [s.start, s.end].map(point => point.map(value => Number(value).toFixed(6)).join(',')).sort();
            const key = ends.join('|');
            if (this.sharedFieldSegmentKeys.has(key)) return;
            this.sharedFieldSegmentKeys.add(key);
            this.sharedFieldSegments.push({ start: s.start.slice(), end: s.end.slice() });
            this.sharedRuns.add(s.start, s.end);
        });
    }

    // Cost of a field run from p to q: the field multiplier, reduced by the
    // shared multiplier only for the length an earlier cable already runs.
    _fieldCost(p, q) {
        const length = this.manhattanDistance(p, q);
        const shared = this.sharedRuns.routeSharedLength(p, q);
        return (shared ? length - shared * (1 - this.sharedPenalty) : length) * this.fieldPenalty;
    }

    // The key a raceway is stored under for an id typed as text; null when unknown.
    _findRacewayId(text) {
        if (this.trays.has(text)) return text;
        for (const id of this.trays.keys()) if (String(id).trim() === text) return id;
        return null;
    }

    // A manual path is a list of tray ids ("T1 > T2") or of waypoints
    // ("10,0,5; 20,0,5"). Tray ids can be plain numbers or hold spaces, so what
    // the raceways are called decides, not what characters the path holds.
    _readManualPath(path) {
        const known = tokens => tokens.length > 0 && tokens.every(token => this._findRacewayId(token) != null);
        const byArrow = path.split('>').map(token => token.trim()).filter(Boolean);
        const bySpace = path.split(/[>\s]+/).filter(Boolean);
        if (known(byArrow)) return { trayIds: byArrow };
        if (known(bySpace)) return { trayIds: bySpace };
        const waypoints = !path.includes('>') && !/[a-zA-Z]/.test(path) && /[,;]/.test(path);
        if (!waypoints) return { trayIds: path.includes('>') ? byArrow : bySpace };
        return { waypoints: path.split(/\s*;\s*/).filter(Boolean).map(point => point.split(',').map(Number)) };
    }

    _manualRoute(startPoint, endPoint, cableArea, allowedGroup, manualPath, cableCount = 1) {
        const path = manualPath.trim();
        if (!path) return null;
        const failure = (message, error) => ({ success: false, manual: true, manual_raceway: false, message, error });
        const routed = segments => ({
            success: true,
            manual: true,
            manual_raceway: false,
            route_segments: segments,
            tray_segments: CableRoutingSystem.trayIdsFromRouteSegments(segments),
            total_length: segments.reduce((sum, seg) => sum + seg.length, 0),
            field_routed_length: segments.reduce((sum, seg) => sum + (seg.type === 'field' ? seg.length : 0), 0),
            exclusions: [],
        });
        const segments = [];
        const addField = (from, to) => {
            if (this.distance(from, to) > 0) segments.push({ start: from, end: to, length: this.distance(from, to), type: 'field' });
        };
        const { trayIds, waypoints } = this._readManualPath(path);
        if (waypoints) {
            if (waypoints.some(pt => pt.length !== 3 || pt.some(isNaN))) {
                return failure('Invalid waypoint format', { reason: 'invalid_waypoint' });
            }
            const stops = [startPoint.slice(), ...waypoints, endPoint];
            stops.slice(1).forEach((stop, i) => addField(stops[i], stop));
            return routed(segments);
        }

        const pathTrays = [];
        for (const name of trayIds) {
            const tray = this.trays.get(this._findRacewayId(name));
            if (!tray) return failure(`Tray ${name} not found`, { tray_id: name, reason: 'not_found' });
            const segment = tray.ductbankTag ? `Conduit ${tray.conduit_id} in ductbank ${tray.ductbankTag}` : `Tray ${name}`;
            const screened = this._screenRaceway(tray, cableArea, allowedGroup, cableCount, true);
            if (screened) {
                const { filter } = this._rejection(tray, screened, null);
                const reason = screened.reason === 'over_capacity' ? 'over_capacity' : 'not_allowed';
                return failure(`${segment} ${reason === 'over_capacity' ? 'over capacity' : 'not allowed'}`,
                    { tray_id: tray.tray_id, reason, conduit_id: tray.conduit_id, ductbank_tag: tray.ductbankTag, filter });
            }
            pathTrays.push(tray);
        }
        // Follow each tray from where the cable joins it to where it leaves,
        // whichever way the tray was drawn.
        const ends = pathTrays.map(tray => [this._racewayPoints(tray)[0], this._racewayPoints(tray).at(-1)]);
        const joints = [];
        for (let i = 1; i < pathTrays.length; i++) {
            const joint = this._trayJoint(pathTrays[i - 1], pathTrays[i], i > 1 ? joints[i - 2][1] : startPoint);
            if (!joint) return failure(`Tray sequence mismatch at ${trayIds[i]}`, { tray_id: trayIds[i], reason: 'sequence_mismatch' });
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
        addField(startPoint.slice(), enter);
        pathTrays.forEach((tray, i) => {
            const from = i ? joints[i - 1][1] : enter;
            const to = i < last ? joints[i][0] : leave;
            this._runAlong(tray, from, to).forEach(run => segments.push({ ...run, type: 'tray', tray_id: tray.tray_id }));
        });
        addField(leave, endPoint);
        return routed(segments);
    }

    _racewayRoute(startPoint, endPoint, cableArea, allowedGroup, racewayIds, cableId = null, cableCount = 1) {
        if (!Array.isArray(racewayIds) || racewayIds.length === 0) return null;

        const resolvedIds = [];
        const unknownIds = [];
        const exclusions = [];

        for (const id of racewayIds) {
            let trayId = this.trays.has(id) ? id : this._findRacewayId(String(id).trim());
            if (trayId == null) {
                for (const [tId, tray] of this.trays.entries()) {
                    if (tray.conduit_id === id) {
                        trayId = tId;
                        break;
                    }
                }
            }
            if (trayId != null) {
                resolvedIds.push(trayId);
            } else {
                unknownIds.push(id);
                exclusions.push({ id, reason: 'not_found', message: `Rejected ${id}: not found` });
            }
        }

        if (unknownIds.length > 0) this.warningLog(`Unknown raceway IDs: ${unknownIds.join(', ')}`);
        if (resolvedIds.length === 0) {
            return { success: false, manual: true, manual_raceway: true, exclusions, fallback: true };
        }
        for (const id of resolvedIds) {
            const tray = this.trays.get(id);
            const segment = tray.ductbankTag ? `conduit ${tray.conduit_id} in ductbank ${tray.ductbankTag}` : `tray ${id}`;
            const screened = this._screenRaceway(tray, cableArea, allowedGroup, cableCount, true);
            if (screened) {
                const record = this._rejection(tray, screened, cableId);
                exclusions.push(record);
                this.mismatchedRecords.push(record);
                const message = `${segment} ${screened.reason === 'over_capacity' ? 'over capacity' : 'not allowed'}`;
                return { success: false, manual: true, manual_raceway: true, message, exclusions, mismatched_records: this._formatMismatchedRecords() };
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
        const { closed, full } = this._closedRaceways(cableArea, allowedGroup, cableCount, cableId, exclusions);
        if (this.mismatchedRecords.length) this.warningLog('Mismatched raceway segments:', this._formatMismatchedRecords());
        const costs = this._racewayCosts(cableArea, allowedGroup, cableCount);
        const result = this._searchRoute(startPoint, endPoint, { closed, ...costs, exclusions });
        // A cable that runs wholly in the field only because its raceways are full
        // has not been routed: say so, rather than report a field route as a result.
        if (result.success && !result.tray_segments.length && full.length) {
            const reopened = closed.slice();
            full.forEach(k => { reopened[k] = 0; });
            const ideal = this._searchRoute(startPoint, endPoint, { closed: reopened, ...costs });
            const blockers = ideal.success ? ideal.tray_segments.filter(id => full.includes(this.routeGraph.trayIndex.get(id))) : [];
            if (blockers.length) {
                const list = `${blockers.slice(0, 4).join(', ')}${blockers.length > 4 ? ` and ${blockers.length - 4} more` : ''}`;
                return {
                    success: false,
                    manual: false,
                    manual_raceway: false,
                    message: `No raceway has room for this cable: ${list} ${blockers.length === 1 ? 'is' : 'are'} at the fill limit. `
                        + `Outside the raceways it would run ${formatDist(result.total_length)} in the field; to accept that, enter waypoints as its manual path.`,
                    error: { reason: 'no_raceway_space', tray_id: blockers[0] },
                    exclusions,
                    mismatched_records: this._formatMismatchedRecords(),
                };
            }
        }
        return result;
    }

    // Raceways closed to a cable, by index in the route graph, with a screening
    // record for each. `full` lists those closed only because they have no room.
    _closedRaceways(cableArea, allowedGroup, cableCount, cableId, exclusions) {
        const closed = new Uint8Array(this.routeGraph.trays.length);
        const full = [];
        const selected = this._selectDuctbankConduits(cableArea, allowedGroup, cableCount);
        this.trays.forEach(tray => {
            const k = this.routeGraph.trayIndex.get(tray.tray_id);
            const screened = this._screenRaceway(tray, cableArea, allowedGroup, cableCount);
            if (screened) {
                const record = this._rejection(tray, screened, cableId);
                exclusions.push(record);
                this.mismatchedRecords.push(record);
                if (screened.reason === 'over_capacity' && k != null) full.push(k);
            } else {
                // Of parallel conduits in a ductbank, only the chosen one stays open.
                const chosen = tray.corridorKey ? selected.get(tray.corridorKey) : '';
                if (!chosen || chosen === tray.tray_id) return;
            }
            if (k != null) closed[k] = 1;
        });
        return { closed, full };
    }

    // Per-raceway cost multipliers for one cable. The walk between a cable's own
    // tap and the next joint carries no crowding cost, as it never had.
    _racewayCosts(cableArea, allowedGroup, cableCount) {
        const { trays } = this.routeGraph;
        const alongCost = new Float64Array(trays.length).fill(1);
        const tapCost = new Float64Array(trays.length).fill(1);
        trays.forEach((item, k) => {
            const tray = this.trays.get(item.tray_id);
            if (!tray) return;
            const cost = this._racewayCost(tray, allowedGroup, cableArea, cableCount);
            alongCost[k] = cost.along;
            tapCost[k] = cost.tap;
        });
        return { alongCost, tapCost };
    }

    // Shortest route between two points over the raceway graph. For assigned
    // raceways the route must use one, and a conduit is entered at an end.
    _searchRoute(startPoint, endPoint, { closed, alongCost, tapCost, exclusions = [], assigned = false } = {}) {
        const graph = this.routeGraph;
        const every = value => new Float64Array(graph.trays.length).fill(value);
        // A raceway out of a cable end's reach is not a real candidate, so it is not
        // recorded; the nearest is reported only when none is within reach.
        const reach = { start: { found: false, nearest: null }, end: { found: false, nearest: null } };
        const access = (tray, point, whichEnd) => {
            if (assigned && !isOpenTray(tray)) return null;
            const end = reach[whichEnd];
            const tap = this._projectOnRaceway(point, tray);
            const gap = this.manhattanDistance(point, tap);
            if (gap <= this.proximityThreshold) {
                end.found = true;
                return tap;
            }
            if (!end.nearest || gap < end.nearest.gap) end.nearest = { tray, gap };
            return null;
        };
        const path = graph.search(startPoint, endPoint, {
            closed: closed || new Uint8Array(graph.trays.length),
            alongCost: alongCost || every(1),
            tapCost: tapCost || every(1),
            fieldCost: (p, q) => this._fieldCost(p, q),
            fieldRate: this.fieldPenalty * Math.min(1, this.sharedPenalty),
            access,
            distanceAlong: (tray, p, q) => this._racewayDistance(tray, p, q),
            mustUseRaceway: assigned
        });
        Object.entries(reach).forEach(([end, { found, nearest }]) => {
            if (found || !nearest) return;
            const trayId = nearest.tray.tray_id;
            exclusions.push({
                tray_id: trayId,
                reason: `${end}_beyond_proximity`,
                message: `Rejected ${trayId}: ${end} ${formatDist(nearest.gap)} > Max ${formatDist(this.proximityThreshold)} (nearest raceway; none within range)`
            });
        });
        if (!path) return { success: false, error: 'No valid path could be found.', message: 'No valid path could be found.', exclusions };

        const routeSegments = [];

        for (let i = 0; i < path.length - 1; i++) {
            const { edge } = path[i + 1];
            const p1 = path[i].point;
            const p2 = path[i + 1].point;
            const type = edge.type === 'tray_connection' ? 'tray' : edge.type; // Treat connections as trays for segment breakdown
            // A field leg carries the id of the raceway it joins.
            const tray_id = edge.trayId ?? path[i].trayId ?? path[i + 1].trayId;
            const tray = this.trays.get(tray_id);
            const conduit_id = tray?.conduit_id;
            const ductbankTag = tray?.ductbankTag;

            if (edge.type === 'field') {
                let curr = p1.slice();
                if (p2[0] !== curr[0]) {
                    const next = [p2[0], curr[1], curr[2]];
                    routeSegments.push({ type, start: curr, end: next, length: Math.abs(p2[0]-curr[0]), tray_id, conduit_id, ductbankTag });
                    curr = next;
                }
                if (p2[1] !== curr[1]) {
                    const next = [curr[0], p2[1], curr[2]];
                    routeSegments.push({ type, start: curr, end: next, length: Math.abs(p2[1]-curr[1]), tray_id, conduit_id, ductbankTag });
                    curr = next;
                }
                if (p2[2] !== curr[2]) {
                    const next = [curr[0], curr[1], p2[2]];
                    routeSegments.push({ type, start: curr, end: next, length: Math.abs(p2[2]-curr[2]), tray_id, conduit_id, ductbankTag });
                    curr = next;
                }
            } else {
                (edge.type === 'tray' ? this._runAlong(tray, p1, p2) : [{ start: p1, end: p2, length: this.distance(p1, p2) }])
                    .forEach(run => routeSegments.push({ type, ...run, tray_id, conduit_id, ductbankTag }));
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

