/**
 * Substation Physical Layout Generator (Gap #89)
 *
 * Generates a screening-level 2D physical arrangement from a one-line
 * topology: equipment footprints snapped into voltage-level lanes, clearances
 * to live parts by voltage, a perimeter fence, and a
 * ground-grid outline, whose sizes are typed into the Ground Grid study.
 *
 * Coordinates and dimensions are in feet (US substation practice). The layout
 * is deterministic — the same equipment list always yields the same geometry.
 *
 * References:
 *   IEEE Std 1119 — Guide for Fence Safety Clearances in Electric-Supply Stations.
 *   NESC (IEEE C2) §124 — Guarding live parts.
 *   National Grid ESB 752, figure 2 — Outdoor structure electrical clearances.
 *   IEEE Std 605 — Bus design / substation physical layout practice.
 */

import { toBaseKV } from '../utils/voltage.js';

/** Default aisle gap between adjacent equipment envelopes in a lane (ft). */
export const AISLE_FT = 6;
/** Default site border margin (ft). */
export const MARGIN_FT = 10;
/** Ground grid extends this far beyond the fence (ft). */
export const GROUND_GRID_MARGIN_FT = 3;

/**
 * Equipment footprint library (plan dimensions in feet) keyed by a normalised
 * equipment class. Values are typical screening footprints; refine against
 * vendor GA drawings for final design.
 */
export const EQUIPMENT_FOOTPRINTS = {
  transformer:      { w: 25, h: 22, label: 'Power Transformer' },
  circuit_breaker:  { w: 8,  h: 6,  label: 'Circuit Breaker' },
  disconnect:       { w: 6,  h: 4,  label: 'Disconnect Switch' },
  switchgear:       { w: 30, h: 12, label: 'Switchgear / MCC' },
  capacitor_bank:   { w: 16, h: 12, label: 'Capacitor Bank' },
  reactor:          { w: 12, h: 12, label: 'Reactor' },
  generator:        { w: 30, h: 15, label: 'Generator' },
  motor:            { w: 8,  h: 8,  label: 'Motor' },
  instrument:       { w: 3,  h: 3,  label: 'Instrument Transformer' },
  arrester:         { w: 2,  h: 2,  label: 'Surge Arrester' },
  load:             { w: 8,  h: 6,  label: 'Load' },
  control_building: { w: 40, h: 20, label: 'Control Building' },
  default:          { w: 10, h: 8,  label: 'Equipment' },
};

/**
 * Horizontal clearance to unguarded live parts outdoors, by system voltage (kV → ft). Applied as a setback on
 * every side of the footprint. It keeps people on foot away from live parts; it is not the working space in
 * front of equipment (OSHA 1910.303, NEC 110.34), which is deeper.
 *
 * National Grid ESB 752, figure 2, row E: 3 ft 4 in at 2.4 to 7.2 kV, 3 ft 6 in at 12 and 13.2 kV, 3 ft 9 in at 23 kV,
 * 4 ft at 34.5 kV, 4 ft 11 in at 69 kV, 6 ft 1 in at 115 kV, 6 ft 8 in at 138 kV, 7 ft 4 in to 10 ft at 230 kV,
 * 11 ft 8 in at 345 kV. The rows here are at or above it.
 */
export const CLEARANCE_TABLE_FT = [
  { kv: 1,   ft: 3 },
  { kv: 15,  ft: 3.5 },
  { kv: 35,  ft: 4 },
  { kv: 69,  ft: 6 },
  { kv: 115, ft: 8 },
  { kv: 138, ft: 9 },
  { kv: 161, ft: 10 },
  { kv: 230, ft: 13 },
  { kv: 345, ft: 18 },
  { kv: 500, ft: 25 },
];

// ---------------------------------------------------------------------------
// Classification & lookups
// ---------------------------------------------------------------------------

/**
 * Map a component type/subtype string to a footprint class key.
 * @param {string} typeOrSubtype
 * @returns {string} A key of EQUIPMENT_FOOTPRINTS
 */
