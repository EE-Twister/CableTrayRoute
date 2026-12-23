/**
 * Prefabrication Spool Sheet Generator
 *
 * Groups cable tray segments into prefabricated assemblies ("spools") based on
 * area, elevation, and connectivity, then generates per-spool material lists
 * with straight sections, fittings, support brackets, and assigned cables.
 *
 * Industry background:
 *   BIMForum LOD defines LOD 400 model elements as carrying fabrication,
 *   assembly, and installation information. Trimble SysQue literature describes
 *   data-rich LOD 400 MEP constructible models in Revit. The grouping strategy
 *   below is a planning heuristic, not a prescribed standard method.
 *
 * References:
 *   NEMA BI-50016-2024 (formerly NEMA VE 2) - Cable Tray Installation Guidelines
 *   BICSI TDMM 15th edition, Chapter 6 - Horizontal Distribution Systems
 *   BIMForum Level of Development Specification - LOD 400 fabrication context
 *   Trimble SysQue product literature - LOD 400 MEP constructible modeling
 */

import { extractRacewayIds } from './conduitFill.mjs';
import { fieldJoints, splitTraysForShipping, supportCount } from './spoolSplit.mjs';
import { cableRacewayPlaces } from './racewayAssignments.mjs';
import { trayInsideWidthIn } from './trayFill.mjs';
import { cableFrom, cableLengthFt, cableRunCount, cableTo } from './cableScheduleFields.mjs';

/** Support spacing (ft) used until the page gives another. */
export const DEFAULT_SUPPORT_SPACING_FT = 10;

/** Standard tray section length (ft). */
const DEFAULT_SECTION_LEN = 12;

/** Typical self-weight of a tray (lbs/ft) used when cable weight is unknown. */
const TRAY_SELF_WEIGHT_LB_FT = 2;

const DEFAULT_SPLICE_PLATE_PAIRS_PER_JOINT = 1;
const DEFAULT_CLAMP_KITS_PER_SUPPORT = 2;
const DEFAULT_GROUND_JUMPERS_PER_JOINT = 1;
const DEFAULT_EXPANSION_FITTING_INTERVAL_FT = 100;
const DEFAULT_FIELD_CUT_ALLOWANCE_PCT = 5;
const DEFAULT_SPARE_HARDWARE_PCT = 10;

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

