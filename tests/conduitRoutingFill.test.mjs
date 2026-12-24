/**
 * The router took a conduit's diameter squared as its area, 27% (4/pi) too much,
 * and applied one percentage whatever the cable count. It now uses the inside
 * area and NEC Chapter 9 Table 1: 53% for one cable, 31% for two, 40% for more.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CONDUIT_INTERNAL_AREA_IN2, conduitFillLimit } from '../analysis/conduitFill.mjs';
import { CableRoutingSystem } from '../src/routing/cableRoutingSystem.mjs';
import { sendToRouter as send } from './helpers/batchRoute.mjs';
import { buildRoutingRacewayData } from '../src/routing/routingProjectAdapter.mjs';
import * as capacity from '../src/routing/racewayCapacity.mjs';

const near = (actual, expected, tolerance = 0.005) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

const emt4 = () => buildRoutingRacewayData({
    conduitSpecs: CONDUIT_INTERNAL_AREA_IN2,
    conduitData: [{ conduit_id: 'C1', type: 'EMT', trade_size: '4', start_x: 0, start_y: 0, start_z: 0, end_x: 100, end_y: 0, end_z: 0 }]
}).trayData;
const cables = (count, diameter, extra = {}) => Array.from({ length: count }, (_, i) => ({
    name: `P-${i + 1}`, diameter, start: [0, 1, 0], end: [100, 1, 0], allowed_cable_group: '', ...extra
}));
const route = (cableList, fillLimit = 0.4) => send({ type: 'start', trays: emt4(), options: { fillLimit, proximityThreshold: 72 }, cables: cableList })
    .find(message => message.type === 'done');
const inConduit = done => done.results.filter(result => result.success && result.tray_segments.includes('C1')).length;

describe('conduit fill in the batch router', () => {
    it('places seven of twelve 1.0 in cables in a 4 in EMT', () => {
        // Table 4: 4 in EMT = 14.753 in². 40% = 5.901 in². A 1.0 in cable = 0.7854 in²;
        // 7 x 0.7854 = 5.498 (93.2% of the limit), 8 x 0.7854 = 6.283 is over.
        const done = route(cables(12, 1));
        assert.equal(inConduit(done), 7);
        near(done.utilization.C1.max_fill, 5.901);
        near(done.utilization.C1.utilization_percentage, 93.2, 0.05);
    });

    it('allows 53% for one cable and 31% for two', () => {
        // One 3.0 in cable: 7.069 / 14.753 = 47.9%, over 40% and under 53%.
        const one = route(cables(1, 3));
        assert.equal(inConduit(one), 1);
        near(one.utilization.C1.max_fill, 14.753 * 0.53);
        // Two 2.0 in cables: 6.283 / 14.753 = 42.6%, over 31% (4.573 in²).
        assert.equal(inConduit(route(cables(2, 2))), 1);
        // Two 1.70 in cables: 4.540 in² = 30.8%.
        const two = route(cables(2, 1.7));
        assert.equal(inConduit(two), 2);
        near(two.utilization.C1.max_fill, 14.753 * 0.31);
    });

    it('counts parallel sets as separate cables', () => {
        // A two-set run of 2.0 in cable is two cables: 42.6% against 31%.
        assert.equal(inConduit(route(cables(1, 2, { parallel_count: 2 }))), 0);
        // Three sets of 1.5 in: 5.301 / 14.753 = 35.9% against 40%.
        assert.equal(inConduit(route(cables(1, 1.5, { parallel_count: 3 }))), 1);
    });

    it('never raises Table 1 with the planning limit, and lowers it in proportion below 40%', () => {
        assert.equal(inConduit(route(cables(12, 1), 0.7)), 7);
        // 20% setting: half of Table 1. 20% x 14.753 = 2.951 in² = 3 cables of 0.7854.
        const low = route(cables(12, 1), 0.2);
        assert.equal(inConduit(low), 3);
        near(low.utilization.C1.max_fill, 2.951);
    });

    it('names the cable count when an assigned conduit is over the limit', () => {
        const done = route(cables(2, 2, { raceway_ids: ['C1'] }));
        assert.equal(done.results[1].success, false);
        assert.equal(done.results[1].exclusions[0].message, 'Rejected C1: 42.6% of conduit area > Max 31% for 2 cables');
    });

    it('counts locked cables, and recounts from the routes for a rebalance', () => {
        const first = route(cables(1, 2));
        const locked = { ...cables(1, 2)[0], locked: true, route_segments: first.results[0].route_segments };
        const list = [locked, { ...cables(1, 2)[0], name: 'P-2' }];
        assert.equal(inConduit(route(list)), 1, 'the second cable makes two, over 31%');

        const nine = cables(9, 1);
        const segments = [{ type: 'tray', tray_id: 'C1', start: [0, 0, 0], end: [100, 0, 0], length: 100 }];
        // A result saved before this fix: 9 cables, 7.069 in², no cable count.
        const outcome = send({
            type: 'rebalance',
            trays: [{ ...emt4()[0], slotFills: [9 * Math.PI / 4] }],
            options: { fillLimit: 0.4, proximityThreshold: 72 },
            routes: nine.map((cable, index) => ({ ...cable, index, routed: true, route_segments: segments, tray_segments: ['C1'] }))
        }).find(message => message.type === 'rebalanced');
        // Seven fit and there is no other raceway, so the cables stay and it is reported as still overfilled.
        assert.deepEqual(outcome.overfilled, ['C1']);
        assert.deepEqual(outcome.stillOverfilled, ['C1']);
        assert.equal(outcome.rerouted.length, 0);
        assert.match(outcome.failed[0].error, /^No raceway has room for this cable: C1 is at the fill limit/);
        near(outcome.utilization.C1.current_fill, 9 * Math.PI / 4);
    });

    it('plans a tray to its NEC 392.22 area, or to the share of its section where that is less', () => {
        const tray = extra => ({ tray_id: 'T1', width: 12, height: 4, raceway_type: 'tray', ...extra });
        const cases = [
            [tray(), 0.4, 14], // 19.2 in² at 40%; Table 392.22(A)(1) allows 14.0 in²
            [tray({ tray_type: 'Solid Bottom (40 % fill)' }), 0.4, 11],
            [tray(), 0.2, 9.6], // a lower limit still counts
            [tray({ height: 2 }), 0.4, 9.6], // a shallow tray
            [tray({ width: 6, tray_type: 'Ventilated Channel' }), 0.4, 3.8], // Table 392.22(A)(5), more than one cable
            [tray({ width: 14 }), 0.7, 14], // no row for 14 in: the 12 in one
            [tray({ num_slots: 2 }), 0.4, 14],
        ];
        for (const [row, limit, expected] of cases) {
            near(capacity.racewayPlanningCapacity(row, limit), expected, 1e-9);
            const system = new CableRoutingSystem({ fillLimit: limit });
            system.addTraySegment(row);
            near(system.getTrayUtilization().T1.max_fill, expected, 1e-9);
        }
        near(capacity.racewayPlanningCapacity(tray(), 0.4, false), 19.2, 1e-9);
        const whatIf = new CableRoutingSystem({ fillLimit: 0.4, necTrayLimit: false });
        whatIf.addTraySegment(tray());
        near(whatIf.trays.get('T1').maxFill, 19.2, 1e-9);
    });

    it('names the allowance that turned a cable away', () => {
        const refused = options => {
            const system = new CableRoutingSystem({ fillLimit: 0.4, ...options });
            system.addTraySegment({ tray_id: 'T1', width: 12, height: 4, raceway_type: 'tray', current_fill: 13 });
            return system._screenRaceway(system.trays.get('T1'), 8, '', 1).message;
        };
        assert.equal(refused(), 'Rejected T1: it would hold 150.0% of its NEC 392.22 allowance');
        assert.equal(refused({ necTrayLimit: false }), 'Rejected T1: it would hold 109.4% of the 40% limit on its cross-section');
    });
});

describe('conduit capacity', () => {
    it('use the Conduit Fill page limits in the router and the page tables', () => {
        for (const count of [1, 2, 3, 4, 50]) {
            assert.equal(capacity.conduitFillFraction(count), conduitFillLimit(count));
        }
        const [conduit] = emt4();
        for (const fillLimit of [0.2, 0.4, 0.7]) {
            const system = new CableRoutingSystem({ fillLimit });
            system.addTraySegment(conduit);
            near(system.getTrayUtilization().C1.max_fill, capacity.racewayPlanningCapacity(conduit, fillLimit), 1e-9);
            system.updateTrayFill(['C1'], 1, '');
            near(system.getTrayUtilization().C1.max_fill, 14.753 * 0.53 * Math.min(1, fillLimit / 0.4), 1e-9);
        }
    });
});
