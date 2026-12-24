/**
 * Cable groups in the router. Names were compared letter for letter, so a
 * "power" cable refused a "Power" tray and ran 200 ft in the field; a cable
 * without a group went into the first labeled slot; and a second slot for the
 * same group was ignored once the first was full.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runDRC } from '../analysis/designRuleChecker.mjs';
import { resolveCableCompartment } from '../analysis/trayFill.mjs';
import { getRacewayGroupWarnings } from '../src/routing/routingReadinessModel.mjs';
import { routeBatch } from './helpers/batchRoute.mjs';

const tray = (id, y, extra = {}) => ({
    tray_id: id, start_x: 0, start_y: y, start_z: 0, end_x: 200, end_y: y, end_z: 0,
    width: 12, height: 4, num_slots: 1, current_fill: 0, allowed_cable_group: '', raceway_type: 'tray', ...extra
});
const cable = (name, group, extra = {}) => ({ name, diameter: 1, allowed_cable_group: group, start: [0, 0, 0], end: [200, 0, 0], ...extra });
const fills = (done, id) => done.finalTrays.find(item => item.tray_id === id).slotFills.map(value => Math.round(value / (Math.PI / 4)));

describe('cable groups in the router', () => {
    it('match whatever their case and spacing', () => {
        const [result] = routeBatch([tray('T1', 0, { allowed_cable_group: 'Power' })], [cable('C1', ' power')]).results;
        assert.deepEqual(result.tray_segments, ['T1']);
        assert.equal(result.field_routed_length, 0);
        const manual = routeBatch([tray('T1', 0, { allowed_cable_group: 'Power' })], [cable('C1', 'POWER', { manual_path: 'T1' })]).results[0];
        assert.equal(manual.success, true);
        assert.deepEqual(getRacewayGroupWarnings([{ allowed_cable_group: 'Power' }], [{ allowed_cable_group: 'power ' }, { allowed_cable_group: 'Data' }]), ['Data']);
    });

    it('use every slot labeled for the group before giving up on the tray', () => {
        // 12 x 4 in tray, 14.0 in² by NEC Table 392.22(A)(1), 4.67 in² for each of three slots: five 1 in cables (0.785 in²) a slot.
        const slots = { num_slots: 3, slot_groups: { 0: 'Power', 1: 'Control', 2: 'POWER' } };
        const done = routeBatch([tray('T1', 0, slots)], Array.from({ length: 10 }, (_, i) => cable(`C${i}`, 'power')));
        assert.deepEqual(fills(done, 'T1'), [5, 0, 5]);
        assert.ok(done.results.every(result => result.tray_segments.includes('T1')));
    });

    it('put a cable without a group in an unlabeled slot, never in a labeled one', () => {
        const done = routeBatch([tray('T1', 0, { num_slots: 2, slot_groups: { 0: 'Power' } })], [cable('C1', '')]);
        assert.deepEqual(fills(done, 'T1'), [0, 1]);
        const none = routeBatch([tray('T1', 0, { num_slots: 2, slot_groups: { 0: 'Power', 1: 'Control' } })], [cable('C1', '')]).results[0];
        assert.deepEqual(none.exclusions.map(item => [item.reason, item.message]), [['group_mismatch', 'Rejected T1: no slot for a cable without a group']]);
        // Assigning it to the tray is the user's own choice.
        const assigned = routeBatch([tray('T1', 0, { num_slots: 2, slot_groups: { 0: 'Power', 1: 'Control' } })], [cable('C1', '', { raceway_ids: ['T1'] })]);
        assert.equal(assigned.results[0].success, true);
        assert.deepEqual(fills(assigned, 'T1'), [1, 0]);
    });

    it('take separate unlabeled trays when there are two, and say when one tray holds both', () => {
        const pair = [cable('P1', 'Power', { diameter: 1.2 }), cable('S1', 'Control')];
        const apart = routeBatch([tray('T1', 0), tray('T2', 2)], pair);
        assert.deepEqual(apart.results.map(result => [...result.tray_segments]), [['T1'], ['T2']]);
        assert.ok(apart.finalTrays.every(item => !item.mixedGroups));
        const together = routeBatch([tray('T1', 0)], pair);
        assert.deepEqual(together.results.map(result => [...result.tray_segments]), [['T1'], ['T1']]);
        assert.deepEqual(together.finalTrays[0].mixedGroups, ['CONTROL', 'POWER']);
    });

    it('agree with the Design Rule Checker and the Tray Fill page', () => {
        const check = (trays, cables) => runDRC({ trays, cables, trayCableMap: new Map([['T1', cables]]) }).findings.filter(item => item.ruleId === 'DRC-02');
        const rows = (...groups) => groups.map((group, i) => ({ name: `C${i}`, tag: `C${i}`, allowed_cable_group: group }));
        assert.equal(check([{ tray_id: 'T1', inside_width: 12, tray_depth: 4 }], rows('Power', 'power ')).length, 0);
        assert.equal(check([{ tray_id: 'T1', inside_width: 12, tray_depth: 4 }], rows('Power', 'Control')).length, 1);
        const slotted = { tray_id: 'T1', inside_width: 12, tray_depth: 4, num_slots: 3, slot_groups: '{"0":"Power","1":"Control","2":"Power"}' };
        assert.equal(check([slotted], rows('power', 'CONTROL')).length, 0, 'two slots for one group are still separate from the other');
        assert.equal(resolveCableCompartment({ allowed_cable_group: 'CONTROL' }, 2, new Map([[0, 'Power'], [1, 'Control']])), 1);
    });
});
