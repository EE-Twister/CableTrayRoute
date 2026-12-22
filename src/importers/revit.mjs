import { createIfcPlacementResolver } from "./ifcPlacement.mjs";

/**
 * Simple parser for Revit/IFC exports that extracts tray and conduit
 * geometry. The goal is not to support the full schemas but to pull out
 * basic start/end coordinates used by the app. The function accepts
 * either a JSON object/string or raw IFC STEP text.
 *
 * Returned geometry objects use the field names already consumed by the
 * data store (start_x, start_y, ...).
 *
 * @param {string|object} input - IFC STEP text or Revit JSON.
 * @returns {{trays:Array, conduits:Array, equipment:Array, supports:Array}}
 */
export function parseRevit(input) {
  if (typeof input === "string") {
    // Try JSON first – many exporters can emit JSON directly.
    try {
      const obj = JSON.parse(input);
      return parseRevitJSON(obj);
    } catch (err) {
      console.debug('[revit] Input is not JSON, attempting IFC STEP parse:', err.message);
      return parseIFC(input);
    }
  }
  // Already an object – assume JSON structure
  return parseRevitJSON(input);
}

/**
 * Parse a Revit style JSON export. The exporter format is not
 * standardized so we try a few common field names.
 * @param {any} obj
 */
function parseRevitJSON(obj) {
  if (!obj || typeof obj !== "object") return { trays: [], conduits: [], equipment: [], supports: [] };
  const trays = [];
  const conduits = [];
  const equipment = [];
  const supports = [];

  const traySrc =
    obj.trays || obj.Trays || obj.cableTrays || obj.CableTrays || [];
  for (const t of traySrc) {
    trays.push(normalizeTray(t));
  }

  const conduitSrc =
    obj.conduits ||
    obj.Conduits ||
    obj.cableConduits ||
    obj.ConduitSegments ||
    [];
  for (const c of conduitSrc) {
    conduits.push(normalizeConduit(c));
  }

  const equipmentSrc = obj.equipment || obj.Equipment || obj.electricalEquipment || obj.ElectricalEquipment || [];
  for (const item of equipmentSrc) {
    equipment.push(normalizeEquipment(item));
  }

  const supportSrc = obj.supports || obj.Supports || obj.hangers || obj.Hangers || obj.brackets || obj.Brackets || [];
  for (const item of supportSrc) {
    supports.push(normalizeSupport(item));
  }

  return { trays, conduits, equipment, supports };
}

function num(val) {
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : undefined;
}

// Schedule fields that only this app's own files have: Export CAD writes them on
// the row, Export Revit under `_ctr`.
const CATALOG_FIELDS = [
  "catalog_product", "catalog_identity", "manufacturer", "catalog_number", "approved_part",
  "catalog_source", "catalog_last_verified", "catalog_datasheet_url", "catalog_approval_status",
];
export const TRAY_SCHEDULE_FIELDS = ["tray_type", "cover_condition", "num_slots", "slot_groups", "allowed_cable_group", ...CATALOG_FIELDS];
export const CONDUIT_SCHEDULE_FIELDS = ["ductbankTag", "allowed_cable_group", ...CATALOG_FIELDS];

function pickGiven(record, fields) {
  return Object.fromEntries(fields
    .filter(field => record[field] !== undefined && record[field] !== null && record[field] !== "")
    .map(field => [field, record[field]]));
}

/** The type a person can change in Revit; '' is left out so a blank does not hide the schedule's own. */
const given = (field, value) => (value ? { [field]: value } : {});

