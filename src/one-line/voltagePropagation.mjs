// Voltage inheritance across a one-line: transformer secondaries and sources push their voltage
// onto the connected buses and equipment, on every sheet the circuit continues on. The host page supplies its component metadata and helpers.
import {
  computeComponentOperatingVoltage,
  formatVoltageString,
  parseVoltageNumber,
  resolveNominalVoltage,
  resolveTransformerVoltageValue
} from './voltageModel.mjs';
import { normalizeVoltageToVolts } from '../../utils/voltage.js';
import { joinSheetLinks } from '../../analysis/sheetLinkJoin.mjs';

function normalizePortIndex(port) {
  const idx = Number(port);
  return Number.isFinite(idx) ? idx : 0;
}

/** The components of a sheet list, one sheet, or a plain component list. */
function componentsOf(scope) {
  if (!scope) return [];
  if (!Array.isArray(scope)) return Array.isArray(scope.components) ? scope.components : [];
  if (!Array.isArray(scope[0]?.components)) return scope;
  return scope.flatMap(sheet => (Array.isArray(sheet?.components) ? sheet.components : []));
}

/**
 * The drawing as the studies see it: off-page links and subsystem ports joined, so a circuit is walked on
 * from one sheet to the next. Joining copies the components whose wires it changes, so `original` finds
 * the drawn component to write to, and `connectors` lists the joined links and pins with their one wire.
 */
function joinedDrawing(drawn) {
  const { components } = joinSheetLinks(drawn);
  if (components === drawn) return { components, original: comp => comp, connectors: [] };
  const byId = new Map(drawn.filter(comp => comp?.id).map(comp => [comp.id, comp]));
  const kept = new Set(components.map(comp => comp?.id));
  const removed = new Set([...byId.keys()].filter(id => !kept.has(id)));
  const connectors = [];
  drawn.forEach(comp => (comp?.connections || []).forEach(connection => {
    if (removed.has(comp.id) && byId.has(connection?.target)) connectors.push({ link: comp, far: byId.get(connection.target), farPort: connection.targetPort, connection });
    else if (removed.has(connection?.target)) connectors.push({ link: byId.get(connection.target), far: comp, farPort: connection.sourcePort, connection });
  }));
  return { components, original: comp => byId.get(comp.id) || comp, connectors };
}

/**
 * @param {object} deps
 * @param {() => object} deps.getComponentMeta current component metadata, keyed by subtype
 * @param {() => any} deps.getSheets the sheets used when no scope is given
 * @param {(comp: object) => boolean} deps.isSourceComponent
 * @param {(comp: object) => boolean} deps.isBusComponent
 * @param {() => void} deps.scheduleImplicitHistoryUpdate
 */
