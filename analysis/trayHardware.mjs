/**
 * Tray Hardware BOM / Take-Off Generator
 *
 * Analyzes tray geometry to detect fittings (elbows, tees, crosses, reducers)
 * and calculates support bracket quantities based on NEMA VE 1 support spans.
 *
 * References:
 *   NEMA VE 1-2017 §4 — Load Classification / Support Spacing
 *   NEMA VE 2 — Cable Tray Installation Guidelines
 */

import { calcMaxSpan, missingWeightMessage, NEMA_LOAD_CLASSES } from './supportSpan.mjs';
import { generateQRDataURL, trayQRPayload } from './pullCards.mjs';
import { catalogAssignmentForRoute } from './routingCatalog.mjs';
import { trayInsideWidthIn } from './trayFill.mjs';
import { supportCount } from './spoolSplit.mjs';

/** Distance threshold (ft) for treating two endpoints as coincident. */
const COINCIDENCE_TOL = 0.5;

/** Angle thresholds in degrees for classifying bends. */
const STRAIGHT_ANGLE_TOL = 10;   // ≤10° deviation → straight (splice plate)
const ELBOW_ANGLE_MIN = 10;      // >10° and ≤100° → elbow
const ELBOW_ANGLE_MAX = 100;     // >100° → unusual, still counted as elbow

/**
 * Standard tray section length (ft). Fittings are typically sold separately
 * from straight sections that come in 10 ft or 12 ft lengths.
 */
const STANDARD_SECTION_LENGTH = 12;

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

