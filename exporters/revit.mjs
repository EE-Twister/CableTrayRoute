/**
 * Revit/BIM bidirectional export.
 *
 * Converts CableTrayRoute tray, conduit, and cable data back into the
 * Revit-compatible JSON format that can be re-imported into Revit via a
 * shared-parameter script or the Revit API.
 *
 * The output schema mirrors the field names accepted by the Revit Dynamo
 * scripts typically used with cable tray families:
 *   { trays, conduits, cables, metadata }
 *
 * Round-trip fidelity: Import CAD (parseRevit in src/importers/revit.mjs, then
 * src/importers/cadMerge.mjs) reads this file back to the same trays and
 * conduits. Coordinates are in feet and tray sizes in inches, as scheduled.
 */

import { buildBomCatalogFields } from '../analysis/manufacturerCatalog.mjs';
import { routedRacewayIds } from '../analysis/racewayAssignments.mjs';
import { cableFrom, cableLengthFt, cableTo } from '../analysis/cableScheduleFields.mjs';
import { CONDUIT_SCHEDULE_FIELDS, TRAY_SCHEDULE_FIELDS } from '../src/importers/revit.mjs';

const VERSION = '1.0';

/**
 * Export tray, conduit, and cable data to Revit-compatible JSON.
 *
 * @param {object} opts
 * @param {Array}  opts.trays    - Tray objects from getTrays()
 * @param {Array}  opts.conduits - Conduit objects from getConduits()
 * @param {Array}  [opts.cables] - Cable objects from getCableSchedule()
 * @param {string} [opts.projectName]
 * @returns {object} Revit-compatible JSON object
 */
export function exportRevit({ trays = [], conduits = [], cables = [], projectName = 'CableTrayRoute Export' } = {}) {
  return {
    metadata: {
      exportVersion: VERSION,
      exportedAt: new Date().toISOString(),
      projectName,
      generator: 'CableTrayRoute',
      totalTrays: trays.length,
      totalConduits: conduits.length,
      totalCables: cables.length,
      units: { coordinates: 'ft', section: 'in', length: 'ft' },
    },
    trays: trays.map(trayToRevit),
    conduits: conduits.map(conduitToRevit),
    cables: cables.map(cableToRevit),
  };
}

/**
 * Serialize to a JSON string ready for download.
 * @param {object} opts - same as exportRevit
 * @returns {string}
 */
export function exportRevitJSON(opts) {
  return JSON.stringify(exportRevit(opts), null, 2);
}

/**
 * Trigger a browser download of the Revit JSON file.
 * @param {object} opts - same as exportRevit
 * @param {string} [filename]
 */
export function downloadRevitExport(opts, filename = 'revit_export.json') {
  const json = exportRevitJSON(opts);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Internal normalisers
// ---------------------------------------------------------------------------

function num(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** First value that is filled in, or ''. */
function first(...values) {
  return values.find(value => value !== undefined && value !== null && String(value).trim() !== '') ?? '';
}

/** End points in feet. One the schedule does not give is null, not a point at 0. */
function geometry(row) {
  return {
    StartX: num(row.start_x),
    StartY: num(row.start_y),
    StartZ: num(row.start_z),
    EndX: num(row.end_x),
    EndY: num(row.end_y),
    EndZ: num(row.end_z),
  };
}

/** Schedule values Revit has no parameter for, kept as they are so Import CAD can restore them. */
function scheduleFields(row, fields) {
  return Object.fromEntries(fields.filter(field => first(row[field]) !== '').map(field => [field, row[field]]));
}

function trayToRevit(t) {
  const catalog = revitCatalogFields(t);
  const type = first(t.tray_type, t.type);
  return {
    // Identity. `id` is an internal row key on trays the schedule made, so it comes last.
    TrayID: first(t.tray_id, t.tag, t.id),
    Tag: first(t.tag, t.tray_id, t.id),
    // Geometry – use Revit field names so the Dynamo script can read directly
    ...geometry(t),
    // Section, in inches
    Width: num(first(t.inside_width, t.width)),
    Height: num(first(t.tray_depth, t.height, t.depth)),
    TrayType: type,
    // Fill data (informational for Revit)
    FillPercent: num(t.fill_percent ?? t.fill),
    Material: t.material ?? '',
    ...catalog.exportFields,
    // CableTrayRoute-specific extras preserved for round-trip fidelity
    _ctr: {
      ...scheduleFields(t, TRAY_SCHEDULE_FIELDS),
      id: t.id,
      tag: t.tag,
      bim_guid: t.bim_guid,
      material: t.material,
      allowed_groups: t.allowed_groups,
      notes: t.notes,
      catalog: catalog.ctrFields,
    },
  };
}

function conduitToRevit(c) {
  const catalog = revitCatalogFields(c);
  const id = first(c.conduit_id, c.tag, c.id);
  return {
    ConduitID: id,
    Tag: first(c.tag, id),
    ConduitType: first(c.type, c.conduit_type),
    TradeSize: first(c.trade_size, c.tradeSize, c.size),
    ...geometry(c),
    FillPercent: num(c.fill_percent ?? c.fill),
    Material: c.material ?? '',
    ...catalog.exportFields,
    _ctr: {
      ...scheduleFields(c, CONDUIT_SCHEDULE_FIELDS),
      bim_guid: c.bim_guid,
      material: c.material,
      capacity: c.capacity,
      catalog: catalog.ctrFields,
    },
  };
}

/** @returns {string[]} IDs of the raceways the cable is assigned to, in route order */
function cableRaceways(cable) {
  const assigned = first(cable.raceway_ids, cable.route, cable.route_preference, cable.raceway) || routedRacewayIds(cable);
  const ids = Array.isArray(assigned) ? assigned : String(assigned).split(/[,;|>]+/);
  return ids.map(id => String(id ?? '').trim()).filter(Boolean);
}

function cableToRevit(cable) {
  const catalog = revitCatalogFields(cable);
  const tag = first(cable.tag, cable.cable_tag, cable.Tag, cable.cable_id, cable.id);
  const route = cableRaceways(cable);
  return {
    CableTag: tag,
    CableType: first(cable.cable_type, cable.type),
    From: cableFrom(cable),
    To: cableTo(cable),
    Voltage: first(cable.operating_voltage, cable.voltage, cable.cable_rating),
    ConductorSize: first(cable.conductor_size, cable.size),
    NumConductors: first(cable.conductors, cable.num_conductors) || null,
    ParallelRuns: num(cable.parallel_count),
    RouteTrays: route.join(', '),
    // One run, in feet
    Length: cableLengthFt(cable) || null,
    ...catalog.exportFields,
    _ctr: {
      tag,
      cable_type: cable.cable_type,
      from: cableFrom(cable),
      to: cableTo(cable),
      route,
      catalog: catalog.ctrFields,
    },
  };
}

function revitCatalogFields(record) {
  const fields = buildBomCatalogFields(record);
  const bimRef = fields.bimRef && Object.keys(fields.bimRef).length
    ? JSON.stringify(fields.bimRef)
    : '';
  return {
    exportFields: {
      Manufacturer: fields.manufacturer || '',
      CatalogNumber: fields.catalogNumber || '',
      Model: fields.model || '',
      ApprovedPart: Boolean(fields.approvedPart),
      ApprovalStatus: fields.approvalStatus || 'unreviewed',
      CatalogSource: fields.source || '',
      CatalogLastVerified: fields.lastVerified || '',
      DatasheetUrl: fields.datasheetUrl || '',
      BimRef: bimRef,
    },
    ctrFields: fields
  };
}