function normalizeTray(t = {}) {
  return {
    ...pickGiven(t._ctr || {}, TRAY_SCHEDULE_FIELDS),
    ...pickGiven(t, TRAY_SCHEDULE_FIELDS),
    ...given("tray_type", t.tray_type || t.TrayType),
    // The tag a person sees comes before `id`, which is often an internal key.
    id: t.tray_id || t.TrayID || t.tag || t.Tag || t.id || t.name || "",
    bim_guid: t.bim_guid || t.bimGuid || t.globalId || t.GlobalId || t.guid || t.Guid || t._ctr?.bim_guid || "",
    start_x: num(t.start_x ?? t.sx ?? t.x1 ?? t.StartX ?? t.start?.x),
    start_y: num(t.start_y ?? t.sy ?? t.y1 ?? t.StartY ?? t.start?.y),
    start_z: num(t.start_z ?? t.sz ?? t.z1 ?? t.StartZ ?? t.start?.z),
    end_x: num(t.end_x ?? t.ex ?? t.x2 ?? t.EndX ?? t.end?.x),
    end_y: num(t.end_y ?? t.ey ?? t.y2 ?? t.EndY ?? t.end?.y),
    end_z: num(t.end_z ?? t.ez ?? t.z2 ?? t.EndZ ?? t.end?.z),
    width: num(t.inside_width ?? t.width ?? t.w ?? t.Width ?? t.size_x),
    height: num(t.tray_depth ?? t.height ?? t.h ?? t.Height ?? t.size_y),
    material: t.material || t.Material || t._ctr?.material || "",
  };
}

function normalizeConduit(c = {}) {
  return {
    ...pickGiven(c._ctr || {}, CONDUIT_SCHEDULE_FIELDS),
    ...pickGiven(c, CONDUIT_SCHEDULE_FIELDS),
    conduit_id: c.conduit_id || c.ConduitID || c.tag || c.Tag || c.id || "",
    bim_guid: c.bim_guid || c.bimGuid || c.globalId || c.GlobalId || c.guid || c.Guid || c._ctr?.bim_guid || "",
    type: c.type || c.conduit_type || c.Type || c.ConduitType || "",
    trade_size: c.trade_size || c.tradeSize || c.size || c.TradeSize || "",
    start_x: num(c.start_x ?? c.sx ?? c.x1 ?? c.StartX ?? c.start?.x),
    start_y: num(c.start_y ?? c.sy ?? c.y1 ?? c.StartY ?? c.start?.y),
    start_z: num(c.start_z ?? c.sz ?? c.z1 ?? c.StartZ ?? c.start?.z),
    end_x: num(c.end_x ?? c.ex ?? c.x2 ?? c.EndX ?? c.end?.x),
    end_y: num(c.end_y ?? c.ey ?? c.y2 ?? c.EndY ?? c.end?.y),
    end_z: num(c.end_z ?? c.ez ?? c.z2 ?? c.EndZ ?? c.end?.z),
    material: c.material || c.Material || c._ctr?.material || "",
    capacity: num(c.capacity ?? c._ctr?.capacity ?? c.fill),
  };
}

function normalizeEquipment(item = {}) {
  return {
    id: item.id || item.tag || item.equipment_id || item.EquipmentID || item.name || item.Name || "",
    bim_guid: item.bim_guid || item.bimGuid || item.globalId || item.GlobalId || item.guid || item.Guid || item._ctr?.bim_guid || "",
    category: item.category || item.Category || item.classification || item.Classification || "",
    family: item.family || item.Family || "",
    type: item.type || item.Type || item.equipment_type || item.EquipmentType || "",
    manufacturer: item.manufacturer || item.Manufacturer || "",
    model: item.model || item.Model || "",
    system: item.system || item.system_name || item.System || "",
    voltage: item.voltage || item.Voltage || "",
    level: item.level || item.Level || "",
    area: item.area || item.Area || "",
    x: num(item.x ?? item.X ?? item.location?.x ?? item.Location?.x),
    y: num(item.y ?? item.Y ?? item.location?.y ?? item.Location?.y),
    z: num(item.z ?? item.Z ?? item.location?.z ?? item.Location?.z),
  };
}

