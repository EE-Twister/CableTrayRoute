import assert from 'node:assert/strict';
import { designLimits, voltageDropLimits } from '../analysis/designLimits.mjs';
import { runVoltageDropStudy } from '../analysis/voltageDropStudy.mjs';
import { buildSizingRequest } from '../src/one-line/cableChooserModel.mjs';
import { runProjectDesignRules } from '../analysis/projectDesignRules.mjs';

const basis = (group, values) => ({ [group]: values });

// A saved criterion says where it comes from; the built-in one says it is a default.
const none = designLimits(null);
assert.deepEqual([none.voltageDropLimitPct.value, none.voltageDropLimitPct.state], [3, 'default']);
assert.deepEqual([none.fillLimitPct.value, none.fillLimitPct.state], [40, 'default']);
assert.deepEqual([none.supportSpacingFt.value, none.supportSpacingFt.state], [10, 'default']);
assert.equal(designLimits(basis('routingDefaults', { supportSpacingFt: 8 })).supportSpacingFt.value, 8);
assert.equal(designLimits(basis('routingDefaults', { supportSpacingFt: 90 })).supportSpacingFt.value, 40, 'no further apart than the boxes of the pages allow');
const own = designLimits(basis('sizingDefaults', { voltageDropLimitPct: 2 }));
assert.deepEqual([own.voltageDropLimitPct.value, own.voltageDropLimitPct.state, own.voltageDropLimitPct.source], [2, 'project', 'Design basis']);
assert.equal(own.fillLimitPct.state, 'default', 'one criterion set does not make the others the user’s');

// 5% for feeder and branch together stands unless the project allows more in one circuit.
assert.deepEqual(voltageDropLimits(null), { feeder: 3, branch: 3, combined: 5, source: 'default' });
assert.deepEqual(voltageDropLimits(basis('sizingDefaults', { voltageDropLimitPct: 2 })), { feeder: 2, branch: 2, combined: 5, source: 'project' });
assert.equal(voltageDropLimits(basis('sizingDefaults', { voltageDropLimitPct: 6 })).combined, 6);

// A cable that passes at 3% fails at a limit below its own drop.
const cable = { name: 'F-1', from_tag: 'A', to_tag: 'B', conductor_size: '#2 AWG', conductor_material: 'Copper', conductors: 3, phases: 'A,B,C', operating_voltage: 480, est_load: 90, length: 300, circuit_type: 'Feeder', cable_type: 'Power' };
const at3 = runVoltageDropStudy([cable]).results[0];
assert.equal(at3.status, 'pass');
const limit = Number((at3.dropPct / 2).toFixed(2));
const strict = runVoltageDropStudy([cable], { limits: voltageDropLimits(basis('sizingDefaults', { voltageDropLimitPct: limit })) }).results[0];
assert.equal(strict.dropPct, at3.dropPct, 'the limit never changes the drop');
assert.equal(strict.status, 'fail');
assert.equal(strict.limit, limit);

// The One-Line sizes to the same limit, and a load's own limit still wins.
assert.equal(buildSizingRequest({}, {}, {}, null, 2).params.maxVoltageDrop, 2);
assert.equal(buildSizingRequest({}, { maxVoltageDrop: 1.5 }, {}, null, 2).params.maxVoltageDrop, 1.5);
assert.equal(buildSizingRequest({}, {}, {}).params.maxVoltageDrop, 3);

// The design rules hold a typed fill to the project's limit: 14.4 / (12 x 4) = 30%.
const trays = [{ tray_id: 'T1', inside_width: 12, tray_depth: 4, tray_type: 'Ladder', current_fill: 14.4 }];
const fillFindings = designBasis => runProjectDesignRules({ trays, designBasis }).findings.filter(row => row.ruleId === 'DRC-01' && row.severity !== 'info').length;
assert.equal(fillFindings(null), 0, '30% passes the built-in 40%');
assert.equal(fillFindings(basis('routingDefaults', { fillLimitPct: 25 })), 1, '30% fails a project limit of 25%');
console.log('designLimits ok');
