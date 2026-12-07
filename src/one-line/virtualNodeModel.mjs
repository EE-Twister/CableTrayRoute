// @ts-check
// Virtual nodes: ids that connections point to but that no component on the
// sheet has. The property editor lists them beside the components, with
// their inbound and outbound connections, so a dangling connection can be
// found and deleted (virtualNodePropertyView.mjs).

/**
 * @typedef {{ sourceId: string, sourceComponent: any, connection: any }} VirtualNodeInbound
 * @typedef {{ targetId: string, targetComponent: any, connection: any }} VirtualNodeOutbound
 * @typedef {{
 *   id: string,
 *   label: string,
 *   type: 'nodes',
 *   category: 'nodes',
 *   isVirtualNode: true,
 *   inbound: VirtualNodeInbound[],
 *   outbound: VirtualNodeOutbound[]
 * }} VirtualNode
 */

/**
 * One entry per id that a component connection or a sheet-level connection
 * (`{ from, to }`) refers to but no component has.
 *
 * @param {readonly any[]} allComponents
 * @param {readonly any[] | null | undefined} sheetConnections
 * @returns {VirtualNode[]}
 */
export function buildVirtualNodeEntries(allComponents, sheetConnections) {
  const compById = new Map();
  allComponents.forEach(comp => {
    if (!comp || !comp.id) return;
    if (!compById.has(comp.id)) compById.set(comp.id, comp);
  });
  const nodeMap = new Map();
  const ensureNode = id => {
    if (!id || compById.has(id)) return null;
    if (!nodeMap.has(id)) {
      nodeMap.set(id, {
        id,
        label: id,
        type: 'nodes',
        category: 'nodes',
        isVirtualNode: true,
        inbound: [],
        outbound: []
      });
    }
    return nodeMap.get(id);
  };

  allComponents.forEach(source => {
    if (!source) return;
    const list = Array.isArray(source.connections) ? source.connections : [];
    list.forEach(conn => {
      if (!conn || !conn.target) return;
      const node = ensureNode(conn.target);
      if (!node) return;
      node.inbound.push({
        sourceId: source.id || conn.source || '',
        sourceComponent: source,
        connection: conn
      });
    });
  });

  const sheetList = Array.isArray(sheetConnections) ? sheetConnections : [];
  sheetList.forEach(conn => {
    if (!conn) return;
    const fromId = conn.from;
    const toId = conn.to;
    if (fromId && !compById.has(fromId)) {
      const node = ensureNode(fromId);
      if (node) {
        node.outbound.push({
          targetId: toId || '',
          targetComponent: toId ? compById.get(toId) || null : null,
          connection: conn
        });
      }
    }
    if (toId && !compById.has(toId)) {
      const node = ensureNode(toId);
      if (node) {
        node.inbound.push({
          sourceId: fromId || '',
          sourceComponent: fromId ? compById.get(fromId) || null : null,
          connection: conn
        });
      }
    }
  });

  return Array.from(nodeMap.values());
}
