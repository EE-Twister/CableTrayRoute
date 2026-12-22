// @ts-check
// How the fault current at a location divides among the protective devices that feed it, and what is
// left when some of them have opened.
//
// On a double-ended board each main carries only its own share of the fault, so it must be timed on
// that share. The network solver reports shares per source, which is not enough: two transformers fed
// by one utility are one source and two paths. Here each device gets a very small series impedance,
// so its current can be read from the solved network like that of any other branch.
import { solveShortCircuitNetwork } from './shortCircuitNetwork.mjs';

/**
 * @typedef {import('./shortCircuitNetwork.mjs').NetworkComponent} NetworkComponent
 * @typedef {import('./shortCircuitNetwork.mjs').NetworkAdapter} NetworkAdapter
 * @typedef {{ deviceId: string | null, sourceId?: string, share: number }} FaultCurrentPath
 *   `deviceId` is null for current that reaches the fault through no such device
 * @typedef {{ totalKA: number, paths: FaultCurrentPath[], motorShare: number }} FaultCurrentSplit
 */

/** Series reactance (ohm) given to a device: far below any cable, far above rounding error. */
const DEVICE_REACTANCE_OHM = 1e-7;
/** Shares below this are rounding, not a path. */
const MIN_SHARE = 0.001;
/** Current that no traced path explains: above this the split is not trusted. */
const MAX_UNTRACED_SHARE = 0.02;
/** Largest first; equal shares keep the drawing's order. */
const bySize = (/** @type {FaultCurrentPath} */ a, /** @type {FaultCurrentPath} */ b) => Math.round(b.share * 1e4) - Math.round(a.share * 1e4);
const UNTRACED = 'Part of the current could not be traced to a device.';

/**
 * @param {NetworkComponent[]} comps unique components (one per id)
 * @param {NetworkAdapter} adapter the adapter the short-circuit network was solved with
 * @param {(comp: NetworkComponent) => boolean} isDevice devices that can clear a fault
 * @param {{ baseMVA?: number }} [options]
 * @returns {(faultId: string, totalKA: number, openedIds?: string[]) => FaultCurrentSplit | { reason: string } | null}
 *   `totalKA` is the current with nothing opened. Null where the location is on a plain radial feed,
 *   so its one device carries all of the current, and where nothing feeds it once `openedIds` are open.
 */
export function createFaultCurrentSplit(comps, adapter, isDevice, options = {}) {
  /** @type {Map<string, ReturnType<typeof solveWithOpen>>} */
  const states = new Map();
  const stateFor = (/** @type {string[]} */ openedIds) => {
    const key = [...openedIds].sort().join('\n');
    let state = states.get(key);
    if (!state) {
      state = solveWithOpen(comps, adapter, isDevice, new Set(openedIds), options);
      states.set(key, state);
    }
    return state;
  };
  return (faultId, totalKA, openedIds = []) => {
    const intact = stateFor([]);
    if (!openedIds.length) return intact.split(faultId, totalKA);
    const before = intact.node(faultId);
    const state = stateFor(openedIds);
    const after = state.node(faultId);
    if (!before || !after || !(totalKA > 0)) return null;
    // The Thevenin current goes as 1/Z; converter current is added to it, as in the study.
    const driven = Math.max(0, totalKA - before.injectionKA) * (Math.hypot(before.z.r, before.z.x) / Math.hypot(after.z.r, after.z.x)) * (after.emfFactor / before.emfFactor);
    return state.split(faultId, (after.convertersOnly ? 0 : driven) + after.injectionKA);
  };
}

/**
 * @param {NetworkComponent[]} comps
 * @param {NetworkAdapter} adapter
 * @param {(comp: NetworkComponent) => boolean} isDevice
 * @param {Set<string>} opened devices taken as open besides those the drawing shows open
 * @param {{ baseMVA?: number }} options
 */
