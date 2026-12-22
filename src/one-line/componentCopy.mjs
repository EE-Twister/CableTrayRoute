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
 * Copy components for Paste or Duplicate. Each copy gets its own id from
 * `makeId` and a fresh label; wires between the copied components follow the
 * copies, and wires to anything left behind are dropped.
 *
 * @param {Record<string, any>[]} sources
 * @param {{ makeId: () => string, offset: number, label?: (copy: Record<string, any>) => void }} options
 * @returns {Record<string, any>[]}
 */
export function copyComponentsWithWires(sources, { makeId, offset, label = () => {} }) {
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
  });
  return copies;
}