export function classifyEquipment(typeOrSubtype) {
  const s = String(typeOrSubtype || '').toLowerCase();
  if (/transformer/.test(s) && !/instrument|potential|current|\bct\b|\bpt\b/.test(s)) return 'transformer';
  if (/breaker/.test(s)) return 'circuit_breaker';
  if (/disconnect|switch(?!gear|board)|isolator/.test(s)) return 'disconnect';
  if (/switchgear|mcc|switchboard|panel/.test(s)) return 'switchgear';
  if (/capacitor/.test(s)) return 'capacitor_bank';
  if (/reactor|inductor/.test(s)) return 'reactor';
  if (/generator|genset/.test(s)) return 'generator';
  if (/motor/.test(s)) return 'motor';
  if (/arrester|surge/.test(s)) return 'arrester';
  if (/\bct\b|\bpt\b|instrument|potential transformer|current transformer|meter/.test(s)) return 'instrument';
  if (/control[ _](building|house)|relay[ _]house/.test(s)) return 'control_building';
  if (/load|motor_controller/.test(s)) return 'load';
  return 'default';
}

/** Footprint for an equipment class key (falls back to default). */
export function footprintFor(typeKey) {
  return EQUIPMENT_FOOTPRINTS[typeKey] || EQUIPMENT_FOOTPRINTS.default;
}

/**
 * Clearance to live parts (ft) for a system voltage (kV): the first row at or
 * above it, so 34.5 kV takes the 35 kV row. Above the last row it returns that
 * row's setback, which is too small; generateLayout() warns about it.
 */
export function clearanceForVoltage(kv) {
  const v = Number(kv) || 0;
  return (CLEARANCE_TABLE_FT.find(row => v <= row.kv) || CLEARANCE_TABLE_FT.at(-1)).ft;
}

// ---------------------------------------------------------------------------
// One-line extraction
// ---------------------------------------------------------------------------

/** Component types that are not placeable footprints (lanes, connections, notes and the utility). */
const NON_PLACEABLE = /^(bus|busbar|busway|cable|line|feeder|annotation|text_box|dimension|sheet|sheet_link|link|link_source|link_target|node|subsystem|block|pin|source|utility|utility_source)$/i;

/** Types of this page for a component of the One-Line. What isn't here is placed as "Other". */
const YARD_TYPES = {
  transformer: 'transformer', circuit_breaker: 'circuit_breaker', disconnect: 'disconnect_switch', switchgear: 'switchgear', capacitor_bank: 'capacitor_bank', reactor: 'reactor',
  generator: 'generator', motor: 'motor', arrester: 'surge_arrester', instrument: 'instrument_transformer', control_building: 'control_building',
};
const INDOORS = /^(relay|relay_.*|overcurrent_relay|meter|ct_switch)$/i;

/** The type in the list of this page. @param {string} type a type of this page or of the One-Line @param {string} [family] its wider type there, for a subtype such as "two_winding" */
export function yardType(type, family = '') {
  const text = String(type || '');
  if (/^(ct|vt|pt|pt_vt)$/i.test(text)) return 'instrument_transformer';
  if (/recloser/i.test(text)) return 'circuit_breaker';
  if (/motor_(controller|starter)|^vfd$|starter|^ats$/i.test(text)) return 'other';
  return YARD_TYPES[/** @type {'transformer'} */ (classifyEquipment(text))] || (family ? yardType(family) : 'other');
}

/** The highest voltage a component carries, in kV, or 0. A transformer stands with the equipment of its high side. @param {any} component */
function componentKv(component) {
  const holders = [component, component.props].filter(item => item && typeof item === 'object');
  const read = (/** @type {string[]} */ keys, asKv = false) => holders.flatMap(holder => keys.map(key => toBaseKV(asKv ? { kV: holder[key] } : holder[key]))).filter(kv => Number.isFinite(kv) && kv > 0);
  const sides = /transformer/i.test(`${component.type} ${component.subtype}`) ? read(['volts_primary', 'voltage_primary', 'volts_secondary', 'voltage_secondary']) : [];
  const own = read(['voltage', 'volts', 'rated_voltage']);
  const base = read(['kV', 'kv', 'baseKV'], true);
  return Math.max(0, ...(sides.length ? [...sides, ...own] : own.length ? own.slice(0, 1) : base.slice(0, 1)));
}