function solveWithOpen(comps, adapter, isDevice, opened, options) {
  const idOf = (/** @type {NetworkComponent} */ comp) => /** @type {string} */ (comp.id);
  const isOpen = (/** @type {NetworkComponent} */ comp) => opened.has(idOf(comp)) || adapter.isOpen(comp);
  const byId = new Map(comps.map(comp => [idOf(comp), comp]));
  const closed = comps.filter(comp => !isOpen(comp));
  const devices = new Set(closed
    .filter(comp => isDevice(comp) && !adapter.isSource(comp) && !adapter.isTransformer(comp))
    .map(idOf));

  /** @type {Map<string, { into: Set<string>, outOf: Set<string> }>} */
  const wires = new Map(closed.map(comp => [idOf(comp), { into: new Set(), outOf: new Set() }]));
  closed.forEach(comp => (comp.connections || []).forEach(connection => {
    const from = wires.get(idOf(comp));
    const landing = typeof connection?.target === 'string' ? wires.get(connection.target) : undefined;
    if (!from || !landing || from === landing) return;
    from.outOf.add(/** @type {string} */ (connection.target));
    landing.into.add(idOf(comp));
  }));
  // The solver puts wires drawn to a component on one terminal and wires drawn from it on the other.
  // A tie or main with both wires drawn the same way would have no current through it, so one of the
  // two is moved to the free terminal. A transformer's own wire stays: it names the winding.
  /** @type {Map<string, string>} device id -> neighbour moved to the other terminal */
  const moved = new Map();
  devices.forEach(id => {
    const { into, outOf } = /** @type {{ into: Set<string>, outOf: Set<string> }} */ (wires.get(id));
    const [full, empty] = into.size ? [into, outOf] : [outOf, into];
    if (empty.size || full.size < 2) return;
    const neighbour = [...full].reverse().find(other => !adapter.isTransformer(/** @type {NetworkComponent} */ (byId.get(other))));
    if (neighbour === undefined) return;
    full.delete(neighbour);
    empty.add(neighbour);
    moved.set(id, neighbour);
  });

  const network = solveShortCircuitNetwork(comps, {
    ...adapter,
    isOpen,
    reportsCurrent: comp => devices.has(idOf(comp)),
    onOtherTerminal: (comp, neighbour) => moved.get(idOf(comp)) === neighbour.id,
    ownImpedance: comp => {
      const own = adapter.ownImpedance(comp);
      return devices.has(idOf(comp)) ? { r: own.r, x: own.x + DEVICE_REACTANCE_OHM } : own;
    }
  }, { baseMVA: options.baseMVA });

  const around = (/** @type {string} */ id) => {
    const own = wires.get(id);
    return own ? [...new Set([...own.into, ...own.outOf])] : [];
  };
  const feeds = (/** @type {string} */ id) => {
    const comp = /** @type {NetworkComponent} */ (byId.get(id));
    return adapter.isSource(comp) || Boolean(adapter.isConverter?.(comp));
  };

  /**
   * Everything reachable from `start` without entering `blocked` or passing through `stopAt`.
   * @param {string[]} start
   * @param {Set<string>} blocked
   * @param {(id: string) => boolean} [stopAt] reached, but not passed through
   */
  const reach = (start, blocked, stopAt = () => false) => {
    const seen = new Set(start.filter(id => !blocked.has(id)));
    const queue = [...seen];
    while (queue.length) {
      const id = /** @type {string} */ (queue.shift());
      if (stopAt(id)) continue;
      for (const next of around(id)) {
        if (seen.has(next) || blocked.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return seen;
  };

  /**
   * True when source current can cross the device on its way to the fault. A feeder breaker with only
   * running motors behind it carries fault current too, but it is not what keeps the arc supplied.
   * @param {string} device
   * @param {string} faultId
   */
  const carriesSource = (device, faultId) => {
    if (device === faultId) return [...reach([...(wires.get(device)?.into || [])], new Set([device]))].some(feeds);
    const sides = around(device);
    return sides.some(from => from !== faultId && sides.some(to => to !== from
      && [...reach([from], new Set([device, faultId, to]))].some(feeds)
      && reach([to], new Set([device, from])).has(faultId)));
  };

  const node = (/** @type {string} */ faultId) => network.solutions.get(faultId) || null;

  /**
   * @param {string} faultId
   * @param {number} totalKA
   * @returns {FaultCurrentSplit | { reason: string } | null}
   */
  const split = (faultId, totalKA) => {
    const note = network.notes.get(faultId);
    if (note) return { reason: note };
    const solution = node(faultId);
    if (!solution || !(totalKA > 0)) return null;
    const driven = Math.max(0, totalKA - solution.injectionKA) / totalKA;

    // The solver faults a component at its outgoing terminal, so a faulted device is itself one of the
    // paths and the others are reached from its outgoing side.
    const own = devices.has(faultId);
    const reached = reach(own ? [...(wires.get(faultId)?.outOf || [])] : [faultId], new Set(own ? [faultId] : []), id => devices.has(id));
    if (own) reached.add(faultId);
    const direct = [...reached].filter(id => !devices.has(id));

    if (solution.convertersOnly) {
      // Fixed currents only, so there is no impedance network to divide them: each converter's current
      // passes the device it sits behind (split evenly in the rare case of several).
      /** @type {Map<string | null, FaultCurrentPath>} */
      const byDevice = new Map();
      const inside = new Set([...direct, faultId]);
      for (const { sourceId, kA } of solution.injections) {
        const passes = direct.includes(sourceId) ? [null] : [...reached].filter(id => devices.has(id)
          && reach(around(id).filter(next => !inside.has(next)), new Set([...inside, id])).has(sourceId));
        passes.forEach(deviceId => {
          const path = byDevice.get(deviceId) || { deviceId, ...(deviceId === null ? { sourceId } : {}), share: 0 };
          path.share += kA / totalKA / passes.length;
          byDevice.set(deviceId, path);
        });
      }
      const paths = [...byDevice.values()].filter(path => path.share >= MIN_SHARE).sort(bySize);
      if (1 - paths.reduce((sum, path) => sum + path.share, 0) > MAX_UNTRACED_SHARE) return { reason: UNTRACED };
      return { totalKA, paths, motorShare: 0 };
    }

    /** @type {FaultCurrentPath[]} */
    const paths = [];
    let accounted = 0;
    let motorShare = 0;
    for (const id of reached) {
      const flow = devices.has(id) ? solution.deviceFlows?.get(id) : null;
      if (!flow) continue;
      const share = Math.min(1, flow.fraction * driven + flow.injectionKA / totalKA);
      if (share < MIN_SHARE) continue;
      accounted += share;
      if (carriesSource(id, faultId)) paths.push({ deviceId: id, share });
      else motorShare += share;
    }
    const directMotors = solution.shares
      .filter(item => item.kind === 'motor' && direct.includes(item.sourceId))
      .reduce((sum, item) => sum + item.fraction * driven, 0);
    motorShare += directMotors;
    const rest = 1 - accounted - directMotors;
    const sourceId = direct.find(feeds);
    if (sourceId !== undefined) {
      if (rest > MIN_SHARE) paths.push({ deviceId: null, sourceId, share: Math.min(1, rest) });
    } else if (rest > MAX_UNTRACED_SHARE) {
      return { reason: UNTRACED };
    }
    paths.sort(bySize);
    return { totalKA, paths, motorShare: Math.max(0, motorShare) };
  };

  return { node, split };
}
