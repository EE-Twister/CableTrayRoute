import { sheetLinkHalf, subsystemPart } from '../../analysis/sheetLinkJoin.mjs';
import { normalizeSheetLinkValue } from './sheetLinks.mjs';

/**
 * Fields that tie a component to a row in the equipment, panel, load or cable
 * schedule. A copy is a new piece of equipment, so it must not carry them:
 * saving would merge it into the original's row, and editing the copy would
 * overwrite the original's values.
 */
const SCHEDULE_IDENTITY_FIELDS = Object.freeze([
  'ref', 'scheduleLinks', 'equipmentRef', 'loadRef', 'panelRef', 'cableRef', 'tag',
  'entityId', 'projectEntity', 'orphanedEntityId', 'referenceStatus',
  'circuitId', 'orphanedCircuitId'
]);

/** The same for a wire: a copied wire is a new circuit, not a second end of the original's cable. */
const CIRCUIT_IDENTITY_FIELDS = Object.freeze(['circuitId', 'projectCircuit', 'orphanedCircuitId', 'referenceStatus', 'cable_tag', 'tag']);
const CABLE_IDENTITY_FIELDS = Object.freeze(['id', 'tag', 'cable_id', 'cableId']);

/**
 * Copy a component for Paste or Duplicate: a deep copy at a new id and
 * position, with its schedule identity dropped (it takes a fresh label from the
 * caller) and its connections copied rather than shared with the source.
 *
 * @param {Record<string, any>} source
 * @param {{ id: string, offset: number }} placement
 * @returns {Record<string, any>}
 */
export function cloneComponentForCopy(source, { id, offset }) {
  const clone = JSON.parse(JSON.stringify(source));
  SCHEDULE_IDENTITY_FIELDS.forEach(field => { delete clone[field]; });
  if (clone.props && typeof clone.props === 'object') delete clone.props.tag;
  // A cable symbol keeps its Cable Schedule tag on its cable.
  if (clone.cable && typeof clone.cable === 'object') CABLE_IDENTITY_FIELDS.forEach(field => { delete clone.cable[field]; });
  // A second pin with one number would cut the original off; a copied symbol has no sheet of its own yet.
  const part = subsystemPart(clone);
  if (part === 'pin') { delete clone.subsystem_id; delete clone.props?.subsystem_id; }
  if (part === 'block') delete clone.props?.sheet;
  clone.id = id;
  clone.x = source.x + offset;
  clone.y = source.y + offset;
  clone.connections = (Array.isArray(clone.connections) ? clone.connections : []).map(connection => {
    CIRCUIT_IDENTITY_FIELDS.forEach(field => { delete connection[field]; });
    if (connection.cable && typeof connection.cable === 'object') CABLE_IDENTITY_FIELDS.forEach(field => { delete connection.cable[field]; });
    return connection;
  });
  return clone;
}

/**
 * The components a copy of `selection` takes: a group brings its members, or
 * the copied group would hold the originals.
 *
 * @param {Record<string, any>[]} selection
 * @param {Record<string, any>[]} components the sheet they are on
 * @returns {Record<string, any>[]}
 */
export function componentsToCopy(selection, components) {
  const wanted = new Set((selection || []).flatMap(item => [item.id, ...(item.type === 'group' && Array.isArray(item.memberIds) ? item.memberIds : [])]));
  const onSheet = (components || []).filter(component => wanted.has(component?.id));
  const found = new Set(onSheet.map(component => component.id));
  return [...onSheet, ...(selection || []).filter(item => !found.has(item.id))];
}

/** @param {Record<string, any>} component */
const linkIdOf = component => (sheetLinkHalf(component) ? normalizeSheetLinkValue(component.props?.link_id ?? component.link_id) : '');

/**
 * Give copied off-page connectors a link id of their own. A link id joins
 * exactly one Out to one In, so a copy that kept it would disconnect the
 * original pair. An Out and an In copied together stay a pair.
 *
 * @param {Record<string, any>[]} copies
 * @param {Record<string, any>[]} existing every component on every sheet
 */
function relinkCopies(copies, existing) {
  const used = new Set((existing || []).map(linkIdOf).filter(Boolean));
  /** @type {Map<string, string>} */
  const next = new Map();
  copies.forEach(copy => {
    const linkId = linkIdOf(copy);
    if (!linkId) return;
    if (!next.has(linkId)) {
      const base = linkId.replace(/-copy(\d+)?$/, '');
      let count = 1;
      let candidate = `${base}-copy`;
      while (used.has(candidate)) candidate = `${base}-copy${count += 1}`;
      used.add(candidate);
      next.set(linkId, candidate);
    }
    if (copy.link_id !== undefined) copy.link_id = next.get(linkId);
    copy.props = { ...(copy.props || {}), link_id: next.get(linkId) };
  });
}

/**
 * Copy components for Paste or Duplicate. Each copy gets its own id from
 * `makeId` and a fresh label; wires between the copied components follow the
 * copies, and wires to anything left behind are dropped.
 *
 * @param {Record<string, any>[]} sources
 * @param {{ makeId: () => string, offset: number, label?: (copy: Record<string, any>) => void, existing?: Record<string, any>[] }} options
 *   `existing`: every component on every sheet, so copied off-page links get an unused link id
 * @returns {Record<string, any>[]}
 */
export function copyComponentsWithWires(sources, { makeId, offset, label = () => {}, existing = sources }) {
  /** @type {Record<string, string>} */
  const idMap = {};
  const copies = (sources || []).map(source => {
    const copy = cloneComponentForCopy(source, { id: makeId(), offset });
    idMap[source.id] = copy.id;
    label(copy);
    return copy;
  });
  copies.forEach(copy => {
    copy.connections = copy.connections
      .filter(conn => idMap[conn.target])
      .map(conn => ({ ...conn, target: idMap[conn.target] }));
    if (copy.type === 'group' && Array.isArray(copy.memberIds)) copy.memberIds = copy.memberIds.map(memberId => idMap[memberId]).filter(Boolean);
  });
  relinkCopies(copies, existing);
  return copies;
}
