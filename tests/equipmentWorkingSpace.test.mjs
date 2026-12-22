import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { equipmentVolts, workingSpaceCondition, workingSpaceDepthFt } from '../src/equipmentWorkingSpace.mjs';

// NEC Table 110.26(A)(1) and Table 110.34(A), Conditions 1, 2 and 3 in feet.
const TABLE = [
  ['120V', 3, 3, 3], ['480V', 3, 3.5, 4], ['600V', 3, 3.5, 4], ['2400V', 3, 4, 5],
  ['4.16kV', 4, 5, 6], ['13.8kV', 5, 6, 9], ['15kV', 5, 6, 9], ['34.5kV', 6, 8, 10], ['115kV', 8, 10, 12],
];
for (const [voltage, ...depths] of TABLE) {
  depths.forEach((depth, i) => assert.equal(workingSpaceDepthFt(voltage, i + 1), depth, `${voltage} Condition ${i + 1}`));
}
console.log('✓ working space depths');

assert.equal(equipmentVolts('480Y/277V'), 480);
assert.equal(equipmentVolts('277/480 V'), 480);
assert.equal(equipmentVolts('7.2/12.47 kV'), 12470);
assert.equal(equipmentVolts('13800'), 13800);
assert.equal(equipmentVolts(''), null);
assert.equal(equipmentVolts(undefined), null);
assert.equal(workingSpaceDepthFt('', 1), null, 'a missing voltage has no depth, not the 3 ft minimum');
console.log('✓ voltage text');

const gear = (overrides = {}) => ({ x: 5, y: 5, width: 10, depth: 4, facing: 'south', voltage: '13.8kV', ...overrides });
const rectOf = eq => ({ x: eq.x, y: eq.y, w: eq.width, h: eq.depth });
const seen = (eq, others, extra = {}) => workingSpaceCondition(eq, {
  equipment: others.map(other => ({ rect: rectOf(other), facing: other.facing })), ...extra,
});

// Two 13.8 kV lineups facing each other 6.1 ft apart. A's front is at y = 9, B's at y = 15.1.
const a = gear();
const b = gear({ y: 15.1, facing: 'north' });
assert.equal(seen(a, [b]), 3);
assert.equal(seen(b, [a]), 3);
assert.ok(workingSpaceDepthFt(a.voltage, seen(a, [b])) > 6.1, '9 ft is needed, so 6.1 ft is not enough');

// The same pair turned 90 degrees.
const east = gear({ width: 4, depth: 10, facing: 'east' });
assert.equal(seen(east, [gear({ x: 15.1, width: 4, depth: 10, facing: 'west' })]), 3);

assert.equal(seen(a, [gear({ y: 15.1, facing: 'south' })]), 2, 'the back of a metal lineup is grounded');
assert.equal(seen(a, [gear({ y: 18.5, facing: 'north' })]), 1, 'beyond the 9 ft reach');
assert.equal(seen(a, [gear({ x: 40, y: 15.1, facing: 'north' })]), 1, 'not across the aisle');
assert.equal(seen(a, [gear({ y: 0, facing: 'south' })]), 1, 'behind the equipment');
assert.equal(seen(a, [], { roomWallGrounded: true }), 2);
assert.equal(seen(a, [], { interiorWalls: [{ rect: { x: 5, y: 15, w: 10, h: 0.2 }, grounded: true }] }), 2);
assert.equal(seen(a, [], { interiorWalls: [{ rect: { x: 5, y: 15, w: 10, h: 0.2 }, grounded: false }] }), 1);
assert.equal(workingSpaceDepthFt('13,800 V', 3), 9, 'a thousands comma read as 13 V gave 3 ft');
assert.equal(workingSpaceDepthFt('2,400/4,160 V', 3), 6);
console.log('✓ NEC conditions');

const page = readFileSync(new URL('../src/pages/equipmentarrangements.js', import.meta.url), 'utf8');
assert.match(page, /workingSpaceCondition\(eq, \{/);
assert.match(page, /Voltage is not set, so the working clearance cannot be checked\./);
assert.ok(!/match \|\| document\.getElementById\('equipment-voltage'\)/.test(page), 'an unlisted voltage must not become the selected one');
console.log('✓ page uses the shared working-space rules');