/**
 * Flatten a one-line model into a placeable equipment list.
 * @param {Object} oneLine - { sheets: [{ components: [...] }] } or { components: [...] }
 * @returns {Array<{id:string, tag:string, type:string, voltageKv:number}>}
 */
export function extractEquipment(oneLine) {
  if (!oneLine || typeof oneLine !== 'object') return [];
  const sheets = Array.isArray(oneLine.sheets) ? oneLine.sheets
    : Array.isArray(oneLine.components) ? [{ components: oneLine.components }]
    : [];
  const out = [];
  for (const sheet of sheets) {
    const comps = Array.isArray(sheet?.components) ? sheet.components : [];
    for (const c of comps) {
      const type = c.subtype || c.type || '';
      if (!type || NON_PLACEABLE.test(String(c.type || '')) || NON_PLACEABLE.test(String(type))) continue;
      out.push({
        id: c.id || c.ref || c.label || `EQ${out.length + 1}`,
        tag: c.ref || c.tag || c.label || c.id || `EQ${out.length + 1}`,
        type,
        ...(c.type && c.type !== type ? { family: c.type } : {}),
        voltageKv: componentKv(c),
      });
    }
  }
  return out;
}

/**
 * The equipment of the One-Line in the types of this page, and what needs a look.
 * @param {any} oneLine
 * @returns {{ equipment: Array<{ id: string, tag: string, type: string, voltageKv: number }>, other: string[], indoors: string[] }}
 *   `other` have no type here and get a general footprint. `indoors` are relays and meters, which stand in a building and are left out.
 */
export function importEquipment(oneLine) {
  const found = extractEquipment(oneLine);
  const indoors = found.filter(item => INDOORS.test(item.type));
  const equipment = found.filter(item => !indoors.includes(item)).map(({ family, ...item }) => ({ ...item, type: yardType(item.type, family) }));
  return { equipment, other: equipment.filter(item => item.type === 'other').map(item => item.tag), indoors: indoors.map(item => item.tag) };
}

// ---------------------------------------------------------------------------
// Layout generation
// ---------------------------------------------------------------------------

/**
 * Generate a deterministic 2D substation layout from an equipment list.
 *
 * @param {Array<{id,tag,type,voltageKv}>} equipment
 * @param {Object} [opts]
 * @param {number} [opts.aisle=AISLE_FT]
 * @param {number} [opts.margin=MARGIN_FT]
 * @returns {SubstationLayout}
 */
