// @ts-check
/**
 * A fault or arc flash at one place, from a few typed numbers: supply, transformer, cable, bus and running motors.
 *
 * The numbers become the same components a person would draw on the One-Line, and the project's own solvers run on
 * them (shortCircuit.mjs, arcFlash.mjs). Nothing here works out a current or an energy, so the quick answer is the
 * project's answer for that drawing: tests/quickNetwork.test.mjs draws the same network and compares.
 * Nothing is read from or written to the project.
 */
import { runShortCircuit } from './shortCircuit.mjs';
import { NEC_AMPACITY_TABLE } from './autoSize.mjs';
import { table9Impedance } from '../src/necTable9.mjs';

/**
 * @typedef {{
 *   supplyKv?: number | null, supplyLevel?: number | null, supplyUnit?: 'MVA' | 'kA', supplyXr?: number | null,
 *   hasTransformer?: boolean, xfmrKva?: number | null, xfmrZ?: number | null, xfmrXr?: number | null, xfmrSecondaryV?: number | null, xfmrConnection?: string,
 *   hasCable?: boolean, cableSize?: string, cableMaterial?: string, cableSets?: number | null, cableLengthFt?: number | null, cableRaceway?: string,
 *   motorHp?: number | null, ratingKa?: number | null,
 *   known?: 'supply' | 'equipment', knownV?: number | null, knownKa?: number | null, knownXr?: number | null
 * }} QuickSupply `known: 'equipment'` starts from a fault current somebody already worked out for this place
 * @typedef {{
 *   gapMm?: number | null, electrodes?: string, workingDistanceMm?: number | null, enclosed?: boolean,
 *   heightMm?: number | null, widthMm?: number | null, depthMm?: number | null,
 *   clearing?: 'time' | 'device', clearingTimeS?: number | null, deviceId?: string, deviceSettings?: Record<string, number | null>, maxArcDurationS?: number | null
 * }} QuickArc
 * @typedef {{ field: string, message: string }} QuickProblem
 */

export const QUICK_IDS = Object.freeze({ supply: 'quick-supply', transformer: 'quick-transformer', device: 'quick-device', cable: 'quick-cable', bus: 'quick-bus', motors: 'quick-motors' });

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

/** @param {any} value @returns {number | null} a number above zero */
const above = value => (value === null || value === undefined || value === '' || !(Number(value) > 0) || !Number.isFinite(Number(value)) ? null : Number(value));

const isKnown = (/** @type {QuickSupply} */ input) => input.known === 'equipment';

/** A place whose fault current is known is a supply of that strength with nothing after it. @param {any} input @returns {any} */
const asSupply = input => (isKnown(input)
  ? { ...input, supplyKv: above(input.knownV) === null ? null : Number(input.knownV) / 1000, supplyLevel: input.knownKa, supplyUnit: 'kA', supplyXr: input.knownXr, hasTransformer: false, hasCable: false, motorHp: null }
  : input);

/** Fault power of a supply in MVA. @param {QuickSupply} input */
export function supplyMva(input) {
  const [kv, level] = [above(input.supplyKv), above(input.supplyLevel)];
  if (level === null) return null;
  return input.supplyUnit === 'kA' ? (kv === null ? null : Math.sqrt(3) * kv * level) : level;
}

/** Line-to-line voltage at the bus in kV. @param {QuickSupply} input */
export function busKv(input) {
  const volts = isKnown(input) ? above(input.knownV) : input.hasTransformer ? above(input.xfmrSecondaryV) : null;
  return volts !== null ? volts / 1000 : isKnown(input) || input.hasTransformer ? null : above(input.supplyKv);
}