export function createVoltagePropagation({ getComponentMeta, getSheets, isSourceComponent, isBusComponent, scheduleImplicitHistoryUpdate }) {
  function applyInheritedBaseVoltage(target, resolvedVolts) {
    if (!target || !Number.isFinite(resolvedVolts) || resolvedVolts <= 0) return false;
    const kv = Number((resolvedVolts / 1000).toFixed(6));
    let changed = false;
    const assignValue = (holder, key, value) => {
      if (!holder || typeof holder !== 'object') return false;
      if (holder[key] === value) return false;
      holder[key] = value;
      return true;
    };
    changed = assignValue(target, 'baseKV', kv) || changed;
    changed = assignValue(target, 'kV', kv) || changed;
    changed = assignValue(target, 'kv', kv) || changed;
    changed = assignValue(target, 'prefault_voltage', kv) || changed;
    if (!target.props || typeof target.props !== 'object') target.props = {};
    changed = assignValue(target.props, 'baseKV', kv) || changed;
    changed = assignValue(target.props, 'kV', kv) || changed;
    changed = assignValue(target.props, 'kv', kv) || changed;
    changed = assignValue(target.props, 'prefault_voltage', kv) || changed;
    return changed;
  }

  function assignInheritedVoltage(target, voltageValue, connection = null, resolvedVolts = null) {
    if (!target) return false;
    const num = parseVoltageNumber(voltageValue);
    if (num === null) return false;
    const formatted = formatVoltageString(num);
    if (!formatted) return false;
    const normalizedVolts = Number.isFinite(resolvedVolts)
      ? resolvedVolts
      : normalizeVoltageToVolts(voltageValue ?? num);
    if (!target.props || typeof target.props !== 'object') target.props = {};
    const baseChanged = applyInheritedBaseVoltage(target, normalizedVolts);
    const current = target.voltage ?? '';
    const changed = String(current) !== formatted;
    const connectionChanged = connection ? String(connection.voltage ?? '') !== formatted : false;
    target.voltage = formatted;
    target.props.voltage = formatted;
    target.props.volts = formatted;
    if (connection) {
      if (!connection.props || typeof connection.props !== 'object') connection.props = {};
      connection.voltage = formatted;
      connection.props.voltage = formatted;
      connection.props.volts = formatted;
    }
    if (changed || connectionChanged || baseChanged) scheduleImplicitHistoryUpdate();
    return changed || connectionChanged || baseChanged;
  }

  /** A joined link or pin shows the voltage of what it is wired to; the walk goes past it. */
  function labelConnectors(connectors) {
    connectors.forEach(({ link, far, farPort, connection }) => {
      if (link.type === 'subsystem' && link.ports?.length > 1) return;
      const value = far.type === 'transformer'
        ? resolveTransformerVoltageValue(far, normalizePortIndex(farPort), getComponentMeta())
        : far.voltage;
      if (parseVoltageNumber(value) === null) return;
      assignInheritedVoltage(link, value, connection, normalizeVoltageToVolts(value));
    });
  }

  function propagateTransformerVoltages({ components: comps, original, connectors }) {
    if (!comps.length) return;
    const byId = new Map();
    comps.forEach(comp => { if (comp?.id) byId.set(comp.id, comp); });
    const inbound = new Map();
    comps.forEach(comp => {
      (comp.connections || []).forEach(conn => {
        if (!byId.has(conn.target)) return;
        if (!inbound.has(conn.target)) inbound.set(conn.target, []);
        inbound.get(conn.target).push({ from: comp, connection: conn });
      });
    });

    comps.forEach(transformer => {
      if (!transformer || transformer.type !== 'transformer') return;
      const ports = transformer.ports || getComponentMeta()[transformer.subtype]?.ports || [];
      const portCount = ports.length || 2;
      const secondaryPorts = [];
      for (let idx = 0; idx < portCount; idx += 1) {
        if (idx === 0 && portCount > 1) continue;
        secondaryPorts.push(idx);
      }
      secondaryPorts.forEach(portIdx => {
        const voltageValue = resolveTransformerVoltageValue(transformer, portIdx, getComponentMeta());
        if (voltageValue === null) return;
        const voltageInVolts = normalizeVoltageToVolts(voltageValue);
        const resolvedVolts = Number.isFinite(voltageInVolts) && voltageInVolts > 0
          ? voltageInVolts
          : null;
        const queue = [];
        const visited = new Set([transformer.id]);
        (transformer.connections || []).forEach(conn => {
          if (normalizePortIndex(conn.sourcePort) !== portIdx) return;
          const target = byId.get(conn.target);
          if (!target || target.type === 'transformer') return;
          queue.push({ component: target, connection: conn });
        });
        (inbound.get(transformer.id) || []).forEach(entry => {
          if (normalizePortIndex(entry.connection?.targetPort) !== portIdx) return;
          const sourceComp = entry.from;
          if (!sourceComp || sourceComp.type === 'transformer') return;
          queue.push({ component: sourceComp, connection: entry.connection });
        });
        while (queue.length) {
          const { component: current, connection } = queue.shift();
          if (!current || visited.has(current.id)) continue;
          visited.add(current.id);
          assignInheritedVoltage(original(current), voltageValue, connection, resolvedVolts);
          (current.connections || []).forEach(conn => {
            const neighbor = byId.get(conn.target);
            if (!neighbor || neighbor.type === 'transformer' || visited.has(neighbor.id)) return;
            queue.push({ component: neighbor, connection: conn });
          });
          (inbound.get(current.id) || []).forEach(entry => {
            const neighbor = entry.from;
            if (!neighbor || neighbor.type === 'transformer' || visited.has(neighbor.id)) return;
            queue.push({ component: neighbor, connection: entry.connection });
          });
        }
      });
    });
    labelConnectors(connectors);
  }

  function gatherNeighborEntries(component, byId, inbound) {
    const neighbors = [];
    if (!component || !byId) return neighbors;
    (component.connections || []).forEach(conn => {
      if (!conn || !byId.has(conn.target)) return;
      neighbors.push({ component: byId.get(conn.target), connection: conn });
    });
    const inboundEntries = component?.id ? inbound.get(component.id) : null;
    (inboundEntries || []).forEach(entry => {
      if (!entry || !entry.from) return;
      neighbors.push({ component: entry.from, connection: entry.connection });
    });
    return neighbors;
  }

  function propagateSourceVoltagesToBuses(scope = getSheets()) {
    const { components: comps, original, connectors } = joinedDrawing(componentsOf(scope));
    if (!comps.length) return;
    const byId = new Map();
    comps.forEach(comp => { if (comp?.id) byId.set(comp.id, comp); });
    if (!byId.size) return;

    const inbound = new Map();
    comps.forEach(comp => {
      (comp?.connections || []).forEach(conn => {
        if (!conn || !conn.target || !byId.has(conn.target)) return;
        if (!inbound.has(conn.target)) inbound.set(conn.target, []);
        inbound.get(conn.target).push({ from: comp, connection: conn });
      });
    });

    comps.forEach(source => {
      if (!isSourceComponent(source)) return;
      let voltageValue = computeComponentOperatingVoltage(source);
      if (!Number.isFinite(voltageValue)) voltageValue = resolveNominalVoltage(source);
      if (!Number.isFinite(voltageValue)) voltageValue = parseVoltageNumber(source?.voltage);
      if (!Number.isFinite(voltageValue)) voltageValue = parseVoltageNumber(source?.props?.voltage || source?.props?.volts);
      if (!Number.isFinite(voltageValue)) return;
      const voltageInVolts = normalizeVoltageToVolts(voltageValue);
      const resolvedVolts = Number.isFinite(voltageInVolts) && voltageInVolts > 0
        ? voltageInVolts
        : null;

      const visited = new Set([source.id]);
      const queue = gatherNeighborEntries(source, byId, inbound);
      while (queue.length) {
        const { component: neighbor, connection } = queue.shift();
        if (!neighbor || visited.has(neighbor.id)) continue;
        visited.add(neighbor.id);
        if (neighbor.type === 'transformer') continue;
        if (isSourceComponent(neighbor)) continue;
        if (isBusComponent(neighbor)) {
          assignInheritedVoltage(original(neighbor), voltageValue, connection, resolvedVolts);
        }
        gatherNeighborEntries(neighbor, byId, inbound).forEach(entry => {
          if (!entry.component || visited.has(entry.component.id)) return;
          queue.push(entry);
        });
      }
    });
    labelConnectors(connectors);
  }

  function applyTransformerVoltages(scope = getSheets()) {
    propagateTransformerVoltages(joinedDrawing(componentsOf(scope)));
  }

  return { assignInheritedVoltage, propagateSourceVoltagesToBuses, applyTransformerVoltages };
}
