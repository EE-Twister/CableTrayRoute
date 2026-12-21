/**
 * _isSharedSegment looks shared field segments up in a spatial index instead
 * of scanning every recorded segment. It must answer exactly what the linear
 * scan over sharedFieldSegments answers, including at the tolerance edges,
 * at index cell boundaries, for diagonal and zero-length segments, and for
 * non-finite coordinates.
 */
import { describe, it } from 'node:test';
import assert from 'assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { CableRoutingSystem as ModuleRouter } from '../src/routing/cableRoutingSystem.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const workerCode = readFileSync(join(__dirname, '..', 'routeWorker.js'), 'utf8');
const WorkerRouter = new Function('self', `${workerCode}\nreturn CableRoutingSystem;`)({ postMessage: () => {} });

function rng(seed) {
    let state = seed >>> 0;
    return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const linearScan = (system, seg, tol) => system.sharedFieldSegments
    .some(existing => Boolean(system._segmentsOverlap(seg, existing, tol)));

// Coordinates clustered on a few lines, near 1 ft cell edges and at exact tolerance offsets.
function coordinate(random, anchors) {
    const anchor = anchors[Math.floor(random() * anchors.length)];
    const offsets = [0, 0.1, -0.1, 0.1 + 1e-12, -0.1 - 1e-12, 0.1 - 1e-12, 0.2, -0.2, 0.05, 0.5, 1, -1, 3];
    const pick = random();
    if (pick < 0.6) return anchor + offsets[Math.floor(random() * offsets.length)];
    if (pick < 0.8) return Math.floor(anchor) + [0, 0.9999999999, 1e-10, 0.95, 0.05][Math.floor(random() * 5)];
    return anchor + (random() - 0.5) * 4;
}

function segment(random, anchors) {
    const start = [coordinate(random, anchors), coordinate(random, anchors), coordinate(random, anchors)];
    const end = start.slice();
    const kind = random();
    if (kind < 0.75) {
        const axis = Math.floor(random() * 3);
        end[axis] = start[axis] + (random() - 0.5) * 30;
    } else if (kind < 0.95) {
        end[0] += (random() - 0.5) * 20;
        end[1] += (random() - 0.5) * 20;
    }
    return { start, end };
}

const anchors = [-20.3, -1, 0, 0.95, 1, 7.5, 40, 100, 100.05, 1234.5];

for (const [name, Router] of [['module', ModuleRouter], ['worker', WorkerRouter]]) {
    describe(`${name} router shared segment index`, () => {
        it('matches the linear scan for random segments and tolerances', () => {
            const random = rng(name === 'module' ? 11 : 29);
            const system = new Router({});
            const stored = Array.from({ length: 1500 }, () => ({ type: 'field', ...segment(random, anchors) }));
            system.recordSharedFieldSegments(stored);
            let checked = 0;
            let shared = 0;
            for (const tol of [0.1, 0, 0.5, 3, 12]) {
                for (let k = 0; k < 2500; k++) {
                    const query = random() < 0.5
                        ? segment(random, anchors)
                        : (() => {
                            // Perturb a stored segment so many queries land at the tolerance edge.
                            const base = stored[Math.floor(random() * stored.length)];
                            const q = { start: base.start.slice(), end: base.end.slice() };
                            const axis = Math.floor(random() * 3);
                            const delta = [tol, -tol, tol + 1e-9, -tol - 1e-9, tol / 2][Math.floor(random() * 5)];
                            q.start[axis] += delta;
                            if (random() < 0.5) q.end[axis] += delta;
                            return q;
                        })();
                    const expected = linearScan(system, query, tol);
                    assert.equal(system._isSharedSegment(query, tol), expected, JSON.stringify({ query, tol }));
                    checked += 1;
                    if (expected) shared += 1;
                }
            }
            assert.ok(shared > checked * 0.1 && shared < checked * 0.9, `mix of hits and misses (${shared}/${checked})`);
        });

        it('checks only the segments near the query', () => {
            const system = new Router({});
            const stored = [];
            for (let i = 0; i < 40; i++) {
                for (let j = 0; j < 50; j++) stored.push({ type: 'field', start: [0, i * 5, j * 3], end: [20, i * 5, j * 3] });
            }
            system.recordSharedFieldSegments(stored);
            let calls = 0;
            const overlap = system._segmentsOverlap.bind(system);
            system._segmentsOverlap = (a, b, tol) => { calls += 1; return overlap(a, b, tol); };
            assert.equal(system._isSharedSegment({ start: [5, 50.05, 30], end: [9, 50.05, 30] }), true);
            assert.equal(system._isSharedSegment({ start: [5, 52, 30], end: [9, 52, 30] }), false);
            assert.ok(calls <= 4, `${calls} overlap checks for ${stored.length} recorded segments`);
        });

        it('uses the default tolerance and handles non-finite and invalid inputs like the scan', () => {
            const system = new Router({});
            system.recordSharedFieldSegments([
                { type: 'field', start: [0, 0, 0], end: [10, 0, 0] },
                { type: 'field', start: [5, 5, 0], end: [5, 15, 0] },
                { type: 'tray', start: [0, 50, 0], end: [10, 50, 0] }
            ]);
            const cases = [
                { start: [2, 0.1, 0], end: [8, 0.1, 0] },
                { start: [2, 0.1000001, 0], end: [8, 0.1000001, 0] },
                { start: [10.1, 0, 0], end: [12, 0, 0] },
                { start: [10.2, 0, 0], end: [12, 0, 0] },
                { start: [0, 50, 0], end: [10, 50, 0] },
                { start: [5, 10, 0], end: [5, 10, 0] },
                { start: [NaN, 0, 0], end: [3, 0, 0] },
                { start: [1, NaN, 0], end: [3, NaN, 0] },
                { start: [1, Infinity, 0], end: [3, 0, 0] }
            ];
            for (const query of cases) {
                assert.equal(system._isSharedSegment(query), linearScan(system, query, 0.1), JSON.stringify(query));
                for (const tol of [-1, NaN, Infinity]) {
                    assert.equal(system._isSharedSegment(query, tol), linearScan(system, query, tol), JSON.stringify({ query, tol }));
                }
            }

            system.recordSharedFieldSegments([{ type: 'field', start: [0, NaN, NaN], end: [4, 0, 0] }]);
            const anywhere = { start: [1, -40, 9], end: [3, -40, 9] };
            assert.equal(linearScan(system, anywhere, 0.1), true, 'fixture: a NaN constant matches in the scan');
            assert.equal(system._isSharedSegment(anywhere), true);
        });
    });
}