export function generateLayout(equipment, opts = {}) {
  const aisle = Number.isFinite(opts.aisle) ? opts.aisle : AISLE_FT;
  const margin = Number.isFinite(opts.margin) ? opts.margin : MARGIN_FT;

  const list = (equipment || []).filter(e => e && e.type);
  // Group by voltage level (descending → HV lane at top).
  const byKv = new Map();
  for (const e of list) {
    const kv = Number(e.voltageKv) || 0;
    if (!byKv.has(kv)) byKv.set(kv, []);
    byKv.get(kv).push(e);
  }
  const voltages = [...byKv.keys()].sort((a, b) => b - a);

  const footprints = [];
  const lanes = [];
  let y = margin;

  for (let laneIdx = 0; laneIdx < voltages.length; laneIdx++) {
    const kv = voltages[laneIdx];
    const items = byKv.get(kv);
    const setback = clearanceForVoltage(kv);
    let x = margin;
    let laneHeight = 0;

    for (const e of items) {
      const key = classifyEquipment(e.type);
      const fp = footprintFor(key);
      const envW = fp.w + 2 * setback;
      const envH = fp.h + 2 * setback;
      footprints.push({
        id: e.id,
        tag: e.tag,
        type: e.type,
        typeKey: key,
        label: fp.label,
        voltageKv: kv,
        lane: laneIdx,
        // footprint sits centred inside its clearance envelope
        x: x + setback,
        y: y + setback,
        w: fp.w,
        h: fp.h,
        envX: x,
        envY: y,
        envW,
        envH,
        setback,
      });
      x += envW + aisle;
      if (envH > laneHeight) laneHeight = envH;
    }

    lanes.push({ voltageKv: kv, y, height: laneHeight, width: Math.max(0, x - aisle - margin), count: items.length });
    y += laneHeight + Math.max(15, setback * 1.5); // inter-lane gap
  }

  // Bounding box of all clearance envelopes.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const f of footprints) {
    minX = Math.min(minX, f.envX);
    minY = Math.min(minY, f.envY);
    maxX = Math.max(maxX, f.envX + f.envW);
    maxY = Math.max(maxY, f.envY + f.envH);
  }
  if (!footprints.length) { minX = minY = 0; maxX = maxY = 0; }
  const boundingBox = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };

  // Fence offset from the highest-voltage clearance, plus a safety margin.
  const maxKv = voltages.length ? voltages[0] : 0;
  const fenceSetback = clearanceForVoltage(maxKv) + 10;
  const fence = {
    x: minX - fenceSetback,
    y: minY - fenceSetback,
    width: boundingBox.width + 2 * fenceSetback,
    height: boundingBox.height + 2 * fenceSetback,
  };

  // Ground-grid polygon extends beyond the fence.
  const g = GROUND_GRID_MARGIN_FT;
  const gx = fence.x - g, gy = fence.y - g;
  const gw = fence.width + 2 * g, gh = fence.height + 2 * g;
  const groundGridPolygon = [
    { x: gx, y: gy },
    { x: gx + gw, y: gy },
    { x: gx + gw, y: gy + gh },
    { x: gx, y: gy + gh },
  ];

  const siteBoundary = {
    width: fence.width + 2 * margin,
    height: fence.height + 2 * margin,
  };

  const warnings = [];
  if (!footprints.length) {
    warnings.push('There is no equipment to place.');
  }
  if (voltages.length > 4) {
    warnings.push(`${voltages.length} voltage levels were found. Check that the rows match the buses you want.`);
  }
  const tags = items => items.map(f => f.tag).join(', ');
  const noVoltage = footprints.filter(f => !(f.voltageKv > 0));
  if (noVoltage.length) {
    warnings.push(`No voltage for ${tags(noVoltage)}. The smallest clearance is drawn, which may be too small. Enter the voltage and run again.`);
  }
  const maxTableKv = CLEARANCE_TABLE_FT.at(-1).kv;
  const aboveTable = footprints.filter(f => f.voltageKv > maxTableKv);
  if (aboveTable.length) {
    warnings.push(`The clearances here stop at ${maxTableKv} kV. ${tags(aboveTable)} needs more than the ${CLEARANCE_TABLE_FT.at(-1).ft} ft drawn; use the project's own clearances.`);
  }
  if (footprints.some(f => f.typeKey === 'default')) {
    warnings.push(`${tags(footprints.filter(f => f.typeKey === 'default'))}: no type, so a general footprint of ${EQUIPMENT_FOOTPRINTS.default.w} x ${EQUIPMENT_FOOTPRINTS.default.h} ft is drawn. Pick a type if one fits.`);
  }

  return {
    footprints,
    lanes,
    voltages,
    boundingBox,
    fence,
    siteBoundary,
    groundGridPolygon,
    maxVoltageKv: maxKv,
    equipmentCount: footprints.length,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Top-level study runner
// ---------------------------------------------------------------------------

/**
 * Run the substation layout study. Provide equipment directly, or a one-line
 * model to extract it from.
 *
 * @param {Object} [config]
 * @param {Array} [config.equipment] - Explicit equipment list.
 * @param {Object} [config.oneLine] - One-line model to extract equipment from.
 * @param {Object} [config.opts] - Layout options (aisle, margin).
 * @returns {SubstationLayout & {inputs:Object}}
 */
export function runSubstationLayout(config = {}) {
  let equipment = Array.isArray(config.equipment) ? config.equipment : null;
  if (!equipment && config.oneLine) equipment = extractEquipment(config.oneLine);
  if (!equipment || equipment.length === 0) {
    throw new Error('No equipment available. Provide an equipment list or a one-line diagram with placeable apparatus.');
  }
  const layout = generateLayout(equipment, config.opts || {});
  return { inputs: { equipment, opts: config.opts || {} }, ...layout };
}
