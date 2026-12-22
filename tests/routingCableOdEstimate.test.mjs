/**
 * A multi-conductor cable with a blank Cable OD was routed as one conductor
 * (3/C 4/0 AWG: 0.61 in) without saying so. The OD is now estimated from the
 * conductor count, and the readiness panel names it as an estimate.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bundleFactor } from '../src/routing/cableOdEstimate.mjs';
import { mergeCanonicalCableRoutes } from '../src/routing/canonicalCableRouteMerge.mjs';
import { normalizeCableSchedule } from '../src/routing/routingProjectAdapter.mjs';
import { buildRoutingReadiness } from '../src/routing/routingReadinessModel.mjs';

const properties = JSON.parse(readFileSync(new URL('../data/conductor_properties.json', import.meta.url), 'utf8'));
const normalize = row => normalizeCableSchedule([{ tag: 'P-1', start_x: 0, start_y: 0, start_z: 0, end_x: 1, end_y: 0, end_z: 0, ...row }], properties)[0];
const near = (actual, expected, tolerance = 0.001) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const odWarnings = cableList => buildRoutingReadiness({ cableList }).warnings.filter(text => /no Cable OD/.test(text));

describe('blank cable OD', () => {
    it('sizes a 3/C 4/0 cable as a bundle of three cores plus jacket', () => {
        // 4/0 AWG = 211,600 cmil: bare sqrt(211600) / 1000 = 0.460 in; insulation 0.075 in; core 0.610 in.
        // Three circles: x 2.155 = 1.3146 in; typical 0.080 in jacket: 1.3146 + 0.160 = 1.4746 in.
        const cable = normalize({ conductors: 3, conductor_size: '4/0 AWG' });
        near(cable.diameter, 1.4746);
        assert.equal(cable.diameter_estimate.value, cable.diameter);
        near(normalize({ conductors: '3/C', conductor_size: '4/0 AWG' }).diameter, 1.4746);
        // An entered 0.06 in jacket replaces the typical one: 1.3146 + 0.12.
        near(normalize({ conductors: 3, conductor_size: '4/0 AWG', shielding_jacket: '0.06' }).diameter, 1.4346);
        // Four cores: x 2.414 = 1.4725 + 0.160.
        near(normalize({ conductors: 4, conductor_size: '4/0 AWG' }).diameter, 1.6325);
    });

    it('leaves a single conductor and an entered OD as they were', () => {
        near(normalize({ conductors: 1, conductor_size: '4/0 AWG' }).diameter, 0.61);
        for (const field of ['diameter', 'cable_od', 'OD', 'od']) {
            const cable = normalize({ conductors: 3, conductor_size: '4/0 AWG', [field]: '1.55' });
            assert.equal(cable.diameter, 1.55);
            assert.equal('diameter_estimate' in cable, false);
        }
        assert.equal(normalize({ conductors: 3, conductor_size: '4/0 AWG', diameter: '', cable_od: 1.55 }).diameter, 1.55);
    });

    it('packs any number of cores at least as wide as their own area', () => {
        for (let n = 1; n <= 200; n += 1) {
            assert.ok(bundleFactor(n) >= Math.sqrt(n), `${n} cores`);
            assert.ok(bundleFactor(n + 1) >= bundleFactor(n), `${n} to ${n + 1} cores`);
        }
    });

    it('says in the readiness panel that the OD is an estimate, until one is entered', () => {
        const cable = normalize({ conductors: 3, conductor_size: '4/0 AWG' });
        assert.deepEqual(odWarnings([cable]), ["1 cable(s) have no Cable OD, so fill uses an OD estimated from conductor size and count (P-1: 1.47 in). Enter the manufacturer's OD in the Cable Schedule."]);
        assert.match(odWarnings([normalize({ conductors: 3, conductor_size: '999 AWG' })])[0], /conductor size not recognized/);
        assert.match(odWarnings([normalize({ conductor_size: '4/0 AWG' })])[0], /0\.61 in, conductor count blank, 1 assumed/);
        assert.deepEqual(odWarnings([{ ...cable, diameter: 1.55 }]), []);
        assert.deepEqual(odWarnings([normalize({ conductors: 3, conductor_size: '4/0 AWG', diameter: 1.55 })]), []);
    });

    it('does not write the estimate to the Cable Schedule as an entered OD', () => {
        const cable = normalize({ conductors: 3, conductor_size: '4/0 AWG' });
        const [added] = mergeCanonicalCableRoutes([], [cable], { originalCables: [] });
        assert.equal(added.tag, 'P-1');
        assert.equal('diameter' in added, false);
        assert.equal('diameter_estimate' in added, false);
        assert.equal(mergeCanonicalCableRoutes([], [{ ...cable, diameter: 1.55 }], { originalCables: [] })[0].diameter, 1.55);
    });
});