/** What still has to be entered or can't be right, by field. @param {QuickSupply} input @returns {QuickProblem[]} */
export function quickSupplyProblems(input) {
  /** @type {QuickProblem[]} */
  const problems = [];
  const need = (/** @type {keyof QuickSupply} */ field, /** @type {string} */ message) => { if (above(input[field]) === null) problems.push({ field, message }); };
  if (isKnown(input)) {
    need('knownV', 'Enter the voltage of the equipment in volts.');
    need('knownKa', 'Enter the fault current at the equipment in kA.');
    if (above(input.knownV) !== null && Number(input.knownV) < 50) problems.push({ field: 'knownV', message: 'The voltage is in volts, such as 480.' });
    if (above(input.knownKa) !== null && Number(input.knownKa) > 300) problems.push({ field: 'knownKa', message: 'The fault current is in kA. Enter 30 for 30,000 A.' });
    if (input.knownXr !== null && input.knownXr !== undefined && above(input.knownXr) === null) problems.push({ field: 'knownXr', message: 'Enter an X/R ratio above 0, or leave it blank.' });
    return problems;
  }
  need('supplyKv', 'Enter the supply voltage in kV.');
  need('supplyLevel', input.supplyUnit === 'kA' ? 'Enter the fault current of the supply in kA.' : 'Enter the fault power of the supply in MVA.');
  if (above(input.supplyKv) !== null && Number(input.supplyKv) > 800) problems.push({ field: 'supplyKv', message: 'The supply voltage is in kV. Enter 13.8 for 13,800 V.' });
  if (input.hasTransformer) {
    need('xfmrKva', 'Enter the transformer rating in kVA.');
    need('xfmrZ', 'Enter the transformer impedance in percent.');
    need('xfmrSecondaryV', 'Enter the voltage on the load side in volts.');
    if (above(input.xfmrZ) !== null && Number(input.xfmrZ) > 30) problems.push({ field: 'xfmrZ', message: 'The impedance is in percent, such as 5.75.' });
    if (above(input.xfmrSecondaryV) !== null && Number(input.xfmrSecondaryV) < 50) problems.push({ field: 'xfmrSecondaryV', message: 'The voltage on the load side is in volts, such as 480.' });
  }
  if (input.hasCable) {
    if (!input.cableSize) problems.push({ field: 'cableSize', message: 'Choose the conductor size.' });
    else if (!table9Impedance(input.cableSize, input.cableMaterial || 'copper', input.cableRaceway || 'PVC')) problems.push({ field: 'cableSize', message: 'NEC Table 9 has no impedance for this size in this material. Choose another.' });
    need('cableLengthFt', 'Enter the length of the cable.');
    if (input.cableSets !== null && input.cableSets !== undefined && !(Number.isInteger(Number(input.cableSets)) && Number(input.cableSets) > 0)) problems.push({ field: 'cableSets', message: 'Enter how many sets run side by side as a whole number, 1 or more.' });
  }
  /** @type {Array<[keyof QuickSupply, string]>} */
  const optional = [['supplyXr', 'Enter an X/R ratio above 0, or leave it blank.'], ['xfmrXr', 'Enter an X/R ratio above 0, or leave it blank.'], ['motorHp', 'Enter the motors in hp, or leave it blank.'], ['ratingKa', 'Enter a rating above 0 kA, or leave it blank.']];
  optional.forEach(([field, message]) => {
    if (field === 'xfmrXr' && !input.hasTransformer) return;
    const value = input[field];
    if (value !== null && value !== undefined && Number(value) !== 0 && above(value) === null) problems.push({ field, message });
  });
  return problems;
}

/** What still has to be entered for the arc. @param {QuickSupply & QuickArc} input @returns {QuickProblem[]} */
export function quickArcProblems(input) {
  /** @type {QuickProblem[]} */
  const problems = quickSupplyProblems(input);
  const need = (/** @type {keyof QuickArc} */ field, /** @type {string} */ message) => { if (above(input[field]) === null) problems.push({ field, message }); };
  if (!ELECTRODE_LAYOUTS.some(layout => layout.value === input.electrodes)) problems.push({ field: 'electrodes', message: 'Choose how the conductors lie.' });
  need('gapMm', 'Enter the gap between the conductors.');
  need('workingDistanceMm', 'Enter the working distance.');
  if (isEnclosed(input)) {
    need('heightMm', 'Enter the height of the enclosure.');
    need('widthMm', 'Enter the width of the enclosure.');
    need('depthMm', 'Enter the depth of the enclosure.');
  }
  if (input.clearing === 'device') {
    if (!input.deviceId) problems.push({ field: 'deviceId', message: 'Choose the breaker, fuse or relay that clears the arc.' });
  } else need('clearingTimeS', 'Enter the time until the breaker or fuse has cleared the arc.');
  return problems;
}

/** @param {QuickArc} input */
export const isEnclosed = input => ELECTRODE_LAYOUTS.find(layout => layout.value === input.electrodes)?.enclosed ?? true;

/**
 * The typed network as One-Line components, joined from the supply to the bus.
 * @param {QuickSupply & QuickArc} typed
 * @param {{ arc?: boolean, deviceType?: string }} [options]
 * @returns {any[]}
 */
