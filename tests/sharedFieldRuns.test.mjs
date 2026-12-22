/**
 * Field runs that cables share: the discount index against a plain scan of every
 * recorded run, the discount on an L-shaped run, and the shared-route report.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CableRoutingSystem } from '../src/routing/cableRoutingSystem.mjs';
import { SharedFieldRunIndex, findSharedFieldRuns } from '../src/routing/sharedFieldRuns.mjs';
import { routeBatch } from './helpers/batchRoute.mjs';

const field = (start, end) => ({ type: 'field', start, end });
const route = (label, segments, allowed_cable_group = '') => ({ label, segments, allowed_cable_group });

function rng(seed) {
    let state = seed;
    return () => ((state = (state * 16807) % 2147483647) / 2147483647);
}

describe('shared field run index', () => {
    it('gives the covered length a scan of every recorded run gives', () => {
        const random = rng(11);
        // Lines near 1 ft cell edges and at the 0.1 ft tolerance, on both sides of zero.
        const lines = [-20.3, -1, -0.05, 0, 0.05, 0.95, 1, 7.5, 7.61, 40, 100, 100.05];
        const pick = list => list[Math.floor(random() * list.length)];
        const run = () => {
            const start = [pick(lines), pick(lines), pick(lines)];
            const end = start.slice();
            const axis = Math.floor(random() * 3);
            end[axis] = start[axis] + Math.round((random() - 0.5) * 60) / 2;
            return [start, end, axis];
        };
        const recorded = Array.from({ length: 600 }, run);
        const index = new SharedFieldRunIndex();
        recorded.forEach(([start, end]) => index.add(start, end));
        let shared = 0;
        for (let k = 0; k < 1500; k++) {
            const [start, end, axis] = run();
            const others = [0, 1, 2].filter(d => d !== axis);
            const low = Math.min(start[axis], end[axis]);
            const high = Math.max(start[axis], end[axis]);
            // Half-foot steps: every coordinate is an anchor plus a multiple of 0.5, so sample midpoints between all ends.
            const near = recorded.filter(([s, e, a]) => a === axis && s[a] !== e[a] && others.every(d => Math.abs(s[d] - start[d]) <= 0.1));
            const cuts = [low, high, ...near.flatMap(([s, e]) => [s[axis], e[axis]])].filter(v => v >= low && v <= high).sort((a, b) => a - b);
            const expected = cuts.slice(1).reduce((sum, cut, i) => {
                const mid = (cut + cuts[i]) / 2;
                const covered = near.some(([s, e]) => mid > Math.min(s[axis], e[axis]) && mid < Math.max(s[axis], e[axis]));
                return sum + (covered ? cut - cuts[i] : 0);
            }, 0);
            assert.ok(Math.abs(index.routeSharedLength(start, end) - expected) < 1e-9);
            if (expected) shared += 1;
        }
        assert.ok(shared > 150 && shared < 1350, `mix of shared and separate runs (${shared})`);
    });

    it('discounts only the part of an L-shaped run that is shared', () => {
        const system = new CableRoutingSystem({ fieldPenalty: 3, sharedPenalty: 0.5 });
        system.recordSharedFieldSegments([field([0, 0, 0], [40, 0, 0])]);
        // (0,0) to (100,50) runs 100 ft along x, then 50 ft along y. An earlier cable
        // covers the first 40 ft: 3 x (110 + 40 x 0.5) = 390, not half of 3 x 150 = 225.
        assert.equal(system._fieldCost([0, 0, 0], [100, 50, 0]), 390);
        assert.equal(system._fieldCost([0, 0, 0], [40, 0, 0]), 60);
        // The other way round the run turns at (0,50), clear of the earlier cable.
        assert.equal(system._fieldCost([100, 50, 0], [0, 0, 0]), 450);
    });

    it('ignores diagonal waypoint runs and unreadable points', () => {
        const index = new SharedFieldRunIndex();
        index.add([0, 0, 0], [10, 10, 0]);
        index.add([0, NaN, 0], [10, NaN, 0]);
        assert.equal(index.routeSharedLength([0, 0, 0], [10, 0, 0]), 0);
    });
});

describe('shared field route report', () => {
    it('needs the runs to overlap, not only to line up', () => {
        // x 0 to 10 and x 15 to 20 were reported as one route from 15 back to 10.
        assert.deepEqual(findSharedFieldRuns([route('A', [field([0, 0, 0], [10, 0, 0])]), route('B', [field([15, 0, 0], [20, 0, 0])])], 6), []);
        // End to end is not side by side either.
        assert.deepEqual(findSharedFieldRuns([route('A', [field([0, 0, 0], [10, 0, 0])]), route('B', [field([10, 0, 0], [20, 0, 0])])], 6), []);
        const [found, ...rest] = findSharedFieldRuns([
            route('A', [field([0, 0, 0], [10, 0, 0])]),
            route('B', [field([20, 5, 0], [4, 5, 0])]),
            route('C', [field([0, 7, 0], [10, 7, 0])])
        ], 6);
        assert.deepEqual([found.start, found.end, found.cables], [[4, 0, 0], [10, 0, 0], ['A', 'B']]);
        // B and C are 2 ft apart; A and C are 7 ft apart, over the 6 ft limit.
        assert.deepEqual(rest.map(item => item.cables), [['B', 'C']]);
    });

    it('keeps cable groups apart whatever their case', () => {
        const run = [field([0, 0, 0], [10, 0, 0])];
        const shared = findSharedFieldRuns([route('A', run, 'Power'), route('B', run, 'power '), route('C', run, 'Control'), route('D', run)], 6);
        assert.deepEqual(shared.map(item => item.cables), [['A', 'B']]);
        assert.equal(shared[0].allowed_cable_group, 'Power');
    });

    it('matches a comparison of every pair', () => {
        const random = rng(5);
        const step = n => Math.floor(random() * n);
        const routes = Array.from({ length: 120 }, (_, i) => route(`C${i}`, Array.from({ length: 3 }, () => {
            const start = [step(6) * 4, step(6) * 4, step(2) * 5];
            const end = start.slice();
            end[step(3)] += step(9) * 3 - 12;
            return field(start, end);
        }), ['P', 'I'][step(2)]));
        const expected = new Map();
        const axisOf = ({ start, end }) => [0, 1, 2].find(d => start[d] !== end[d]);
        routes.forEach((a, i) => routes.slice(i + 1).forEach(b => {
            if (a.allowed_cable_group !== b.allowed_cable_group) return;
            a.segments.forEach(p => b.segments.forEach(q => {
                const axis = axisOf(p);
                if (axis === undefined || axisOf(q) !== axis || [0, 1, 2].some(d => d !== axis && Math.abs(p.start[d] - q.start[d]) > 6)) return;
                const low = Math.max(Math.min(p.start[axis], p.end[axis]), Math.min(q.start[axis], q.end[axis]));
                const high = Math.min(Math.max(p.start[axis], p.end[axis]), Math.max(q.start[axis], q.end[axis]));
                if (high - low <= 0.1) return;
                [a.label, b.label].forEach(name => expected.set(name, (expected.get(name) || new Set()).add([a.label, b.label].find(other => other !== name))));
            }));
        }));
        const actual = new Map();
        findSharedFieldRuns(routes, 6).forEach(({ cables, start, end }) => {
            assert.ok(start.every((v, d) => v <= end[d]), 'drawn forwards');
            cables.forEach(name => cables.forEach(other => { if (other !== name) actual.set(name, (actual.get(name) || new Set()).add(other)); }));
        });
        // Every pair that shares a run appears together.
        expected.forEach((others, name) => others.forEach(other => assert.ok(actual.get(name)?.has(other), `${name} with ${other}`)));
    });

    it('sizes a shared route for every parallel cable', () => {
        const ends = { start: [0, 0, 0], end: [50, 0, 0], diameter: 1, allowed_cable_group: '' };
        const far = { tray_id: 'T', start_x: 500, start_y: 500, start_z: 0, end_x: 600, end_y: 500, end_z: 0, width: 12, height: 4 };
        const [shared] = routeBatch([far], [{ ...ends, name: 'A', parallel_count: 3 }, { ...ends, name: 'B' }]).sharedRoutes;
        // Three 1 in cables and one: 4 x pi/4 = 3.142 in².
        assert.ok(Math.abs(shared.total_area - Math.PI) < 1e-9);
    });

    it('reports 5,000 routes in seconds, not the 80 s of comparing every pair', () => {
        const random = rng(3);
        const routes = Array.from({ length: 5000 }, (_, i) => {
            const [x, y] = [Math.round(random() * 600), Math.round(random() * 600)];
            return route(`C${i}`, [field([x, y, 0], [x + 20, y, 0]), field([x + 20, y, 0], [x + 20, y + 15, 0])]);
        });
        const startedAt = performance.now();
        assert.ok(findSharedFieldRuns(routes, 6).length > 100);
        assert.ok(performance.now() - startedAt < 15000);
    });
});
