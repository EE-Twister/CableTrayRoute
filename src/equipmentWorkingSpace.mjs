/**
 * Depth of working space in front of electrical equipment.
 *
 * NEC Table 110.26(A)(1) (up to 1000 V) and Table 110.34(A) (over 1000 V). The rows
 * are nominal voltage to ground. The page has only the equipment's own voltage, so
 * that is used as the voltage to ground: it is right for an ungrounded system and
 * asks for more space than a solidly grounded wye system may need.
 *
 * Condition 1: live parts on one side, nothing live or grounded on the other.
 * Condition 2: live parts on one side, grounded parts on the other. Concrete, brick
 *   and tile walls count as grounded.
 * Condition 3: live parts on both sides, as with two lineups facing each other.
 *
 * Published copies of the values:
 *   SLAC, up to 25 kV: https://www-group.slac.stanford.edu/esh/eshmanual/references/electricalReqEquipSpace.pdf
 *   California Title 8 section 2932, the two rows above 25 kV: https://www.dir.ca.gov/Title8/2932.html
 */

import { withoutVoltageMarks } from '../utils/numberText.mjs';
import { normalizeVoltageToVolts } from '../utils/voltage.js';

/** Upper voltage of each row and the depth in feet for Conditions 1, 2 and 3. */
export const WORKING_SPACE_DEPTH_FT = [
  { maxVolts: 150, depths: [3, 3, 3] },
  { maxVolts: 600, depths: [3, 3.5, 4] },
  { maxVolts: 2500, depths: [3, 4, 5] },
  { maxVolts: 9000, depths: [4, 5, 6] },
  { maxVolts: 25000, depths: [5, 6, 9] },
  { maxVolts: 75000, depths: [6, 8, 10] },
  { maxVolts: Infinity, depths: [8, 10, 12] },
];

/**
 * Highest voltage named in the text, in volts: "480Y/277V" is 480 and "7.2/12.47 kV"
 * is 12,470. Null when there is no voltage to read.
 *
 * @param {string|number|null|undefined} voltage
 * @returns {number|null}
 */
export function equipmentVolts(voltage) {
  const parts = withoutVoltageMarks(voltage).split('/'); // '13,800 V' is 13800
  const unit = /k\s*v/i.test(parts.at(-1)) ? 'kV' : '';
  const volts = parts
    .map(part => {
      const number = part.match(/\d*\.?\d+/);
      return number && unit ? Number(number[0]) * 1000 : normalizeVoltageToVolts(part);
    })
    .filter(value => Number.isFinite(value) && value > 0);
  return volts.length ? Math.max(...volts) : null;
}

/**
 * Working-space depth (ft), or null when the voltage is missing.
 *
 * @param {string|number|null|undefined} voltage
 * @param {1|2|3} condition
 * @returns {number|null}
 */
export function workingSpaceDepthFt(voltage, condition) {
  const volts = equipmentVolts(voltage);
  if (volts === null) return null;
  return WORKING_SPACE_DEPTH_FT.find(row => volts <= row.maxVolts).depths[condition - 1];
}

const OPPOSITE = { north: 'south', south: 'north', east: 'west', west: 'east' };

/** How far rect lies in front of the equipment face (ft), or null when it isn't in front of it. */
function distanceInFront(eq, rect) {
  const alongX = eq.facing === 'north' || eq.facing === 'south' || !OPPOSITE[eq.facing];
  const overlaps = alongX
    ? rect.x < eq.x + eq.width && rect.x + rect.w > eq.x
    : rect.y < eq.y + eq.depth && rect.y + rect.h > eq.y;
  if (!overlaps) return null;
  const gap = {
    north: eq.y - (rect.y + rect.h),
    east: rect.x - (eq.x + eq.width),
    west: eq.x - (rect.x + rect.w),
  }[eq.facing] ?? rect.y - (eq.y + eq.depth);
  return gap >= -1e-6 ? gap : null;
}

/**
 * NEC condition for the space in front of one piece of equipment.
 *
 * @param {{x:number,y:number,width:number,depth:number,facing:string,voltage:any}} eq
 * @param {object} surroundings
 * @param {boolean} surroundings.roomWallGrounded  The room wall it faces is grounded
 * @param {Array<{rect:{x:number,y:number,w:number,h:number}, grounded:boolean}>} surroundings.interiorWalls
 * @param {Array<{rect:{x:number,y:number,w:number,h:number}, facing:string}>} surroundings.equipment
 * @returns {1|2|3}
 */
export function workingSpaceCondition(eq, { roomWallGrounded = false, interiorWalls = [], equipment = [] }) {
  const reach = workingSpaceDepthFt(eq.voltage, 3) ?? 0;
  const inReach = items => items
    .map(item => ({ ...item, gap: distanceInFront(eq, item.rect) }))
    .filter(item => item.gap !== null && item.gap < reach);

  const walls = inReach(interiorWalls);
  let condition = roomWallGrounded || walls.some(wall => wall.grounded) ? 2 : 1;
  for (const other of inReach(equipment)) {
    const facesBack = other.facing === (OPPOSITE[eq.facing] || 'north');
    // Metal enclosures are grounded, so the back or side of another lineup is Condition 2.
    condition = Math.max(condition, facesBack ? 3 : 2);
  }
  return condition;
}