export function buildQuickNetwork(typed, { arc = false, deviceType = 'breaker' } = {}) {
  const input = asSupply(typed);
  const [supplyKv, kv] = [above(input.supplyKv), busKv(input)];
  const connection = TRANSFORMER_CONNECTIONS.find(item => item.value === input.xfmrConnection) || TRANSFORMER_CONNECTIONS[0];
  const chain = [{
    id: QUICK_IDS.supply, type: 'utility_source', subtype: 'utility', label: 'Supply',
    volts: (supplyKv || 0) * 1000, baseKV: supplyKv, kV: supplyKv, prefault_voltage: supplyKv, thevenin_mva: supplyMva(input),
    ...(above(input.supplyXr) ? { xr_ratio: Number(input.supplyXr) } : {}), grounding: 'solid',
  }];
  const add = (/** @type {any} */ component) => chain.push(component);
  if (input.hasTransformer) {
    add({
      id: QUICK_IDS.transformer, type: 'transformer', subtype: 'two_winding', label: 'Transformer',
      kva: above(input.xfmrKva), percent_z: above(input.xfmrZ), ...(above(input.xfmrXr) ? { xr_ratio: Number(input.xfmrXr) } : {}),
      volts_primary: (supplyKv || 0) * 1000, volts_secondary: above(input.xfmrSecondaryV),
      primary_connection: connection.primary, secondary_connection: connection.secondary, neutral_grounding: { primary: 'solid', secondary: 'solid' },
    });
  }
  if (arc && input.clearing === 'device' && input.deviceId) {
    const settings = Object.fromEntries(Object.entries(input.deviceSettings || {}).filter(([, value]) => above(value) !== null));
    add({ id: QUICK_IDS.device, type: deviceType, category: 'protection', label: 'Protective device', tccId: input.deviceId, baseKV: kv, kV: kv, prefault_voltage: kv, ...(Object.keys(settings).length ? { tccOverrides: settings } : {}) });
  }
  if (input.hasCable) {
    add({
      id: QUICK_IDS.cable, type: 'cable', subtype: 'cable', label: 'Cable', size_awg_kcmil: input.cableSize, material: input.cableMaterial || 'copper',
      raceway_material: input.cableRaceway || 'PVC', length_ft: above(input.cableLengthFt), parallel_sets: above(input.cableSets) || 1,
    });
  }
  add({
    id: QUICK_IDS.bus, type: 'bus', subtype: 'bus', label: 'Equipment', voltage: (kv || 0) * 1000, baseKV: kv, kV: kv, prefault_voltage: kv,
    // The ANSI study raises the voltage before the fault by 5%. A current that is already known holds that.
    ...(isKnown(typed) ? { v_factor: 1 } : {}),
    ...(above(input.ratingKa) ? { interrupting_rating_ka: Number(input.ratingKa), rated_voltage_kv: kv } : {}),
    ...(arc ? {
      gap: above(input.gapMm), working_distance: above(input.workingDistanceMm), electrode_config: input.electrodes, enclosure: isEnclosed(input) ? 'box' : 'open',
      // Open air has no enclosure, so any size gives the same energy. The solver only asks that one is entered.
      enclosure_height: above(input.heightMm) ?? 508, enclosure_width: above(input.widthMm) ?? 508, enclosure_depth: above(input.depthMm) ?? 508,
      ...(input.clearing === 'device' ? {} : { clearing_time: above(input.clearingTimeS) }),
    } : {}),
  });
  if (above(input.motorHp)) add({ id: QUICK_IDS.motors, type: 'motor_load', subtype: 'motor_load', label: 'Motors', hp: Number(input.motorHp), volts: (kv || 0) * 1000, baseKV: kv, kV: kv, prefault_voltage: kv });
  return chain.map((component, index) => ({ ...component, connections: chain[index + 1] ? [{ target: chain[index + 1].id, sourcePort: component.type === 'transformer' ? 1 : 0, targetPort: 0 }] : [] }));
}

/**
 * How much each part of the path holds the fault current back. The parts add up as vectors, so the share of a part is
 * the length of its impedance along the total: (Ri R + Xi X) / Z². The shares add up to exactly 1.
 * @param {any} result one location of a short circuit result
 * @returns {Array<{ type: string, tag: string, rOhm: number, xOhm: number, share: number, detail: string }>}
 */
