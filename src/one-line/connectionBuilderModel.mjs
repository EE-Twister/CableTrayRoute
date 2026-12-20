// @ts-check
// Connecting components on the one-line: a direct port-to-port link, the
// rules that route a link through a bus both ends already share or put a new
// bus between two impedance devices (taking its voltage from either end), the
// snap that connects a dropped component to a nearby bus or port, and the
// provisional cable a new link gets until the real one is chosen. Nothing
// here touches the DOM or storage; oneline.js supplies the diagram state and
// the editor actions.
import { normalizeCablePhases as parseCablePhases } from '../../utils/cablePhases.js';
import { hasImpedance, hasImpedanceValues } from '../../utils/cableImpedance.js';
import { normalizeVoltageToVolts, toBaseKV } from '../../utils/voltage.js';
import { isFiniteNumber } from '../../utils/finiteNumber.mjs';
import { resolveComponentVoltageVolts, resolveTransformerVoltageValue } from './voltageModel.mjs';

/**
 * Copy a chosen cable onto a connection: the cable, its phases, conductor
 * count and impedance (from the result, else from the cable, else none).
 *
 * @param {any} conn
 * @param {any} result  the cable chooser result: { cable, phases, conductors, impedance }
 * @returns {boolean} false when there is no connection or cable
 */
export function applyCableResultToConnection(conn, result) {
  if (!conn || !result?.cable) return false;
  const updatedCable = { ...result.cable };
  if (hasImpedance(result.cable)) updatedCable.impedance = { ...result.cable.impedance };
  const resolvedPhases = parseCablePhases(result.phases ?? updatedCable);
  updatedCable.phases = resolvedPhases.slice();
  conn.cable = updatedCable;
  conn.phases = resolvedPhases.slice();
  conn.conductors = result.conductors;
  if (result.impedance && typeof result.impedance === 'object') {
    conn.impedance = { ...result.impedance };
  } else if (hasImpedance(updatedCable)) {
    conn.impedance = { ...updatedCable.impedance };
  } else {
    delete conn.impedance;
  }
  return true;
}

/**
 * Whether either component connects to the other.
 *
 * @param {any} a
 * @param {any} b
 */
export function componentsAreLinked(a, b) {
  if (!a || !b) return false;
  const forward = Array.isArray(a.connections) && a.connections.some(conn => conn?.target === b.id);
  if (forward) return true;
  return Array.isArray(b.connections) && b.connections.some(conn => conn?.target === a.id);
}

/**
 * Whether `from` has a connection to `to`.
 *
 * @param {any} from
 * @param {any} to
 */
export function hasForwardConnection(from, to) {
  if (!from || !to) return false;
  return Array.isArray(from.connections) && from.connections.some(conn => conn?.target === to.id);
}

/**
 * Set a bus to a base voltage in kV, in every field the studies read.
 *
 * @param {any} bus
 * @param {number} baseKV
 */
export function applyBusBaseKV(bus, baseKV) {
  if (!bus || !Number.isFinite(baseKV) || baseKV <= 0) return;
  const kv = Number(baseKV.toFixed(6));
  const volts = Number((kv * 1000).toFixed(3));
  bus.baseKV = kv;
  bus.kV = kv;
  bus.kv = kv;
  bus.prefault_voltage = kv;
  bus.voltage = kv;
  bus.volts = volts;
  if (!bus.props || typeof bus.props !== 'object') bus.props = {};
  bus.props.baseKV = kv;
  bus.props.kV = kv;
  bus.props.volts = volts;
  bus.props.prefault_voltage = kv;
}

/**
 * @typedef {{
 *   getComponents: () => any[],
 *   getComponentMeta: () => Record<string, any>,
 *   getGrid: () => { enabled: boolean, size: number },
 *   getCables: () => any[],
 *   getComponentTag: (component: any) => string,
 *   isBusComponent: (component: any) => boolean,
 *   resolveComponentCategory: (component: any) => string,
 *   resolveComponentMeta: (component: any) => any,
 *   resolveConnectionVoltageVolts: (component: any, connection: any, role: string) => any,
 *   normalizePortIndex: (port: unknown) => any,
 *   portInUse: (component: any, portIndex: number, skipConnection?: any) => boolean,
 *   portPosition: (component: any, portIndex: number) => { x: number, y: number },
 *   addComponent: (options: Record<string, any>) => any,
 *   addRaceway: (raceway: Record<string, string>) => unknown
 * }} ConnectionBuilderDeps
 */