function dist3(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function vec3(from, to) {
  return [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function mag3(v) {
  return Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
}

/**
 * Angle in degrees between two direction vectors.
 */
function angleDeg(v1, v2) {
  const m1 = mag3(v1);
  const m2 = mag3(v2);
  if (m1 === 0 || m2 === 0) return 0;
  const cosA = Math.max(-1, Math.min(1, dot3(v1, v2) / (m1 * m2)));
  return Math.acos(cosA) * (180 / Math.PI);
}

// ---------------------------------------------------------------------------
// Tray normalization
// ---------------------------------------------------------------------------

/**
 * Extract the two endpoint coordinates from a tray object.
 * Coordinates are expected in feet.
 */
function trayEndpoints(tray) {
  return {
    start: [
      parseFloat(tray.start_x) || 0,
      parseFloat(tray.start_y) || 0,
      parseFloat(tray.start_z) || 0,
    ],
    end: [
      parseFloat(tray.end_x) || 0,
      parseFloat(tray.end_y) || 0,
      parseFloat(tray.end_z) || 0,
    ],
  };
}

function trayLength(tray) {
  const { start, end } = trayEndpoints(tray);
  return dist3(start, end);
}

function trayDirection(tray) {
  const { start, end } = trayEndpoints(tray);
  return vec3(start, end);
}

function trayWidth(tray) {
  return trayInsideWidthIn(tray) || 0;
}

function trayMaterial(tray) {
  const material = tray.material || tray.tray_material || tray.raceway_material || 'Steel';
  return String(material).trim() || 'Steel';
}

// ---------------------------------------------------------------------------
// Junction detection
// ---------------------------------------------------------------------------

/**
 * Build a map of endpoint → [{ trayIndex, whichEnd, point }].
 * Two endpoints are grouped if they are within COINCIDENCE_TOL of each other.
 */
function buildJunctionMap(trays) {
  const entries = [];
  trays.forEach((tray, idx) => {
    const { start, end } = trayEndpoints(tray);
    entries.push({ trayIndex: idx, whichEnd: 'start', point: start });
    entries.push({ trayIndex: idx, whichEnd: 'end', point: end });
  });

  // Group endpoints by proximity
  const visited = new Set();
  const junctions = [];

  for (let i = 0; i < entries.length; i++) {
    if (visited.has(i)) continue;
    const group = [entries[i]];
    visited.add(i);
    for (let j = i + 1; j < entries.length; j++) {
      if (visited.has(j)) continue;
      if (dist3(entries[i].point, entries[j].point) <= COINCIDENCE_TOL) {
        group.push(entries[j]);
        visited.add(j);
      }
    }
    if (group.length >= 2) {
      junctions.push(group);
    }
  }

  return junctions;
}

/**
 * Distance from point p to segment a-b, and the fractional position along it.
 */
function pointToSegment(p, a, b) {
  const ab = vec3(a, b);
  const len2 = dot3(ab, ab);
  if (len2 === 0) return { distance: dist3(p, a), t: 0, length: 0 };
  const t = Math.max(0, Math.min(1, dot3(vec3(a, p), ab) / len2));
  const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return { distance: dist3(p, closest), t, length: Math.sqrt(len2) };
}

/**
 * Find branch junctions: tray ends that land on the INTERIOR of another tray (a
 * side branch off a continuous run). Such a point has no matching endpoint on the
 * run, so endpoint matching alone would miss the tee or cross it needs — or, when
 * two branches meet from opposite sides, mistake them for a straight splice.
 *
 * Every endpoint group (including lone endpoints) whose point lies on another
 * tray's interior becomes one fitting: a tee with one branch end, a cross with two.
 *
 * @param {Array<Object>} trays
 * @param {Array<Array>} junctionGroups  endpoint groups from buildJunctionMap
 * @returns {{ fittings: Array, absorbed: Set<Array> }} absorbed = junctionGroups
 *   already accounted for here, to be skipped by the ordinary classifier
 */
export function findBranchJunctions(trays, junctionGroups = []) {
  const grouped = new Set(junctionGroups.flatMap(group => group.map(e => `${e.trayIndex}:${e.whichEnd}`)));
  const groups = [...junctionGroups];
  trays.forEach((tray, trayIndex) => {
    const { start, end } = trayEndpoints(tray);
    [['start', start], ['end', end]].forEach(([whichEnd, point]) => {
      if (!grouped.has(`${trayIndex}:${whichEnd}`)) groups.push([{ trayIndex, whichEnd, point }]);
    });
  });

  const fittings = [];
  const absorbed = new Set();
  groups.forEach(group => {
    const point = group[0].point;
    const groupTrays = new Set(group.map(e => e.trayIndex));
    for (let runIdx = 0; runIdx < trays.length; runIdx++) {
      if (groupTrays.has(runIdx)) continue;
      const run = trayEndpoints(trays[runIdx]);
      const hit = pointToSegment(point, run.start, run.end);
      // Interior only: the run's own ends are handled by ordinary endpoint matching
      const endMargin = hit.length > 0 ? COINCIDENCE_TOL / hit.length : 0;
      if (!(hit.distance <= COINCIDENCE_TOL && hit.t > endMargin && hit.t < 1 - endMargin)) continue;

      const members = [runIdx, ...groupTrays];
      const widths = members.map(idx => trayWidth(trays[idx]));
      const materials = members.map(idx => trayMaterial(trays[idx]));
      const uniqueMaterials = [...new Set(materials)];
      const branchCount = group.length;
      fittings.push({
        at: point,
        type: branchCount === 1 ? 'tee' : branchCount === 2 ? 'cross' : `junction_${members.length}`,
        tray_ids: members.map(idx => trays[idx].tray_id || `tray_${idx}`),
        widths,
        materials,
        material: uniqueMaterials.length === 1 ? uniqueMaterials[0] : 'Mixed',
        basis: 'branch-on-run',
      });
      if (junctionGroups.includes(group)) absorbed.add(group);
      return;
    }
  });
  return { fittings, absorbed };
}

/**
 * Classify a junction based on how many trays meet and their angles.
 *
 * Returns one of:
 *   'splice_plate' — two trays, roughly collinear (≤10° deviation), same width
 *   'elbow'        — two trays, angle > 10°
 *   'reducer'      — two trays, collinear but different widths
 *   'tee'          — three trays meeting
 *   'cross'        — four trays meeting
 *   'junction_N'   — N > 4 trays (unusual)
 */
function classifyJunction(group, trays) {
  const n = group.length;

  // Direction vectors pointing AWAY from the junction for each tray
  const dirs = group.map(entry => {
    const tray = trays[entry.trayIndex];
    const rawDir = trayDirection(tray);
    // If this is the "end" endpoint, the direction away from junction
    // is reversed (from end toward start).
    if (entry.whichEnd === 'end') {
      return [-rawDir[0], -rawDir[1], -rawDir[2]];
    }
    return rawDir;
  });

  const widths = group.map(entry => trayWidth(trays[entry.trayIndex]));
  const materials = group.map(entry => trayMaterial(trays[entry.trayIndex]));
  const uniqueMaterials = [...new Set(materials)];
  const material = uniqueMaterials.length === 1 ? uniqueMaterials[0] : 'Mixed';
  const trayIds = group.map(entry => trays[entry.trayIndex].tray_id || `tray_${entry.trayIndex}`);

  if (n === 2) {
    const rawAngle = angleDeg(dirs[0], dirs[1]);
    const widthsDiffer = Math.abs(widths[0] - widths[1]) > 0.25;

    // Away-from-junction vectors for collinear trays point in opposite
    // directions (≈180°).  The "bend angle" experienced by the cable is
    // the supplement: bendAngle = 180 − rawAngle.
    const bendAngle = 180 - rawAngle;

    if (bendAngle <= STRAIGHT_ANGLE_TOL) {
      if (widthsDiffer) {
        return {
          type: 'reducer',
          tray_ids: trayIds,
          angle: Math.round(bendAngle * 10) / 10,
          widths,
          materials,
          material,
        };
      }
      return {
        type: 'splice_plate',
        tray_ids: trayIds,
        angle: Math.round(bendAngle * 10) / 10,
        widths,
        materials,
        material,
      };
    }
    // Angled junction → elbow.  Report the bend angle (e.g. 90° for a
    // right-angle turn).
    return {
      type: 'elbow',
      tray_ids: trayIds,
      angle: Math.round(bendAngle * 10) / 10,
      widths,
      materials,
      material,
    };
  }

  if (n === 3) {
    return { type: 'tee', tray_ids: trayIds, widths, materials, material };
  }

  if (n === 4) {
    return { type: 'cross', tray_ids: trayIds, widths, materials, material };
  }

  return { type: `junction_${n}`, tray_ids: trayIds, widths, materials, material };
}

// ---------------------------------------------------------------------------
// Support bracket calculation
// ---------------------------------------------------------------------------

/**
 * Supports for one tray: one at each end and between them, no further apart than the spacing (NEMA VE 2).
 * @param {number} segLength in ft
 * @param {number} spacing in ft
 */
function supportBracketCount(segLength, spacing) {
  return segLength <= 0 || spacing <= 0 ? 0 : supportCount(segLength, spacing);
}

// ---------------------------------------------------------------------------
// Straight section count
// ---------------------------------------------------------------------------

/**
 * Number of standard-length straight sections needed to cover a tray run.
 */
function straightSectionCount(segLength, sectionLen = STANDARD_SECTION_LENGTH) {
  if (segLength <= 0) return 0;
  return Math.ceil(segLength / sectionLen);
}

// ---------------------------------------------------------------------------
// Cover calculation
// ---------------------------------------------------------------------------

/**
 * What the Cover column of the Raceway Schedule says about a tray: 'none', 'ventilated', 'solid', or '' when it is blank.
 * @param {any} tray
 */
export function trayCover(tray) {
  const text = String(tray?.cover_condition ?? '').trim().toLowerCase();
  if (!text) return '';
  if (/no cover|none|open|uncovered/.test(text)) return 'none';
  return text.includes('vent') ? 'ventilated' : 'solid';
}

/** Cover sections for a tray, in the same length as the straight sections. */
function coverSectionCount(segLength, sectionLen = STANDARD_SECTION_LENGTH) {
  if (segLength <= 0) return 0;
  return Math.ceil(segLength / sectionLen);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Generate the tray hardware BOM from tray geometry.
 *
 * @param {Array<Object>} trays – array of tray objects with start_x/y/z,
 *   end_x/y/z, inside_width, tray_depth, tray_type, tray_id
 * @param {Object} [options]
 * @param {string} [options.loadClass='16A'] – NEMA load class for support span
 * @param {number} [options.cableLoadPerFt=0] – default cable weight lbs/ft when
 *   per-tray data is unavailable (0 uses rated load for max span)
 * @param {Object} [options.trayWeights] – map of tray_id → cable lbs/ft, or a
 *   trayCableLoad() result, whose missing cable weights are reported
 * @param {'schedule' | 'all' | 'none'} [options.covers='schedule'] – covers for the trays whose Cover
 *   column asks for one, for every tray, or for none
 * @param {boolean} [options.includeCoverSections] – older form of `covers`: true for every tray, false for none
 * @param {number} [options.standardSectionLength=12] – straight section length (ft)
 * @param {number} [options.supportSpacingFt] – the project's support spacing (ft). A tray whose class span is shorter
 *   keeps to that span. Without it the supports are at the class span.
 * @returns {{ fittings: Array, supports: Array, sections: Array, summary: Array }}
 */
export function buildTrayHardwareBOM(trays, options = {}) {
  const {
    loadClass = '16A',
    cableLoadPerFt = 0,
    trayWeights = {},
    includeCoverSections,
    covers = includeCoverSections === undefined ? 'schedule' : includeCoverSections ? 'all' : 'none',
    standardSectionLength = STANDARD_SECTION_LENGTH,
    supportSpacingFt = 0,
  } = options;

  if (!trays || trays.length === 0) {
    return { fittings: [], supports: [], sections: [], summary: [] };
  }

  // Filter to actual trays (exclude conduits/ductbanks if present)
  const trayList = trays.filter(t =>
    t.tray_id &&
    t.start_x != null && t.end_x != null &&
    (!t.raceway_type || t.raceway_type === 'tray')
  );

  // 1. Detect junctions → fittings
  const junctionGroups = buildJunctionMap(trayList);
  const branch = findBranchJunctions(trayList, junctionGroups);
  const fittings = [
    ...junctionGroups.filter(group => !branch.absorbed.has(group)).map(group => ({ ...classifyJunction(group, trayList), at: group[0].point })),
    ...branch.fittings,
  ];

  // 2. Supports & sections per tray segment
  const supports = [];
  const sections = [];

  const cls = NEMA_LOAD_CLASSES[loadClass];
  const defaultMaxSpan = cls ? cls.ratedSpan : 12;

  trayList.forEach(tray => {
    const id = tray.tray_id;
    const len = trayLength(tray);
    if (len <= 0) return;

    // Determine max support span for this tray
    let maxSpan = defaultMaxSpan;
    const entry = trayWeights[id] != null ? trayWeights[id] : cableLoadPerFt;
    const weight = typeof entry === 'object' ? entry.loadPerFt : entry;
    const loadNotes = [];
    if (weight > 0 && cls) {
      try {
        const result = calcMaxSpan(weight, loadClass);
        maxSpan = result.maxSpan;
        if (result.status === 'OVERLOADED') {
          loadNotes.push(`Cable load ${weight.toFixed(1)} lb/ft exceeds Class ${loadClass} (${cls.ratedLoad} lb/ft).`);
        }
      } catch {
        // Fall back to default
      }
    }
    if (typeof entry === 'object' && entry.missing?.length) loadNotes.push(missingWeightMessage(entry));

    const spacing = supportSpacingFt > 0 ? Math.min(supportSpacingFt, maxSpan) : maxSpan;
    if (supportSpacingFt > maxSpan + 1e-9) loadNotes.push(`Class ${loadClass} spans ${maxSpan} ft here, so the supports are closer than the ${supportSpacingFt} ft entered.`);
    const bracketQty = supportBracketCount(len, spacing);

    supports.push({
      tray_id: id,
      tray_type: tray.tray_type || '',
      material: trayMaterial(tray),
      width: trayWidth(tray),
      depth: parseFloat(tray.tray_depth) || 0,
      length_ft: Math.round(len * 100) / 100,
      ...(weight > 0 ? { cable_load_lb_ft: Math.round(weight * 100) / 100 } : {}),
      max_span_ft: maxSpan,
      support_spacing_ft: spacing,
      bracket_qty: bracketQty,
      ...(loadNotes.length ? { load_note: loadNotes.join(' ') } : {}),
    });

    const straightQty = straightSectionCount(len, standardSectionLength);
    const cover = trayCover(tray);
    const covered = covers === 'all' || (covers === 'schedule' && (cover === 'solid' || cover === 'ventilated'));
    const coverQty = covered ? coverSectionCount(len, standardSectionLength) : 0;

    sections.push({
      tray_id: id,
      tray_type: tray.tray_type || '',
      material: trayMaterial(tray),
      width: trayWidth(tray),
      depth: parseFloat(tray.tray_depth) || 0,
      length_ft: Math.round(len * 100) / 100,
      straight_sections: straightQty,
      section_length_ft: standardSectionLength,
      cover: cover || 'not entered',
      cover_sections: coverQty,
      ...catalogAssignmentForRoute(tray),
    });
  });

  // 3. Build summary (aggregate by fitting type and tray size)
  const summary = buildHardwareSummary(fittings, supports, sections, trayList);

  return { fittings, supports, sections, summary };
}

/**
 * Aggregate hardware into a procurement-oriented summary.
 * Groups items by type, material, and width so a purchaser can place orders.
 */
function buildHardwareSummary(fittings, supports, sections, trays) {
  const items = [];

  // Aggregate fittings by type, material, and max width at junction.
  const fittingCounts = new Map();
  fittings.forEach(f => {
    const maxWidth = Math.max(...(f.widths || [0]));
    const material = f.material || 'Steel';
    // A 45° and a 90° elbow are two parts to order.
    const angle = f.type === 'elbow' && Number.isFinite(f.angle) ? Math.round(f.angle) : null;
    const key = `${f.type}|${material}|${maxWidth}|${angle}`;
    if (!fittingCounts.has(key)) {
      fittingCounts.set(key, { item: f.type, material, width: maxWidth, angle, qty: 0 });
    }
    fittingCounts.get(key).qty += f.qty ?? 1;
  });
  fittingCounts.forEach(v => {
    items.push({
      category: 'Fitting',
      item: formatFittingName(v.item),
      material: v.material,
      width_in: v.width,
      ...(v.angle === null ? {} : { angle_deg: v.angle }),
      qty: v.qty,
      unit: 'ea',
    });
  });

  // Aggregate straight sections by material and width.
  const sectionCounts = new Map();
  sections.forEach(s => {
    const material = s.material || 'Steel';
    const key = `straight|${material}|${s.width}|${s.catalog_identity || s.catalog_number || ''}`;
    if (!sectionCounts.has(key)) {
      sectionCounts.set(key, {
        material,
        width: s.width,
        qty: 0,
        coverQty: { solid: 0, ventilated: 0, other: 0 },
        sectionLen: s.section_length_ft,
        catalog_product: s.catalog_product || '',
        catalog_identity: s.catalog_identity || '',
        manufacturer: s.manufacturer || '',
        catalog_number: s.catalog_number || '',
        approved_part: s.approved_part === true,
        catalog_source: s.catalog_source || '',
        catalog_last_verified: s.catalog_last_verified || '',
        catalog_datasheet_url: s.catalog_datasheet_url || '',
        catalog_approval_status: s.catalog_approval_status || ''
      });
    }
    const entry = sectionCounts.get(key);
    entry.qty += s.straight_sections;
    entry.coverQty[s.cover === 'solid' || s.cover === 'ventilated' ? s.cover : 'other'] += s.cover_sections;
  });
  sectionCounts.forEach(v => {
    items.push({
      category: 'Straight Section',
      item: `${v.sectionLen} ft Straight Section`,
      section_length_ft: v.sectionLen,
      material: v.material,
      width_in: v.width,
      qty: v.qty,
      unit: 'ea',
      catalog_product: v.catalog_product,
      catalog_identity: v.catalog_identity,
      manufacturer: v.manufacturer,
      catalog_number: v.catalog_number,
      approved_part: v.approved_part,
      catalog_source: v.catalog_source,
      catalog_last_verified: v.catalog_last_verified,
      catalog_datasheet_url: v.catalog_datasheet_url,
      catalog_approval_status: v.catalog_approval_status
    });
    Object.entries(v.coverQty).filter(([, qty]) => qty > 0).forEach(([kind, qty]) => items.push({
      category: 'Cover',
      item: `${v.sectionLen} ft ${{ solid: 'Solid Cover', ventilated: 'Ventilated Cover' }[kind] || 'Cover'}`,
      section_length_ft: v.sectionLen,
      material: v.material,
      width_in: v.width,
      qty,
      unit: 'ea',
    }));
  });

  // Aggregate support brackets by material and width.
  const bracketCounts = new Map();
  supports.forEach(s => {
    const material = s.material || 'Steel';
    const key = `bracket|${material}|${s.width}`;
    if (!bracketCounts.has(key)) {
      bracketCounts.set(key, { material, width: s.width, qty: 0 });
    }
    bracketCounts.get(key).qty += s.bracket_qty;
  });
  bracketCounts.forEach(v => {
    items.push({
      category: 'Support',
      item: 'Support Bracket / Trapeze Hanger',
      material: v.material,
      width_in: v.width,
      qty: v.qty,
      unit: 'ea',
    });
  });

  return items;
}

function formatFittingName(type) {
  const names = {
    elbow: 'Elbow',
    tee: 'Tee',
    cross: 'Cross',
    reducer: 'Reducer',
    splice_plate: 'Splice Plate',
  };
  return names[type] || type.charAt(0).toUpperCase() + type.slice(1).replace(/_/g, ' ');
}

// ---------------------------------------------------------------------------
// Runs typed on the page
// ---------------------------------------------------------------------------

/**
 * The list for runs that are typed and not drawn: a length, and how many of each fitting. The runs get a place side by
 * side, so that the plan can draw them, but their ends are never matched with each other.
 * @param {Array<{ name: string, width_in: number, length_ft: number, elbows?: number, tees?: number, crosses?: number, cover?: string, material?: string, tray_type?: string, load_lb_ft?: number | null }>} runs
 * @param {{ loadClass?: string, standardSectionLength?: number, supportSpacingFt?: number }} [options]
 */
export function buildTypedRunBOM(runs, options = {}) {
  const longest = Math.max(1, ...runs.map(run => run.length_ft));
  const trays = runs.map((run, index) => ({
    tray_id: run.name, inside_width: run.width_in, tray_type: run.tray_type || '', material: run.material || 'Steel', cover_condition: run.cover || 'none',
    start_x: 0, start_y: -index * longest * 0.16, start_z: 0, end_x: run.length_ft, end_y: -index * longest * 0.16, end_z: 0,
  }));
  const parts = trays.map((tray, index) => {
    const run = runs[index];
    const list = buildTrayHardwareBOM([tray], { loadClass: options.loadClass, standardSectionLength: options.standardSectionLength, supportSpacingFt: options.supportSpacingFt, cableLoadPerFt: run.load_lb_ft || 0 });
    const fittings = [['elbow', run.elbows, 90], ['tee', run.tees], ['cross', run.crosses]].filter(([, count]) => Number(count) > 0)
      .map(([type, count, angle]) => ({ type, qty: Number(count), tray_ids: [run.name], widths: [run.width_in], material: tray.material, ...(angle ? { angle } : {}) }));
    return { ...list, fittings };
  });
  const [fittings, supports, sections] = ['fittings', 'supports', 'sections'].map(key => parts.flatMap(part => part[key]));
  return { trays, fittings, supports, sections, summary: buildHardwareSummary(fittings, supports, sections, trays) };
}

// ---------------------------------------------------------------------------
// Catalog parts on the lines of the list
// ---------------------------------------------------------------------------

const PART_OF = { straight: 'Straight Section', elbow: 'Elbow', tee: 'Tee', cross: 'Cross', reducer: 'Reducer', cover: 'Cover', hanger: 'Support', trapeze: 'Support', bracket: 'Support', splice: 'Splice Plate', 'splice plate': 'Splice Plate' };
const metalOf = text => (/alum/i.test(text) ? 'aluminum' : /stainless/i.test(text) ? 'stainless' : /fiber|frp/i.test(text) ? 'fiberglass' : 'steel');

/**
 * Whether a catalog product is the part of a line: the same kind, width, material, and for an elbow the same angle.
 * Something the product doesn't state doesn't rule it out, except its kind and width.
 * @param {any} line of the summary @param {any} product from the catalog
 */
export function productFitsLine(line, product) {
  const kind = PART_OF[String(product?.subcategory || '').toLowerCase()];
  if (!kind || product.category === 'conduit') return false;
  const same = kind === line.category || kind === line.item;
  const width = Number(product.dimensions?.widthIn ?? product.width_in);
  const angle = Number(product.dimensions?.angleDeg ?? product.angle_deg);
  const material = String(product.material || '');
  // The catalog gives the length of a section only in its description.
  const length = Number(String(product.description || '').match(/(\d+(?:\.\d+)?) ?ft\b/)?.[1]);
  return same && !(line.section_length_ft && length > 0 && Math.abs(length - line.section_length_ft) > 0.01)
    && Number.isFinite(width) && Math.abs(width - Number(line.width_in)) < 0.01
    && (!material || metalOf(material) === metalOf(line.material || 'Steel'))
    && !(line.angle_deg && angle > 0 && Math.abs(angle - line.angle_deg) > 1);
}

/**
 * The lines with the chosen products on them. A product chosen later replaces an earlier one on the same line.
 * @param {any[]} summary @param {any[]} products chosen from the catalog, in order
 */
export function applyCatalogParts(summary, products) {
  return summary.map(line => {
    const product = products.filter(item => productFitsLine(line, item)).at(-1);
    if (!product) return line;
    const price = Number(product.commercial?.listPriceUsd ?? product.list_price_usd);
    return {
      ...line, manufacturer: product.manufacturer || '', catalog_number: product.catalogNumber || product.id || '', approved_part: product.approved === true,
      catalog_source: product.source || '', catalog_last_verified: product.lastVerified || '', catalog_datasheet_url: product.datasheetUrl || '',
      list_price_usd: Number.isFinite(price) && price > 0 ? price : null, chosen_here: true,
    };
  });
}

// ---------------------------------------------------------------------------
// QR enrichment — optional async post-processing
// ---------------------------------------------------------------------------

/**
 * Enrich a BOM from buildTrayHardwareBOM with QR code data URLs per tray row.
 * This is a separate async step so that the synchronous buildTrayHardwareBOM API
 * is not affected.
 *
 * Each entry in `supports` and `sections` gains `field_view_url` and
 * `qr_data_url` fields. The QR image encodes the field-view tray URL for that
 * tray ID.
 *
 * @param {{ supports: Array, sections: Array }} bom - result of buildTrayHardwareBOM
 * @param {{ baseURL?: string }} [options]
 * @returns {Promise<void>} mutates bom in place
 */
export async function enrichTrayBOMWithQR(bom, options = {}) {
  const baseURL = options.baseURL || 'https://cabletrayroute.com';
  const generator = options.generateQRDataURL || generateQRDataURL;
  const allRows = [...(bom.supports || []), ...(bom.sections || [])];
  const seen = new Map();
  await Promise.all(
    allRows.map(async row => {
      const id = row.tray_id;
      if (!id) return;
      const url = trayQRPayload(id, baseURL);
      row.field_view_url = url;
      if (!seen.has(id)) {
        seen.set(id, generator(url));
      }
      row.qr_data_url = await seen.get(id);
    })
  );
}

// Exported for testing
export {
  buildJunctionMap,
  classifyJunction,
  supportBracketCount,
  straightSectionCount,
  trayEndpoints,
  trayLength,
  angleDeg,
  COINCIDENCE_TOL,
};