export function impedanceShares(result) {
  const segments = (Array.isArray(result?.impedanceProvenance?.segments) ? result.impedanceProvenance.segments : [])
    .filter((/** @type {any} */ part) => Number.isFinite(part?.rOhm) && Number.isFinite(part?.xOhm));
  const r = segments.reduce((/** @type {number} */ sum, /** @type {any} */ part) => sum + part.rOhm, 0);
  const x = segments.reduce((/** @type {number} */ sum, /** @type {any} */ part) => sum + part.xOhm, 0);
  const squared = r * r + x * x;
  if (!(squared > 0)) return [];
  return segments.map((/** @type {any} */ part) => ({
    type: part.type, tag: part.tag || part.type, rOhm: part.rOhm, xOhm: part.xOhm, share: (part.rOhm * r + part.xOhm * x) / squared,
    detail: [part.conductorSize, part.conductorMaterial, part.lengthFt ? `${part.lengthFt} ft` : '', part.parallelCount > 1 ? `${part.parallelCount} sets` : ''].filter(Boolean).join(', '),
  }));
}

/** The part that holds the current back most. @param {any} result */
export const governingPart = result => impedanceShares(result).reduce((/** @type {any} */ most, part) => (most && most.share >= part.share ? most : part), null);

/**
 * Three-phase fault current at each point from the supply to the bus, each at its own voltage.
 * @param {Record<string, any>} results
 * @param {QuickSupply} input
 */
export function faultAlongPath(results, input) {
  const windings = results[QUICK_IDS.transformer]?.windings || [];
  const side = (/** @type {string} */ name) => windings.find((/** @type {any} */ item) => item.side === name);
  const point = (/** @type {string} */ key, /** @type {string} */ label, /** @type {any} */ row) => ({ key, label, kA: row?.threePhaseKA ?? null, kV: row?.prefaultKV ?? null });
  return [
    point('supply', 'At the supply', results[QUICK_IDS.supply]),
    ...(input.hasTransformer ? [point('transformer', 'Load side of the transformer', side('secondary'))] : []),
    ...(input.hasCable || !input.hasTransformer ? [point('bus', input.hasCable ? 'End of the cable' : 'At the equipment', results[QUICK_IDS.bus])] : []),
  ];
}

/**
 * @param {QuickSupply} input
 * @param {Record<string, any>} [options] options of runShortCircuit, such as method and cMode
 * @returns {{ problems: QuickProblem[], components: any[], results: Record<string, any>, bus: any }}
 */
export function runQuickShortCircuit(input, options = {}) {
  const problems = quickSupplyProblems(input);
  if (problems.length) return { problems, components: [], results: {}, bus: null };
  const components = buildQuickNetwork(input);
  const results = /** @type {Record<string, any>} */ (runShortCircuit({ buses: components, cables: [] }, { method: 'ANSI', ...options, deviceCatalog: [], tccSettings: null }));
  return { problems, components, results, bus: results[QUICK_IDS.bus] };
}

/**
 * What the solver took because a field was left blank, in words.
 * @param {QuickSupply} input @param {{ method?: string }} [options]
 * @returns {string[]}
 */
export function quickAssumptions(input, { method = 'ANSI' } = {}) {
  if (isKnown(input)) return ['The fault current is used as entered.'];
  return [
    method === 'IEC'
      ? 'The voltage factor c of IEC 60909 is applied, so the current at the supply reads higher than the one entered.'
      : 'The voltage before the fault is taken as 105% of normal, as in the project study. So the current at the supply reads 5% above the one entered.',
    ...(above(input.supplyXr) ? [] : ['The X/R ratio of the supply is taken as 10.']),
    ...(input.hasTransformer && !above(input.xfmrXr) ? ['The X/R ratio of the transformer is taken as 10.'] : []),
    ...(above(input.motorHp) ? ['The motors are taken as one, running, with 90% efficiency, a power factor of 0.85 and a starting current of 6 times normal.'] : ['No running motors are counted.']),
    ...(input.hasCable ? ['Cable impedance is from NEC Table 9.'] : []),
  ];
}

/** Numbers for a first look. Each is an example, not a recommendation. @type {QuickSupply & QuickArc} */
export const QUICK_EXAMPLE = Object.freeze({
  supplyKv: 13.8, supplyLevel: 500, supplyUnit: 'MVA', supplyXr: 10,
  hasTransformer: true, xfmrKva: 1500, xfmrZ: 5.75, xfmrXr: 6, xfmrSecondaryV: 480, xfmrConnection: 'delta-wye',
  hasCable: true, cableSize: '500 kcmil', cableMaterial: 'copper', cableSets: 4, cableLengthFt: 100, cableRaceway: 'PVC',
  motorHp: null, ratingKa: 35,
  electrodes: 'VCB', gapMm: 32, workingDistanceMm: 609.6, heightMm: 508, widthMm: 508, depthMm: 508, clearing: 'time', clearingTimeS: 0.2, deviceId: '', maxArcDurationS: null,
});