function normalizeSupport(item = {}) {
  return {
    id: item.id || item.tag || item.support_id || item.SupportID || item.name || item.Name || "",
    bim_guid: item.bim_guid || item.bimGuid || item.globalId || item.GlobalId || item.guid || item.Guid || item._ctr?.bim_guid || "",
    supportType: item.supportType || item.support_type || item.type || item.Type || item.family || item.Family || "",
    hostId: item.hostId || item.host_id || item.HostId || item.host || item.Host || "",
    material: item.material || item.Material || "",
    system: item.system || item.system_name || item.System || "",
    level: item.level || item.Level || "",
    area: item.area || item.Area || "",
    x: num(item.x ?? item.X ?? item.location?.x ?? item.Location?.x),
    y: num(item.y ?? item.Y ?? item.location?.y ?? item.Location?.y),
    z: num(item.z ?? item.Z ?? item.location?.z ?? item.Location?.z),
  };
}

const SI_PREFIX = { "": 1, KILO: 1000, DECI: 0.1, CENTI: 0.01, MILLI: 0.001 };

/**
 * Feet in one length unit of the file. IFC gives lengths in the project's unit,
 * mostly millimetres or metres; the schedules are in feet. A file that names no
 * unit this reads is taken as feet.
 * @param {string} text
 */