function trayLength(tray) {
  const dx = (parseFloat(tray.end_x) || 0) - (parseFloat(tray.start_x) || 0);
  const dy = (parseFloat(tray.end_y) || 0) - (parseFloat(tray.start_y) || 0);
  const dz = (parseFloat(tray.end_z) || 0) - (parseFloat(tray.start_z) || 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Average Z (elevation) of a tray segment. */
function trayElevation(tray) {
  return ((parseFloat(tray.start_z) || 0) + (parseFloat(tray.end_z) || 0)) / 2;
}

/** Midpoint of a tray segment (used for grouping). */
function trayMidpoint(tray) {
  return {
    x: ((parseFloat(tray.start_x) || 0) + (parseFloat(tray.end_x) || 0)) / 2,
    y: ((parseFloat(tray.start_y) || 0) + (parseFloat(tray.end_y) || 0)) / 2,
    z: ((parseFloat(tray.start_z) || 0) + (parseFloat(tray.end_z) || 0)) / 2,
  };
}

function getTrayId(tray) {
  return tray.tray_id || tray.id || '';
}

// ---------------------------------------------------------------------------
// Spool grouping logic
// ---------------------------------------------------------------------------

/**
 * Assign trays to spool groups based on:
 *   1. Elevation band  (rounded to nearest 2 ft)
 *   2. Width match     (trays of the same width group together)
 *   3. Spatial proximity in plan (grid cell 20 ft × 20 ft)
 *
 * @param {object[]} trays   Raceway schedule rows.
 * @param {object}   options
 * @param {number}   [options.gridCellFt=20]       Grouping grid cell size (ft).
 * @param {number}   [options.elevBandFt=2]        Elevation band rounding (ft).
 * @param {number}   [options.maxSpoolSegments=10] Max segments per spool.
 * @param {boolean}  [options.splitLongRuns]       Also start a new spool at the shipping length.
 * @returns {Map<string, object[]>}  Map of spoolKey → array of trays.
 */
function assignSpools(trays, options = {}) {
  const gridCell = options.gridCellFt    ?? 20;
  const elevBand = options.elevBandFt    ?? 2;
  const maxSegs  = options.maxSpoolSegments ?? 10;

  const spoolMap = new Map();

  for (const tray of trays) {
    const mid  = trayMidpoint(tray);
    const elev = trayElevation(tray);
    const w    = Math.round(trayInsideWidthIn(tray) || 12);

    const gridX = Math.floor(mid.x / gridCell);
    const gridY = Math.floor(mid.y / gridCell);
    const band  = Math.round(elev / elevBand);

    let spoolKey = `W${w}-E${band}-G${gridX}_${gridY}`;

    // If the current group is full, append a sequence suffix
    let seq = 0;
    while (true) {
      const key = seq === 0 ? spoolKey : `${spoolKey}-${seq}`;
      if (!spoolMap.has(key)) {
        spoolMap.set(key, [tray]);
        break;
      }
      const group = spoolMap.get(key);
      const fits = !options.splitLongRuns || group.reduce((sum, member) => sum + trayLength(member), trayLength(tray)) <= options.maxShippingLengthFt + 1e-6;
      if (group.length < maxSegs && fits) {
        group.push(tray);
        break;
      }
      seq++;
    }
  }

  return spoolMap;
}

// ---------------------------------------------------------------------------
// Per-spool material calculation
// ---------------------------------------------------------------------------

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function withSpares(quantity, sparePct) {
  const number = positiveNumber(quantity, 0);
  if (number <= 0) return 0;
  return Math.ceil(number * (1 + positiveNumber(sparePct, DEFAULT_SPARE_HARDWARE_PCT) / 100));
}

function calculateHardware(spool, opts = {}) {
  const spareHardwarePct = positiveNumber(opts.spareHardwarePct, DEFAULT_SPARE_HARDWARE_PCT);
  const sectionJointCount = Math.max(0, spool.straightSections - 1) + (spool.fieldJointCount || 0);
  const splicePlatePairsPerJoint = positiveNumber(
    opts.splicePlatePairsPerJoint,
    DEFAULT_SPLICE_PLATE_PAIRS_PER_JOINT
  );
  const clampKitsPerSupport = positiveNumber(opts.clampKitsPerSupport, DEFAULT_CLAMP_KITS_PER_SUPPORT);
  const groundJumpersPerJoint = positiveNumber(
    opts.groundJumpersPerJoint,
    DEFAULT_GROUND_JUMPERS_PER_JOINT
  );
  const expansionFittingIntervalFt = positiveNumber(
    opts.expansionFittingIntervalFt,
    DEFAULT_EXPANSION_FITTING_INTERVAL_FT
  );
  const fieldCutAllowancePct = positiveNumber(
    opts.fieldCutAllowancePct,
    DEFAULT_FIELD_CUT_ALLOWANCE_PCT
  );
  const fieldCutAllowanceFt = +(spool.totalLengthFt * fieldCutAllowancePct / 100).toFixed(2);

  const baseSplicePlatePairs = Math.ceil(sectionJointCount * splicePlatePairsPerJoint);
  const baseClampKits = Math.ceil(spool.bracketCount * clampKitsPerSupport);
  const baseGroundJumpers = Math.ceil(sectionJointCount * groundJumpersPerJoint);
  const baseExpansionFittings = spool.pieceExpansionFittings ?? (expansionFittingIntervalFt > 0
    ? Math.floor(spool.totalLengthFt / expansionFittingIntervalFt)
    : 0);

  const items = [
    {
      item: 'Straight tray sections',
      quantity: spool.straightSections,
      baseQuantity: spool.straightSections,
      spareQuantity: 0,
      unit: 'ea',
      basis: `${spool.totalLengthFt.toFixed(1)} ft run / standard section length`,
    },
    {
      item: 'Splice plate pairs',
      quantity: withSpares(baseSplicePlatePairs, spareHardwarePct),
      baseQuantity: baseSplicePlatePairs,
      spareQuantity: Math.max(0, withSpares(baseSplicePlatePairs, spareHardwarePct) - baseSplicePlatePairs),
      unit: 'pair',
      basis: `${sectionJointCount} section joint${sectionJointCount === 1 ? '' : 's'} x ${splicePlatePairsPerJoint} pair/joint + spares`,
    },
    {
      item: 'Cable tray clamp kits',
      quantity: withSpares(baseClampKits, spareHardwarePct),
      baseQuantity: baseClampKits,
      spareQuantity: Math.max(0, withSpares(baseClampKits, spareHardwarePct) - baseClampKits),
      unit: 'kit',
      basis: `${spool.bracketCount} support bracket${spool.bracketCount === 1 ? '' : 's'} x ${clampKitsPerSupport} kit/support + spares`,
    },
    {
      item: 'Grounding jumpers',
      quantity: withSpares(baseGroundJumpers, spareHardwarePct),
      baseQuantity: baseGroundJumpers,
      spareQuantity: Math.max(0, withSpares(baseGroundJumpers, spareHardwarePct) - baseGroundJumpers),
      unit: 'ea',
      basis: `${sectionJointCount} section joint${sectionJointCount === 1 ? '' : 's'} x ${groundJumpersPerJoint} jumper/joint + spares`,
    },
    {
      item: 'Expansion fittings',
      quantity: withSpares(baseExpansionFittings, spareHardwarePct),
      baseQuantity: baseExpansionFittings,
      spareQuantity: Math.max(0, withSpares(baseExpansionFittings, spareHardwarePct) - baseExpansionFittings),
      unit: 'ea',
      basis: expansionFittingIntervalFt > 0
        ? `One every ${expansionFittingIntervalFt} ft of tray run + spares`
        : 'Disabled',
    },
    {
      item: 'Field-cut allowance',
      quantity: fieldCutAllowanceFt,
      baseQuantity: fieldCutAllowanceFt,
      spareQuantity: 0,
      unit: 'ft',
      basis: `${fieldCutAllowancePct}% of tray run length`,
    },
  ];

  return {
    sectionJointCount,
    splicePlatePairs: items[1].quantity,
    clampKits: items[2].quantity,
    groundJumpers: items[3].quantity,
    expansionFittings: items[4].quantity,
    fieldCutAllowanceFt,
    materialLengthWithAllowanceFt: +(spool.totalLengthFt + fieldCutAllowanceFt).toFixed(2),
    spareHardwarePct,
    items,
  };
}

/**
 * Calculate materials for a single spool assembly.
 *
 * @param {string}   spoolId   Human-readable spool identifier.
 * @param {object[]} trays     Tray segments in this spool.
 * @param {object[]} cables    All cables (filtered by route_preference).
 * @param {object}   opts
 * @param {number}   [opts.sectionLengthFt=12]  Standard section length.
 * @returns {SpoolSheet}
 *
 * @typedef {{
 *   spoolId:         string,
 *   trayCount:       number,
 *   totalLengthFt:   number,
 *   width_in:        number,
 *   straightSections: number,
 *   bracketCount:    number,
 *   estimatedWeight: number,
 *   cables:          SpoolCable[],
 *   trayIds:         string[],
 * }} SpoolSheet
 *
 * @typedef {{
 *   cable_tag: string,
 *   from:      string,
 *   to:        string,
 *   lengthFt:  number,
 *   lengthEstimated: boolean, true when the schedule has no length and lengthFt is this spool's tray
 * }} SpoolCable
 */
function calcSpoolSheet(spoolId, trays, cables, opts = {}) {
  const sectionLen = opts.sectionLengthFt ?? DEFAULT_SECTION_LEN;

  let totalLengthFt = 0;
  const trayIds = [];

  for (const t of trays) {
    const len = trayLength(t);
    totalLengthFt += len;
    trayIds.push(getTrayId(t));
  }

  const width_in = trayInsideWidthIn(trays[0] || {}) || 12;

  // Straight sections: each tray segment is cut from whole sections, so round up per
  // segment (three 5 ft segments need 3 sections, not ceil(15/12) = 2).
  const straightSections = trays.reduce((sum, t) => {
    const len = trayLength(t);
    return len > 0 ? sum + Math.ceil(len / sectionLen) : sum;
  }, 0);

  // Support brackets: one per support spacing, minimum 2 per segment
  const spacing = opts.supportSpacingFt > 0 ? opts.supportSpacingFt : DEFAULT_SUPPORT_SPACING_FT;
  let bracketCount = 0;
  for (const t of trays) {
    bracketCount += t.spool_piece ? t.spool_piece.supports : supportCount(trayLength(t), spacing);
  }

  // Estimated tray weight (lbs)
  const selfWeightPerFt = TRAY_SELF_WEIGHT_LB_FT + (width_in - 12) * 0.05;
  const estimatedWeight = Math.round(totalLengthFt * selfWeightPerFt);

  // Cables assigned to any tray in this spool
  const trayIdSet = new Set(trays.map(t => t.spool_piece?.run ?? getTrayId(t)));
  const spoolCables = [];
  for (const cable of cables) {
    const assigned = cableRacewayPlaces(cable, [
      ...extractRacewayIds(cable),
      ...String(cable.route_preference ?? '').split(/[,;|>\n]+/).map(id => id.trim()).filter(Boolean),
    ]).ids;
    if (assigned.some(id => trayIdSet.has(id))) {
      // The scheduled length, else the tray in this spool, which the cable is at least as long as
      const scheduledFt = cableLengthFt(cable);
      const cableLenFt = scheduledFt || totalLengthFt;
      spoolCables.push({
        cable_tag: cable.cable_tag || cable.tag || cable.id || '—',
        from:      cableFrom(cable) || '—',
        to:        cableTo(cable) || '—',
        lengthFt:  +cableLenFt.toFixed(1),
        lengthEstimated: !scheduledFt,
      });
    }
  }

  const spool = {
    spoolId,
    trayCount:        trays.length,
    totalLengthFt:    +totalLengthFt.toFixed(2),
    width_in,
    straightSections,
    bracketCount,
    estimatedWeight,
    cables:           spoolCables,
    trayIds,
  };

  const pieces = trays.some(t => t.spool_piece) && {
    fieldJointCount: fieldJoints(trays),
    pieceExpansionFittings: trays.reduce((sum, t) => sum + (t.spool_piece?.expansionFittings || 0), 0),
  };

  return {
    ...spool,
    hardware: calculateHardware({ ...spool, ...pieces }, opts),
  };
}

/** The rows to group: the trays, or their pieces when long runs are cut for shipping. */
export function piecesOf(trays, options = {}) {
  if (!options.splitLongRuns || !(options.maxShippingLengthFt > 0)) return trays;
  if (trays.every(tray => tray.spool_piece)) return trays;
  return splitTraysForShipping(trays, {
    maxShippingLengthFt: options.maxShippingLengthFt,
    sectionLengthFt: options.sectionLengthFt > 0 ? options.sectionLengthFt : DEFAULT_SECTION_LEN,
    supportSpacingFt: options.supportSpacingFt > 0 ? options.supportSpacingFt : DEFAULT_SUPPORT_SPACING_FT,
    expansionFittingIntervalFt: positiveNumber(options.expansionFittingIntervalFt, DEFAULT_EXPANSION_FITTING_INTERVAL_FT),
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Generate spool sheets for a complete tray installation.
 *
 * @param {object[]} trays   Raceway schedule rows.
 * @param {object[]} cables  Cable schedule rows.
 * @param {object}   options
 * @param {number}   [options.gridCellFt=20]        Grouping grid cell size (ft).
 * @param {number}   [options.elevBandFt=2]          Elevation band (ft).
 * @param {number}   [options.maxSpoolSegments=10]   Max tray segments per spool.
 * @param {number}   [options.sectionLengthFt=12]    Standard section length (ft).
 * @param {number}   [options.supportSpacingFt=10]   Support spacing (ft).
 * @param {boolean}  [options.splitLongRuns=false]   Cut runs that are longer than maxShippingLengthFt.
 * @param {number}   [options.maxShippingLengthFt]   Longest spool that can be shipped (ft).
 * @returns {{ spools: SpoolSheet[], summary: SpoolSummary }}
 *
 * @typedef {{
 *   spoolCount:         number,
 *   totalTrays:         number,
 *   totalLengthFt:      number,
 *   totalSections:      number,
 *   totalBrackets:      number,
 *   totalEstimatedWeight: number,
 *   totalCableEntries:  number,
 *   totalSplicePlatePairs: number,
 *   totalClampKits: number,
 *   totalGroundJumpers: number,
 *   totalExpansionFittings: number,
 *   totalFieldCutAllowanceFt: number,
 *   totalMaterialLengthWithAllowanceFt: number,
 * }} SpoolSummary
 */
export function generateSpoolSheets(trays, cables, options = {}) {
  if (!Array.isArray(trays) || trays.length === 0) {
    return {
      spools: [],
      summary: {
        spoolCount: 0, totalTrays: 0, totalLengthFt: 0,
        totalSections: 0, totalBrackets: 0, totalEstimatedWeight: 0,
        totalCableEntries: 0,
        totalSplicePlatePairs: 0, totalClampKits: 0, totalGroundJumpers: 0,
        totalExpansionFittings: 0, totalFieldCutAllowanceFt: 0,
        totalMaterialLengthWithAllowanceFt: 0,
      },
    };
  }

  const safeCables = Array.isArray(cables) ? cables : [];
  const spoolMap   = assignSpools(piecesOf(trays, options), options);

  // Build spool IDs with a human-friendly counter prefix
  let counter = 1;
  const spools = [];
  for (const [, segList] of spoolMap) {
    const id = `SP-${String(counter).padStart(3, '0')}`;
    counter++;
    spools.push(calcSpoolSheet(id, segList, safeCables, options));
  }

  // Sort by spool ID for stable ordering
  spools.sort((a, b) => a.spoolId.localeCompare(b.spoolId));

  const summary = spools.reduce((acc, s) => {
    acc.totalTrays            += s.trayCount;
    acc.totalLengthFt         += s.totalLengthFt;
    acc.totalSections         += s.straightSections;
    acc.totalBrackets         += s.bracketCount;
    acc.totalEstimatedWeight  += s.estimatedWeight;
    acc.totalCableEntries     += s.cables.length;
    acc.totalSplicePlatePairs += s.hardware?.splicePlatePairs || 0;
    acc.totalClampKits        += s.hardware?.clampKits || 0;
    acc.totalGroundJumpers    += s.hardware?.groundJumpers || 0;
    acc.totalExpansionFittings += s.hardware?.expansionFittings || 0;
    acc.totalFieldCutAllowanceFt += s.hardware?.fieldCutAllowanceFt || 0;
    acc.totalMaterialLengthWithAllowanceFt += s.hardware?.materialLengthWithAllowanceFt || s.totalLengthFt;
    return acc;
  }, {
    spoolCount:            spools.length,
    totalTrays:            0,
    totalLengthFt:         0,
    totalSections:         0,
    totalBrackets:         0,
    totalEstimatedWeight:  0,
    totalCableEntries:     0,
    totalSplicePlatePairs: 0,
    totalClampKits:        0,
    totalGroundJumpers:    0,
    totalExpansionFittings: 0,
    totalFieldCutAllowanceFt: 0,
    totalMaterialLengthWithAllowanceFt: 0,
  });

  summary.totalLengthFt = +summary.totalLengthFt.toFixed(2);
  summary.totalFieldCutAllowanceFt = +summary.totalFieldCutAllowanceFt.toFixed(2);
  summary.totalMaterialLengthWithAllowanceFt = +summary.totalMaterialLengthWithAllowanceFt.toFixed(2);

  return { spools, summary };
}

// ---------------------------------------------------------------------------
// Cable Procurement / Ordered-Length Planning
// ---------------------------------------------------------------------------

/**
 * Build a cable procurement schedule from routed cable lengths.
 *
 * Groups cables by conductor specification (conductors × size × cable_type),
 * applies a field-trim allowance per IEEE 1185 §6.4, then uses a
 * first-fit-decreasing bin-packing algorithm to assign cables to standard
 * reel lengths — minimising offcut waste.
 *
 * @param {Array<{cable: string, total_length: number}>} routeResults
 *   Batch routing results. Each entry must have `.cable` (tag) and
 *   `.total_length` (routed length in ft).
 *
 * @param {Array<{name?: string, tag?: string, cable_tag?: string,
 *   conductors?: number|string, conductor_size?: string, cable_type?: string,
 *   pull_allowance_pct?: number}>} cableList
 *   Full cable schedule. Matched by tag/name.
 *
 * @param {number[]} [reelCatalog=[500,1000,2000,5000]]
 *   Available standard reel lengths in feet, sorted ascending.
 *
 * @returns {Array<{
 *   reelSpec: string,
 *   conductorSpec: string,
 *   standardLengthFt: number,
 *   cableAssignments: Array<{cableTag: string, routedLengthFt: number,
 *                            addedAllowanceFt: number, totalCutFt: number}>,
 *   offcutFt: number,
 *   reelUtilizationPct: number,
 * }>} One entry per reel, sorted by conductorSpec then reel number.
 */
export function buildCableProcurementSchedule(
  routeResults = [],
  cableList = [],
  reelCatalog = [500, 1000, 2000, 5000]
) {
  if (!Array.isArray(routeResults)) return [];
  const catalog = [...reelCatalog].sort((a, b) => a - b);
  const safeCableList = Array.isArray(cableList) ? cableList : [];
  const lookup = new Map(
    safeCableList.map(c => [c.name || c.tag || c.cable_tag, c])
  );

  // Build per-cable cut lengths with allowance
  const items = [];
  for (const r of routeResults) {
    if (!r || !r.cable || !Number.isFinite(parseFloat(r.total_length))) continue;
    const routedFt = parseFloat(r.total_length);
    const spec = lookup.get(r.cable) || {};
    const allowancePct = parseFloat(spec.pull_allowance_pct) || 10;
    const addedFt = routedFt * (allowancePct / 100);
    const cutFt = routedFt + addedFt;
    const conductors = spec.conductors || r.conductors || '';
    const size = spec.conductor_size || r.conductor_size || '';
    const cableType = (spec.cable_type || r.cable_type || 'Power').trim();
    const conductorSpec = [cableType, conductors, size].filter(Boolean).join(' ');
    // Each parallel run is a cut of its own.
    const runs = cableRunCount(spec);
    for (let run = 1; run <= runs; run += 1) {
      const cableTag = runs > 1 ? `${r.cable} (run ${run} of ${runs})` : r.cable;
      items.push({ cableTag, routedFt, addedFt, cutFt, conductorSpec });
    }
  }

  // Group by conductorSpec
  const specGroups = new Map();
  for (const item of items) {
    if (!specGroups.has(item.conductorSpec)) specGroups.set(item.conductorSpec, []);
    specGroups.get(item.conductorSpec).push(item);
  }

  const reels = [];

  for (const [conductorSpec, group] of specGroups) {
    // First-fit decreasing: sort cables by cut length descending
    const sorted = [...group].sort((a, b) => b.cutFt - a.cutFt);

    // Each reel: { standardLengthFt, remainingFt, assignments[] }
    const openReels = [];

    for (const item of sorted) {
      // Find the smallest reel that fits this cable
      let placed = false;
      for (const reel of openReels) {
        if (reel.remainingFt >= item.cutFt) {
          reel.assignments.push(item);
          reel.remainingFt -= item.cutFt;
          placed = true;
          break;
        }
      }

      if (!placed) {
        // Open a new reel: smallest standard length that fits
        const reelLen = catalog.find(l => l >= item.cutFt) ?? catalog[catalog.length - 1];
        const newReel = { standardLengthFt: reelLen, remainingFt: reelLen - item.cutFt, assignments: [item] };
        openReels.push(newReel);
      }
    }

    // Convert internal reels to output format
    openReels.forEach((reel, idx) => {
      const usedFt = reel.standardLengthFt - reel.remainingFt;
      reels.push({
        reelSpec: `${conductorSpec} — Reel ${idx + 1}`,
        conductorSpec,
        standardLengthFt: reel.standardLengthFt,
        cableAssignments: reel.assignments.map(a => ({
          cableTag: a.cableTag,
          routedLengthFt: +a.routedFt.toFixed(1),
          addedAllowanceFt: +a.addedFt.toFixed(1),
          totalCutFt: +a.cutFt.toFixed(1),
        })),
        offcutFt: +Math.max(0, reel.remainingFt).toFixed(1),
        reelUtilizationPct: +(usedFt / reel.standardLengthFt * 100).toFixed(1),
      });
    });
  }

  // Sort by conductorSpec then reelSpec for stable output
  reels.sort((a, b) => a.reelSpec.localeCompare(b.reelSpec));
  return reels;
}
