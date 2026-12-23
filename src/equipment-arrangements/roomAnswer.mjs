// @ts-check
/** What the room layout says first, the words on each working space, and blocks whose size or voltage changed in the Equipment List. */
import { buildAnswer, countOf } from '../../analysis/answerModel.mjs';
import { equipmentVolts } from '../equipmentWorkingSpace.mjs';

const NO_VOLTAGE = /^Voltage is not set/;

/** The table that sets the depth: over 1000 V it is another one. @param {any} voltage */
export const clearanceTable = voltage => ((equipmentVolts(voltage) ?? 0) > 1000 ? 'NEC Table 110.34(A)' : 'NEC Table 110.26(A)(1)');

/** On the working space, as much as fits. @param {{ depth: number, condition: number, voltageKnown: boolean }} space @param {any} voltage @returns {string[]} the longest first */
export const spaceLabels = (space, voltage) => (space.voltageKnown
  ? [`${space.depth} ft, Condition ${space.condition}, ${clearanceTable(voltage)}`, `${space.depth} ft, Condition ${space.condition}`, `${space.depth} ft`]
  : ['Select a voltage', '?']);

/**
 * Blocks drawn with a size that nobody entered: their row in the Equipment List has no width or no depth, so the page
 * took its starting value.
 * @param {any[]} blocks @param {any[]} list @returns {any[]}
 */
export function assumedSizes(blocks, list) {
  const byTag = new Map((list || []).filter(row => row?.tag).map(row => [String(row.tag), row]));
  return (blocks || []).filter(block => {
    const row = block.listTag ? byTag.get(String(block.listTag)) : null;
    return Boolean(row) && !(Number.parseFloat(row.width) > 0 && Number.parseFloat(row.depth) > 0);
  });
}

/**
 * @param {{ id: string, name: string }[]} equipment
 * @param {Map<string, string[]>} details the findings of each item
 * @param {{ assumed?: any[], hasDoor?: boolean }} [room] `assumed` from assumedSizes()
 */
export function describeRoom(equipment, details, { assumed = [], hasDoor = true } = {}) {
  if (!equipment.length) return null;
  const faults = equipment.map(item => ({ item, reasons: (details.get(item.id) || []).filter(reason => !NO_VOLTAGE.test(reason)) })).filter(entry => entry.reasons.length);
  const blank = equipment.filter(item => (details.get(item.id) || []).some(reason => NO_VOLTAGE.test(reason)));
  const [first] = faults;
  const open = [
    ...(assumed.length ? [`${assumed.length === equipment.length ? equipment.length === 1 ? 'its size is' : 'all sizes are' : `${assumed.length} of ${equipment.length} sizes ${assumed.length === 1 ? 'is' : 'are'}`} assumed`] : []),
    ...(hasDoor ? [] : ['no door is drawn']),
  ].join(' and ');
  return buildAnswer({
    status: faults.length ? 'fail' : blank.length ? 'na' : open ? 'warn' : 'pass',
    label: faults.length ? 'Space is short' : blank.length ? 'Voltage missing' : assumed.length ? 'Sizes are assumed' : open ? 'No door drawn' : 'Clear',
    headline: faults.length
      ? `${countOf(faults.length, 'items')} of ${equipment.length} ${faults.length === 1 ? 'doesn’t have' : 'don’t have'} the clear space or the access ${faults.length === 1 ? 'it needs' : 'they need'}.`
      : blank.length ? `${countOf(blank.length, 'items')} of ${equipment.length} ${blank.length === 1 ? 'has' : 'have'} no voltage, so the clear space can’t be checked.`
        : open ? `The clear space fits as drawn, but ${open}.`
        : `${equipment.length === 1 ? 'The item has its' : `All ${equipment.length} items have their`} clear space in front and a way in.`,
    ...(first ? { worst: { item: first.item.name, text: first.reasons[0] } } : {}),
    notes: [
      ...(assumed.length ? [`${assumed.slice(0, 4).map(item => `${item.name} at ${Number(item.width)} x ${Number(item.depth)} ft`).join(', ')}${assumed.length > 4 ? ` and ${assumed.length - 4} more` : ''}: the Equipment List has no width or depth for ${assumed.length === 1 ? 'it' : 'them'}. Real switchgear is often much larger.`] : []),
      ...(hasDoor ? [] : ['Draw the doors, because the way out of the working space can’t be checked without them (NEC 110.26(C)).']),
    ],
    next: assumed.length ? [{ label: 'Enter the sizes in the Equipment List', href: 'equipmentlist.html' }] : [],
    coverage: { done: equipment.length - blank.length, total: equipment.length, unit: 'items', missed: blank.map(item => ({ label: item.name, reason: 'no voltage' })) },
    meaning: 'The depth in front of each item follows from its own voltage and from what faces it: condition 1, 2 or 3. The space is as wide as the item, and at least 30 in. (3 ft over 600 V). Headroom, room for doors to open 90 degrees and large equipment entrances aren’t checked here.',
  });
}

/**
 * Blocks with the row they stand for. A block is linked by the tag of its row, and by the row's id from then on, so
 * that it follows a new tag. A block whose name was the old tag takes the new one.
 * @param {any[]} blocks @param {any[]} list @returns {any[]}
 */
export function linkedToList(blocks, list) {
  const rows = (list || []).filter(row => row?.tag && row?.id);
  return (blocks || []).map(block => {
    if (!block?.listTag) return block;
    const row = rows.find(item => String(item.id) === String(block.listId ?? '')) || rows.find(item => String(item.tag) === String(block.listTag));
    if (!row || (block.listId === row.id && block.listTag === row.tag)) return block;
    return { ...block, listId: row.id, listTag: row.tag, name: block.name === block.listTag ? row.tag : block.name };
  });
}

const FIELDS = Object.freeze([['width', 'width'], ['depth', 'depth'], ['height', 'height']]);

/**
 * Placed blocks whose linked Equipment List row says something else now.
 * @param {any[]} blocks @param {any[]} list
 */
export function changedInList(blocks, list) {
  const byTag = new Map((list || []).filter(row => row?.tag).map(row => [String(row.tag), row]));
  return (blocks || []).flatMap(block => {
    const row = block.listTag ? byTag.get(String(block.listTag)) : null;
    if (!row) return [];
    /** @type {{ field: string, value: any, text: string }[]} */
    const changes = FIELDS.flatMap(([field, name]) => {
      const value = Number.parseFloat(row[field]);
      return value > 0 && Math.abs(value - Number(block[field])) > 0.005 ? [{ field, value, text: `${name} ${Number(Number(block[field]).toFixed(2))} to ${value} ft` }] : [];
    });
    const [now, placed] = [equipmentVolts(row.voltage), equipmentVolts(block.voltage)];
    if (now !== null && now !== placed) changes.push({ field: 'voltage', value: row.voltage, text: `voltage ${block.voltage || 'not set'} to ${row.voltage}` });
    return changes.length ? [{ block, changes }] : [];
  });
}