/**
 * The connection actions, over the current diagram.
 *
 * @param {ConnectionBuilderDeps} deps
 */
export function createConnectionBuilder(deps) {
  const {
    getComponents,
    getComponentMeta,
    getGrid,
    getCables,
    getComponentTag,
    isBusComponent,
    resolveComponentCategory,
    resolveComponentMeta,
    resolveConnectionVoltageVolts,
    normalizePortIndex,
    portInUse,
    portPosition,
    addComponent,
    addRaceway
  } = deps;

  // A placeholder cable for a new connection, tagged CBL-<from>-<to> (made
  // unique against every cable on the drawing and in the schedule), with the
  // source's phases, else the target's, else A, B and C.
  function createProvisionalCableResult(source, target) {
    const sourceTag = getComponentTag(source) || source?.id || 'FROM';
    const targetTag = getComponentTag(target) || target?.id || 'TO';
    const baseTag = `CBL-${sourceTag}-${targetTag}`
      .replace(/[^A-Za-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || `CBL-${Date.now()}`;
    const usedTags = new Set();
    getComponents().forEach(comp => {
      (comp.connections || []).forEach(conn => {
        if (conn?.cable?.tag) usedTags.add(String(conn.cable.tag));
      });
      if (comp?.cable?.tag) usedTags.add(String(comp.cable.tag));
    });
    getCables().forEach(cable => {
      if (cable?.tag) usedTags.add(String(cable.tag));
    });
    let tag = baseTag;
    let suffix = 2;
    while (usedTags.has(tag)) {
      tag = `${baseTag}-${suffix}`;
      suffix += 1;
    }
    const sourcePhases = parseCablePhases(source?.phases || source?.props?.phases || source);
    const targetPhases = parseCablePhases(target?.phases || target?.props?.phases || target);
    const phases = sourcePhases.length ? sourcePhases : targetPhases.length ? targetPhases : ['A', 'B', 'C'];
    const conductors = phases.length || 3;
    return {
      cable: {
        tag,
        cable_type: 'TBD',
        conductor_size: 'TBD',
        conductor_material: 'TBD',
        length: '',
        phases: phases.slice(),
        provisional: true,
        from_tag: sourceTag,
        to_tag: targetTag
      },
      phases: phases.slice(),
      conductors,
      impedance: { r: 0, x: 0 }
    };
  }

  function findSharedBusBetween(a, b) {
    if (!a || !b) return null;
    return getComponents().find(comp => {
      if (!isBusComponent(comp) || comp === a || comp === b) return false;
      const linkedToA = componentsAreLinked(comp, a);
      const linkedToB = componentsAreLinked(comp, b);
      return linkedToA && linkedToB;
    }) || null;
  }

  function isImpedanceDevice(comp) {
    if (!comp) return false;
    if (isBusComponent(comp)) return false;
    const category = resolveComponentCategory(comp);
    if (!category || category === 'annotations' || category === 'links') return false;
    if (category === 'cable') {
      return hasImpedance(comp) || hasImpedanceValues(comp?.cable) || hasImpedanceValues(comp?.seriesImpedance);
    }
    return hasImpedance(comp);
  }

  function getDefaultBusSubtype() {
    const componentMeta = getComponentMeta();
    const entry = Object.keys(componentMeta).find(key => componentMeta[key]?.type === 'bus');
    return entry || 'Bus';
  }

  // The port nearest a point, preferring free ports.
  function nearestPortIndexForPoint(comp, point) {
    if (!comp) return 0;
    const meta = resolveComponentMeta(comp);
    const ports = comp.ports || meta.ports || [];
    if (!ports.length) return 0;
    const target = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
    let bestIdx = 0;
    let bestScore = Infinity;
    ports.forEach((_, idx) => {
      const pos = portPosition(comp, idx);
      if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return;
      const baseDist = Math.hypot(pos.x - (target ? target.x : pos.x), pos.y - (target ? target.y : pos.y));
      const occupied = portInUse(comp, idx);
      const score = occupied ? baseDist + 1000 : baseDist;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  function inferComponentPortBaseKV(comp, portIndex, role = 'source') {
    if (!comp) return null;
    const idx = normalizePortIndex(portIndex);
    let volts = null;
    if (comp.type === 'transformer' && Number.isFinite(idx)) {
      const portVoltage = resolveTransformerVoltageValue(comp, idx, getComponentMeta());
      const normalized = normalizeVoltageToVolts(portVoltage);
      if (Number.isFinite(normalized) && normalized > 0) {
        volts = normalized;
      }
    }
    if (volts === null) {
      const mockConnection = role === 'target'
        ? { targetPort: idx }
        : { sourcePort: idx };
      const resolved = resolveConnectionVoltageVolts(comp, mockConnection, role);
      if (Number.isFinite(resolved) && resolved > 0) {
        volts = resolved;
      }
    }
    if (volts === null) {
      const componentVoltage = resolveComponentVoltageVolts(comp);
      if (Number.isFinite(componentVoltage) && componentVoltage > 0) {
        volts = componentVoltage;
      }
    }
    if (volts === null) {
      const base = toBaseKV(comp?.baseKV ?? comp?.kV ?? comp?.kv ?? comp?.prefault_voltage);
      return isFiniteNumber(base) && base > 0 ? base : null;
    }
    const baseKV = toBaseKV(volts);
    return isFiniteNumber(baseKV) && baseKV > 0 ? baseKV : null;
  }

  function inferBusBaseKV(fromComp, fromPort, toComp, toPort) {
    const candidates = [];
    const fromBase = inferComponentPortBaseKV(fromComp, fromPort, 'source');
    if (isFiniteNumber(fromBase) && fromBase > 0) candidates.push(fromBase);
    const toBase = inferComponentPortBaseKV(toComp, toPort, 'target');
    if (isFiniteNumber(toBase) && toBase > 0) candidates.push(toBase);
    if (!candidates.length) return null;
    return candidates.find(kv => kv >= 0.001) ?? candidates[0];
  }

  // Link two ports. Returns false when they are already linked or a port is taken.
  function ensureDirectConnection(fromComp, toComp, fromPort, toPort) {
    if (!fromComp || !toComp) return false;
    fromComp.connections = fromComp.connections || [];
    const fromIdx = normalizePortIndex(fromPort);
    const toIdx = normalizePortIndex(toPort);
    const existingConn = fromComp.connections.find(conn => conn.target === toComp.id) || null;
    if (existingConn && normalizePortIndex(existingConn.sourcePort) === fromIdx && normalizePortIndex(existingConn.targetPort) === toIdx) {
      return false;
    }
    if (portInUse(fromComp, fromIdx, existingConn)) return false;
    if (portInUse(toComp, toIdx, existingConn)) return false;
    if (existingConn) {
      existingConn.sourcePort = fromIdx;
      existingConn.targetPort = toIdx;
      delete existingConn.mid;
      delete existingConn.dir;
      return true;
    }
    const newConn = {
      target: toComp.id,
      sourcePort: fromIdx,
      targetPort: toIdx,
      cable: null,
      phases: [],
      conductors: 0,
      impedance: { r: 0, x: 0 },
      rating: null
    };
    fromComp.connections.push(newConn);
    try {
      const fromTag = getComponentTag(fromComp) || fromComp?.id || '';
      const toTag = getComponentTag(toComp) || toComp?.id || '';
      addRaceway({ conduit_id: `${fromTag}-${toTag}`, from_tag: fromTag, to_tag: toTag });
    } catch (err) {
      console.error('Failed to record connection', err);
    }
    return true;
  }

  // Link two components, through a bus they share, or through a new bus
  // between two impedance devices; otherwise directly.
  function ensureConnection(fromComp, toComp, fromPort, toPort) {
    if (!fromComp || !toComp) return false;
    fromComp.connections = fromComp.connections || [];
    const fromIdx = normalizePortIndex(fromPort);
    const toIdx = normalizePortIndex(toPort);
    const sharedBus = findSharedBusBetween(fromComp, toComp);
    if (sharedBus) {
      let changed = false;
      const startPos = portPosition(fromComp, fromIdx);
      const endPos = portPosition(toComp, toIdx);
      if (!hasForwardConnection(fromComp, sharedBus)) {
        const busPort = nearestPortIndexForPoint(sharedBus, startPos);
        changed = ensureConnection(fromComp, sharedBus, fromIdx, busPort) || changed;
      }
      if (!hasForwardConnection(sharedBus, toComp)) {
        const busPort = nearestPortIndexForPoint(sharedBus, endPos);
        changed = ensureConnection(sharedBus, toComp, busPort, toIdx) || changed;
      }
      return changed;
    }
    const linkedBus = getComponents().find(comp => {
      if (!isBusComponent(comp) || comp === fromComp || comp === toComp) return false;
      return componentsAreLinked(comp, fromComp) || componentsAreLinked(comp, toComp);
    });
    if (linkedBus && (isBusComponent(fromComp) || isBusComponent(toComp))) {
      const busComp = isBusComponent(fromComp) ? fromComp : toComp;
      const otherComp = busComp === fromComp ? toComp : fromComp;
      const linkedToBus = componentsAreLinked(linkedBus, busComp);
      const linkedToOther = componentsAreLinked(linkedBus, otherComp);
      if (linkedToBus && linkedToOther) {
        // Only reroute through an intermediate bus when it already links both components.
        let changed = false;
        const startPos = portPosition(fromComp, fromIdx);
        const endPos = portPosition(toComp, toIdx);
        if (!hasForwardConnection(fromComp, linkedBus)) {
          const busPort = nearestPortIndexForPoint(linkedBus, startPos);
          changed = ensureConnection(fromComp, linkedBus, fromIdx, busPort) || changed;
        }
        if (!hasForwardConnection(linkedBus, toComp)) {
          const busPort = nearestPortIndexForPoint(linkedBus, endPos);
          changed = ensureConnection(linkedBus, toComp, busPort, toIdx) || changed;
        }
        if (changed) return true;
      }
    }
    if (isImpedanceDevice(fromComp) && isImpedanceDevice(toComp) && !componentsAreLinked(fromComp, toComp) && !portInUse(fromComp, fromIdx) && !portInUse(toComp, toIdx)) {
      const startPos = portPosition(fromComp, fromIdx);
      const endPos = portPosition(toComp, toIdx);
      const busKey = getDefaultBusSubtype();
      const busMeta = getComponentMeta()[busKey] || {};
      const defaultWidth = Number.isFinite(busMeta.width) ? busMeta.width : 200;
      const defaultHeight = Number.isFinite(busMeta.height) ? busMeta.height : 20;
      let busX = ((startPos?.x ?? 0) + (endPos?.x ?? 0)) / 2 - defaultWidth / 2;
      let busY = ((startPos?.y ?? 0) + (endPos?.y ?? 0)) / 2 - defaultHeight / 2;
      const grid = getGrid();
      if (grid.enabled) {
        busX = Math.round(busX / grid.size) * grid.size;
        busY = Math.round(busY / grid.size) * grid.size;
      }
      const bus = addComponent({ subtype: busKey, type: 'bus', x: busX, y: busY, skipHistory: true });
      if (!bus) return false;
      bus.x = busX;
      bus.y = busY;
      const inferredKV = inferBusBaseKV(fromComp, fromIdx, toComp, toIdx);
      if (isFiniteNumber(inferredKV) && inferredKV > 0) {
        applyBusBaseKV(bus, inferredKV);
      }
      const busFromPort = nearestPortIndexForPoint(bus, startPos);
      const createdA = ensureConnection(fromComp, bus, fromIdx, busFromPort);
      // Choose the second bus port after the first link holds its port: when the
      // two devices' ports meet, both links would otherwise ask for the same port
      // and the second would fail, leaving one device off the new bus.
      const busToPort = nearestPortIndexForPoint(bus, endPos);
      const createdB = ensureConnection(bus, toComp, busToPort, toIdx);
      return createdA || createdB;
    }
    const existingConn = fromComp.connections.find(conn => conn.target === toComp.id) || null;
    if (existingConn && normalizePortIndex(existingConn.sourcePort) === fromIdx && normalizePortIndex(existingConn.targetPort) === toIdx) {
      return false;
    }
    if (portInUse(fromComp, fromIdx, existingConn)) return false;
    if (portInUse(toComp, toIdx, existingConn)) return false;
    if (existingConn) {
      existingConn.sourcePort = fromIdx;
      existingConn.targetPort = toIdx;
      delete existingConn.mid;
      delete existingConn.dir;
      return true;
    }
    const newConn = {
      target: toComp.id,
      sourcePort: fromIdx,
      targetPort: toIdx,
      cable: null,
      phases: [],
      conductors: 0,
      impedance: { r: 0, x: 0 },
      rating: null
    };
    fromComp.connections.push(newConn);
    try {
      const fromTag = getComponentTag(fromComp) || fromComp?.id || '';
      const toTag = getComponentTag(toComp) || toComp?.id || '';
      addRaceway({ conduit_id: `${fromTag}-${toTag}`, from_tag: fromTag, to_tag: toTag });
    } catch (err) {
      console.error('Failed to record connection', err);
    }
    return true;
  }

  // Move a component onto the nearest port of another component, when within
  // half a grid step (at least 12 units), and connect them.
  function autoAttachComponent(comp, exclude = new Set()) {
    if (!comp) return false;
    const meta = resolveComponentMeta(comp);
    const ports = comp.ports || meta.ports;
    if (!ports || !ports.length) return false;
    let best = /** @type {{ distance: number, portIdx: number, other: any, otherIdx: number, compPos: { x: number, y: number }, otherPos: { x: number, y: number } } | null} */ (null);
    getComponents().forEach(other => {
      if (other === comp || exclude.has(other)) return;
      const otherPorts = other.ports || resolveComponentMeta(other).ports;
      if (!otherPorts || !otherPorts.length) return;
      const link = comp.connections?.find(conn => conn.target === other.id) || other.connections?.find(conn => conn.target === comp.id);
      ports.forEach((_, portIdx) => {
        const compPos = portPosition(comp, portIdx);
        otherPorts.forEach((__, otherIdx) => {
          const otherPos = portPosition(other, otherIdx);
          const dist = Math.hypot(otherPos.x - compPos.x, otherPos.y - compPos.y);
          if ((!best || dist < best.distance) && !portInUse(comp, portIdx, link) && !portInUse(other, otherIdx, link)) {
            best = {
              distance: dist,
              portIdx,
              other,
              otherIdx,
              compPos,
              otherPos
            };
          }
        });
      });
    });
    if (!best) return false;
    const threshold = Math.max(12, getGrid().size / 2);
    if (best.distance > threshold) return false;
    const updatedCompPos = portPosition(comp, best.portIdx);
    const dx = best.otherPos.x - updatedCompPos.x;
    const dy = best.otherPos.y - updatedCompPos.y;
    let changed = false;
    if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
      comp.x = Number((comp.x + dx).toFixed(2));
      comp.y = Number((comp.y + dy).toFixed(2));
      changed = true;
    }
    const connected = ensureConnection(comp, best.other, best.portIdx, best.otherIdx);
    return changed || connected;
  }

  /**
   * Gap #35 – Snap-to-Bus Auto-Connection.
   * When a non-bus component is dropped near a bus (within snapRadius px),
   * automatically connect the nearest port of the component to the nearest
   * available port of that bus.  Returns true if a connection was made.
   */
  function snapToNearestBus(comp, snapRadius = 30) {
    if (!comp || isBusComponent(comp)) return false;
    const meta = resolveComponentMeta(comp);
    const ports = comp.ports || meta.ports || [];
    if (!ports.length) return false;
    let best = /** @type {{ distance: number, portIdx: number, bus: any, busPortIdx: number } | null} */ (null);
    getComponents().forEach(bus => {
      if (!isBusComponent(bus) || bus === comp) return;
      const busMeta = resolveComponentMeta(bus);
      const busPorts = bus.ports || busMeta.ports || [];
      ports.forEach((_, portIdx) => {
        const compPos = portPosition(comp, portIdx);
        if (!Number.isFinite(compPos.x) || !Number.isFinite(compPos.y)) return;
        const busPortIdx = nearestPortIndexForPoint(bus, compPos);
        const busPos = portPosition(bus, busPortIdx);
        if (!Number.isFinite(busPos.x) || !Number.isFinite(busPos.y)) return;
        const dist = Math.hypot(busPos.x - compPos.x, busPos.y - compPos.y);
        if (!best || dist < best.distance) {
          best = { distance: dist, portIdx, bus, busPortIdx };
        }
      });
    });
    if (!best || best.distance > snapRadius) return false;
    return ensureConnection(comp, best.bus, best.portIdx, best.busPortIdx);
  }

  return {
    autoAttachComponent,
    createProvisionalCableResult,
    ensureConnection,
    ensureDirectConnection,
    findSharedBusBetween,
    inferBusBaseKV,
    isImpedanceDevice,
    nearestPortIndexForPoint,
    snapToNearestBus
  };
}
