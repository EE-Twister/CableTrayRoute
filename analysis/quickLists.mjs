// @ts-check
/** The choices of the quick network and the typed tables, without the solvers, so that a page can offer them cheaply. */
import { NEC_AMPACITY_TABLE } from './autoSize.mjs';

/** How the windings are connected, in the words of the One-Line. */
export const TRANSFORMER_CONNECTIONS = Object.freeze([
  { value: 'delta-wye', label: 'Delta to wye, grounded', primary: 'Delta', secondary: 'Wye (Grounded)' },
  { value: 'delta-wye-open', label: 'Delta to wye, not grounded', primary: 'Delta', secondary: 'Wye (Ungrounded)' },
  { value: 'wye-wye', label: 'Wye to wye, both grounded', primary: 'Wye (Grounded)', secondary: 'Wye (Grounded)' },
  { value: 'wye-delta', label: 'Wye to delta', primary: 'Wye (Grounded)', secondary: 'Delta' },
  { value: 'delta-delta', label: 'Delta to delta', primary: 'Delta', secondary: 'Delta' },
]);

/** What the cable lies in, as NEC Table 9 divides it. */
export const RACEWAYS = Object.freeze([
  { value: 'PVC', label: 'Tray, PVC or other non-magnetic' },
  { value: 'Aluminum', label: 'Aluminum conduit' },
  { value: 'Steel', label: 'Steel conduit' },
]);

export const CABLE_SIZES = Object.freeze(NEC_AMPACITY_TABLE.map(row => row.size));

/**
 * Typical bus gap, enclosure (height, width, depth) and working distance for a class of equipment, in the inches and
 * millimeters IEEE 1584-2018 gives them in (its Tables 8 and 10). Read from:
 *   gap, enclosure, distance  https://www.easypower.com/files/Arc_Flash_the_Easy_Way_2022_PART_2.pdf
 *   gap                       https://brainfiller.com/arcflashforum/viewtopic.php?p=22124
 *   gap, distance             https://ecalpro.com/ru/standards/ieee-1584/scope-and-inputs
 *   distance                  https://engineersedge.com/instrumentation/working_distances_arcflash_15079.htm
 * For 5 kV switchgear 45 x 30 x 30 in. is typical as well. For a panel deeper than 8 in. only that fact counts
 * in the model, not the depth itself, so 10 in. stands for it.
 */
export const EQUIPMENT_CLASSES = Object.freeze([
  { value: 'lv-switchgear', label: 'Low-voltage switchgear or switchboard', gapMm: 32, boxIn: [20, 20, 20], distanceIn: 24, maxKv: 1 },
  { value: 'lv-panel', label: 'Low-voltage MCC or panelboard, deeper than 8 in', gapMm: 25, boxIn: [14, 12, 10], distanceIn: 18, maxKv: 1 },
  { value: 'lv-panel-shallow', label: 'Low-voltage MCC or panelboard, 8 in deep or less', gapMm: 25, boxIn: [14, 12, 8], distanceIn: 18, maxKv: 1 },
  { value: 'junction-box', label: 'Cable junction box', gapMm: 13, boxIn: [14, 12, 8], distanceIn: 18, maxKv: 1 },
  { value: '5kv-switchgear', label: '5 kV switchgear', gapMm: 104, boxIn: [36, 36, 36], distanceIn: 36, maxKv: 5.5 },
  { value: '5kv-mcc', label: '5 kV MCC', gapMm: 104, boxIn: [26, 26, 26], distanceIn: 36, maxKv: 5.5 },
  { value: '15kv-switchgear', label: '15 kV switchgear', gapMm: 152, boxIn: [45, 30, 30], distanceIn: 36, maxKv: 15 },
  { value: '15kv-mcc', label: '15 kV MCC', gapMm: 152, boxIn: [36, 36, 36], distanceIn: 36, maxKv: 15 },
]);

/** The five electrode layouts of IEEE 1584-2018, and what each looks like. */
export const ELECTRODE_LAYOUTS = Object.freeze([
  { value: 'VCB', label: 'VCB: upright conductors in a box', enclosed: true },
  { value: 'VCBB', label: 'VCBB: upright conductors that end in a barrier, in a box', enclosed: true },
  { value: 'HCB', label: 'HCB: conductors that point at the worker, in a box', enclosed: true },
  { value: 'VOA', label: 'VOA: upright conductors in open air', enclosed: false },
  { value: 'HOA', label: 'HOA: conductors that point at the worker, in open air', enclosed: false },
]);