function ifcFeetPerUnit(text) {
  // Files this app exported before December 2026 declare millimetres but hold
  // feet. The type names .CABLETRAY. and .CONDUIT. are in no other program's.
  if (/IFCCABLECARRIERSEGMENT\([^;]*\.(CABLETRAY|CONDUIT)\.\)/i.test(text)) return 1;
  const named = text.match(/IFCCONVERSIONBASEDUNIT\([^;]*?\.LENGTHUNIT\.\s*,\s*'([^']*)'/i)?.[1] || "";
  if (/^inch/i.test(named)) return 1 / 12;
  if (named) return 1;
  const si = text.match(/IFCSIUNIT\([^;]*?\.LENGTHUNIT\.\s*,\s*(?:\.(\w+)\.|\$)\s*,\s*\.METRE\./i);
  const metres = si && SI_PREFIX[(si[1] || "").toUpperCase()];
  return metres ? metres / 0.3048 : 1;
}

/**
 * Extremely small IFC STEP parser. It looks for entities that contain an
 * `IFCPOLYLINE` with two points – the start and end of a segment. If the
 * entity name includes `CABLECARRIER` it is treated as a tray; otherwise
 * it is treated as a conduit segment.
 *
 * Supports two formats:
 *   1. Inline simplified: #N=IFCCABLECARRIERSEGMENTIFCPOLYLINE((x,y,z),(x,y,z))
 *   2. Referenced-entity (IFC4 proper): separate IFCCARTESIANPOINT / IFCPOLYLINE /
 *      IFCCABLECARRIERSEGMENT entities linked by entity references (#N).
 *
 * This is a best‑effort helper and is not meant to cover the entire IFC
 * specification, but it is sufficient for small test files and demos.
 *
 * @param {string} text
 */
function parseIFC(text) {
  const trays = [];
  const conduits = [];
  const equipment = [];
  const supports = [];

  const toFeet = ifcFeetPerUnit(text);
  const point = values => values.split(",").map((v) => +(parseFloat(v.trim()) * toFeet).toFixed(6));

  // --- Pass 1: inline simplified format (existing behaviour) ---
  const segRegex =
    /#\d+=IFC([^;]*?)SEGMENT[^;]*?IFCPOLYLINE\(\(([^)]+)\),\(([^)]+)\)\)/gi;
  let match;
  let i = 0;
  while ((match = segRegex.exec(text))) {
    const kind = match[1] || "";
    const start = point(match[2]);
    const end = point(match[3]);
    const seg = {
      id: `SEG-${i++}`,
      start_x: start[0],
      start_y: start[1],
      start_z: start[2],
      end_x: end[0],
      end_y: end[1],
      end_z: end[2],
    };
    if (/CABLECARRIER/i.test(kind)) trays.push(seg);
    else conduits.push(seg);
  }

  // If inline format found something, return it
  if (trays.length > 0 || conduits.length > 0) return { trays, conduits, equipment, supports };

  // --- Pass 2: referenced-entity IFC4 format ---
  // Build a map from entity id → parsed content for CartesianPoint and Polyline
  const cartesianPoints = new Map(); // entityId → [x, y, z]
  const polylines = new Map();       // entityId → [pt1Id, pt2Id]

  // Parse IFCCARTESIANPOINT(( x, y, z ));
  const ptRegex = /#(\d+)=IFCCARTESIANPOINT\(\(([^)]+)\)\)/gi;
  let ptMatch;
  while ((ptMatch = ptRegex.exec(text))) {
    cartesianPoints.set(ptMatch[1], point(ptMatch[2]));
  }

  const place = createIfcPlacementResolver(text, cartesianPoints);

  // Parse IFCPOLYLINE(( #id1, #id2 ));
  const plRegex = /#(\d+)=IFCPOLYLINE\(\(([^)]+)\)\)/gi;
  let plMatch;
  while ((plMatch = plRegex.exec(text))) {
    const refs = plMatch[2].match(/#(\d+)/g)?.map(r => r.slice(1)) || [];
    if (refs.length >= 2) polylines.set(plMatch[1], refs);
  }

  // Parse IFCCABLECARRIERSEGMENT entries and trace geometry via shape references
  // Format: #N=IFCCABLECARRIERSEGMENT('guid',#owner,'name',...,#placement,#repMap,...,.TYPE.);
  const segEntityRegex = /#\d+=IFCCABLECARRIERSEGMENT\(([^;]+)\);/gi;
  let segEMatch;
  let j = 0;
  while ((segEMatch = segEntityRegex.exec(text))) {
    const body = segEMatch[1];
    // Extract the name (3rd positional argument, single-quoted)
    const nameMatch = body.match(/'([^']*)'/g);
    const segGuid = nameMatch && nameMatch[0] ? nameMatch[0].replace(/'/g, '') : '';
    const segName = nameMatch && nameMatch[1] ? nameMatch[1].replace(/'/g, '') : `SEG-${j}`;
    // IFC4 names them .CABLETRAYSEGMENT., .CABLELADDERSEGMENT., .CABLETRUNKINGSEGMENT. and
    // .CONDUITSEGMENT.; this app's files said .CABLETRAY. and .CONDUIT. before.
    // https://standards.buildingsmart.org/IFC/RELEASE/IFC4/ADD2_TC1/HTML/schema/ifcelectricaldomain/lexical/ifccablecarriersegmenttypeenum.htm
    const isTray = /\.CABLE(TRAY|LADDER|TRUNKING)(SEGMENT)?\./i.test(body);

    // Find the first IFCPOLYLINE entity referenced anywhere in this segment's geometry chain.
    // Rather than fully tracing the shape graph, we find the polyline closest before this segment.
    // Strategy: find the polyline that was defined most recently before this segment entry.
    const segOffset = segEMatch.index;
    let bestPolyId = null;
    for (const pid of polylines.keys()) {
      const pidMatch = text.indexOf(`#${pid}=IFCPOLYLINE`);
      if (pidMatch < segOffset) bestPolyId = pid;
    }

    if (bestPolyId) {
      const ptIds = polylines.get(bestPolyId);
      const pt1 = place(body, cartesianPoints.get(ptIds[0]) || [0, 0, 0]);
      const pt2 = place(body, cartesianPoints.get(ptIds[1]) || [0, 0, 0]);
      const seg = {
        id: segName || `SEG-${j}`,
        bim_guid: segGuid,
        start_x: pt1[0],
        start_y: pt1[1],
        start_z: pt1[2],
        end_x: pt2[0],
        end_y: pt2[1],
        end_z: pt2[2],
      };
      if (isTray) trays.push(seg);
      else conduits.push(seg);
    }
    j++;
  }

  return { trays, conduits, equipment, supports };
}

