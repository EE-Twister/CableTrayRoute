import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overlap, spacesWithoutWay, workingSpaceRect, workingSpaceWidthFt } from '../src/equipment-arrangements/workspaceGeometry.mjs';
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

// NEC 110.26(A)(2): the width of the equipment or 30 in., whichever is greater; it may be centered or measured from either
// edge (EC&M, "NEC Requirements for Working Clearances"). Over 600 V SLAC's table asks for 3 ft.
//   https://www.ecmweb.com/national-electrical-code/code-basics/article/21259374/nec-requirements-for-working-clearances
//   https://www-group.slac.stanford.edu/esh/eshmanual/references/electricalReqEquipSpace.pdf
assert.deepEqual([workingSpaceWidthFt('480V', 20 / 12), workingSpaceWidthFt('480V', 4), workingSpaceWidthFt('4.16kV', 2), workingSpaceWidthFt('', 1)], [2.5, 4, 3, 2.5]);
const panel = (over = {}) => ({ x: 10, y: 0, width: 20 / 12, depth: 0.5, facing: 'south', voltage: '480V', ...over });
const room = { width: 30, depth: 20 };
const wallAt = x => ({ x: x - 0.1, y: 0, w: 0.2, h: 4 });
const spaceOf = (eq, obstacles) => {
  const rect = workingSpaceRect(eq, 3, { room, obstacles });
  return { rect, blocked: obstacles.some(item => overlap(rect, item)) };
};
// Clear floor between the walls: 11.9 - 9.8 = 2.1 ft, less than 2.5 ft. With 2.6 ft it fits.
assert.equal(spaceOf(panel(), [wallAt(9.7), wallAt(12)]).blocked, true, 'a 20 in. panel in a niche 2.1 ft wide');
assert.equal(spaceOf(panel(), [wallAt(9.7), wallAt(12.5)]).blocked, false);
assert.equal(spaceOf(panel(), []).rect.x.toFixed(3), '9.583', 'in the middle of the panel where nothing is in the way');
assert.equal(spaceOf(panel(), [wallAt(9.8)]).rect.x, 9.9, 'shifted off a wall beside the panel');
assert.equal(spaceOf(panel({ x: 0, y: 6, width: 0.5, depth: 1, facing: 'east' }), [{ x: 0, y: 4, w: 2, h: 2 }]).rect.y, 6);
// Three switchboards edge to edge: each space is as wide as its own board and touches the next.
const row = [0, 3, 6].map(x => gear({ x, y: 0, width: 3, depth: 2, voltage: '480V' }));
row.forEach(eq => assert.equal(spaceOf(eq, row.filter(other => other !== eq).map(rectOf)).blocked, false));
console.log('✓ width of the working space');

// EC&M (above): working spaces may overlap, and at least one entrance has to lead to each. The check uses 24 in., the width
// NEC 110.26(C)(2) names for the entrances of large equipment.
const door = (over = {}) => ({ wall: 'south', position: 2, width: 3, isEgress: true, ...over });
const without = (size, doorways, blocks, walls = []) => {
  const rects = [...blocks.map(rectOf), ...walls];
  const spaces = blocks.map((eq, index) => ({ id: `E${index + 1}`, rect: workingSpaceRect(eq, 3, { room: size, obstacles: rects.filter((_, at) => at !== index) }) }));
  return [...spacesWithoutWay({ ...size, doorways }, rects, spaces)];
};
// Three switchboards 0.2 ft apart with 15 ft clear in front: all three were marked as having no access.
const boards = [5, 8.2, 11.4].map(x => gear({ x, y: 0, width: 3, depth: 2, voltage: '480V' }));
assert.deepEqual(without(room, [door()], boards), []);
assert.deepEqual(without(room, [], boards), [], 'open floor in front, no door drawn');
// A wall across the room between the boards and the door. A 2 ft opening lets a person through, 1.9 ft does not.
const across = opening => [{ x: 0, y: 8, w: 20, h: 0.2 }, { x: 20 + opening, y: 8, w: 10 - opening, h: 0.2 }];
assert.deepEqual(without(room, [door()], boards, across(2)), []);
assert.deepEqual(without(room, [door()], boards, across(1.9)), ['E1', 'E2', 'E3']);
assert.deepEqual(without(room, [door({ width: 1.5 })], boards), ['E1', 'E2', 'E3'], 'a door narrower than 24 in.');
// One board shut in by two others: 3 ft in front of it is a pocket with no way out.
const shutIn = [gear({ x: 5, y: 0, width: 3, depth: 2 }), gear({ x: 8, y: 0, width: 1, depth: 6 }), gear({ x: 0, y: 5.5, width: 8, depth: 1, facing: 'south' }), gear({ x: 0, y: 0, width: 3, depth: 5.5, facing: 'south' })];
assert.equal(without(room, [door()], shutIn).includes('E1'), true);
assert.equal(without(room, [], shutIn).includes('E1'), true, 'a pocket is not open floor');
// Nothing but the working space in the room.
assert.deepEqual(without({ width: 4, depth: 5 }, [], [gear({ x: 0, y: 0, width: 4, depth: 2, voltage: '480V' })]), ['E1']);
console.log('✓ a way in to the working space');

const page = readFileSync(new URL('../src/pages/equipmentarrangements.js', import.meta.url), 'utf8');
assert.match(page, /workingSpaceCondition\(eq, \{/);
assert.match(page, /Voltage is not set, so the working clearance cannot be checked\./);
assert.ok(!/match \|\| document\.getElementById\('equipment-voltage'\)/.test(page), 'an unlisted voltage must not become the selected one');
console.log('✓ page uses the shared working-space rules');
