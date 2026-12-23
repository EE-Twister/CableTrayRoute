// @ts-check
// A transformer has a fault level at each winding, at that winding's own voltage. This module splits a drawing
// at the winding terminals so the short-circuit study can solve each one like a bus, and lists the sides of a
// saved result for the pages and reports that show them.

/** @typedef {{ port: number, side: string, kv: number | null, id: string }} WindingTerminal */

const SIDE_NAMES = ['primary', 'secondary', 'tertiary'];

/** @param {unknown} port @param {number} fallback */
const portOr = (port, fallback) => (port === undefined || port === null || port === '' || !Number.isFinite(Number(port)) ? fallback : Number(port));

/**
 * The winding a transformer is fed at: the lowest one with a source beyond it, else the primary.
 * @param {string} id
 * @param {any[]} comps
 * @param {(comp: any) => boolean} isSource
 */
function feedPort(id, comps, isSource) {
  /** @type {Map<string, Set<string>>} */
  const links = new Map(comps.map(comp => [comp.id, new Set()]));
  /** @type {Map<number, string[]>} */
  const starts = new Map();
  const byId = new Map(comps.map(comp => [comp.id, comp]));
  comps.forEach(comp => (comp.connections || []).forEach((/** @type {any} */ connection) => {
    if (!byId.has(connection?.target) || connection.target === comp.id) return;
    if (comp.id === id || connection.target === id) {
      const port = comp.id === id ? portOr(connection.sourcePort, 1) : portOr(connection.targetPort, 0);
      starts.set(port, [...(starts.get(port) || []), comp.id === id ? connection.target : comp.id]);
      return;
    }
    links.get(comp.id)?.add(connection.target);
    links.get(connection.target)?.add(comp.id);
  }));
  for (const port of [...starts.keys()].sort((a, b) => a - b)) {
    const queue = [...(starts.get(port) || [])];
    const seen = new Set([id, ...queue]);
    while (queue.length) {
      const current = /** @type {string} */ (queue.shift());
      if (isSource(byId.get(current))) return port;
      (links.get(current) || []).forEach(next => { if (!seen.has(next)) { seen.add(next); queue.push(next); } });
    }
  }
  return 0;
}

/**
 * The same drawing with a bus at every winding terminal of the transformers `windingKVs` answers for. Whatever
 * was wired to a winding is wired to its bus, so nothing else in the network changes.
 *
 * @param {any[]} comps unique components
 * @param {{ windingKVs: (xfmr: any) => Array<number | null> | null, isSource: (comp: any) => boolean, tagOf: (comp: any) => string }} adapter
 * @returns {{ components: any[], terminals: Map<string, { feed: number, windings: WindingTerminal[] }> }}
 */
export function splitAtWindings(comps, { windingKVs, isSource, tagOf }) {
  /** @type {Map<string, { feed: number, windings: WindingTerminal[] }>} */
  const terminals = new Map();
  comps.forEach(comp => {
    const kvs = comp?.id && comp.type === 'transformer' ? windingKVs(comp) : null;
    if (!kvs) return;
    terminals.set(comp.id, {
      feed: feedPort(comp.id, comps, isSource),
      windings: kvs.map((kv, port) => ({ port, side: SIDE_NAMES[port], kv, id: `${comp.id}::winding-${port}` }))
    });
  });
  if (!terminals.size) return { components: comps, terminals };
  /** @type {Map<string, any>} */
  const buses = new Map();
  terminals.forEach(({ feed, windings }, id) => {
    const xfmr = comps.find(comp => comp.id === id);
    windings.forEach(winding => {
      if (!winding.kv) return;
      buses.set(winding.id, {
        id: winding.id, type: 'bus', subtype: 'Bus', label: tagOf(xfmr) || id,
        baseKV: winding.kv, kV: winding.kv, prefault_voltage: winding.kv,
        ...(xfmr.method ? { method: xfmr.method } : {}),
        connections: winding.port === feed ? [{ target: id, sourcePort: 0, targetPort: feed }] : []
      });
    });
  });
  /** The bus at a winding, or null where that winding has none. @param {string} id @param {number} port */
  const busAt = (id, port) => {
    const winding = terminals.get(id)?.windings.find(item => item.port === port);
    return winding && buses.has(winding.id) ? winding.id : null;
  };
  const components = comps.map(comp => {
    /** @type {any[]} */
    const kept = [];
    (comp.connections || []).forEach((/** @type {any} */ connection) => {
      const landing = busAt(connection?.target, portOr(connection?.targetPort, 0));
      const next = landing ? { ...connection, target: landing, targetPort: 0 } : connection;
      const leaving = busAt(comp.id, portOr(connection?.sourcePort, 1));
      if (leaving) buses.get(leaving).connections.push({ ...next, sourcePort: 0 });
      else kept.push(next);
    });
    const split = terminals.get(comp.id);
    split?.windings.forEach(winding => {
      if (winding.port !== split.feed && buses.has(winding.id)) kept.push({ target: winding.id, sourcePort: winding.port, targetPort: 0 });
    });
    return { ...comp, connections: kept };
  });
  return { components: [...components, ...buses.values()], terminals };
}

const SIDE_FIELDS = [
  'method', 'prefaultKV', 'threePhaseKA', 'lineToGroundKA', 'lineToLineKA', 'doubleLineGroundKA', 'asymKA', 'asymXR',
  'cFactor', 'kappa', 'mu', 'ip', 'Ib', 'Ith', 'validity', 'calculationStatus', 'requiredInputs', 'warnings', 'lineToGroundNote'
];

/**
 * One side of a transformer as it is kept on the transformer's result.
 * @param {WindingTerminal} winding
 * @param {any} result the study result at that terminal, or undefined where the winding has no voltage
 * @param {string} tag
 */
export function windingResult(winding, result, tag) {
  if (!result) {
    return {
      side: winding.side, port: winding.port, prefaultKV: null, threePhaseKA: null,
      validity: 'unevaluated', calculationStatus: 'incomplete',
      requiredInputs: [`${tag}: enter the ${winding.side} voltage to get the fault current on that side.`]
    };
  }
  return {
    side: winding.side,
    port: winding.port,
    ...(result.impedanceProvenance?.zeroSequence?.solver === 'positive-sequence-assumed' ? { groundFaultAssumed: result.impedanceProvenance.zeroSequence.reason || true } : {}),
    ...Object.fromEntries(SIDE_FIELDS.filter(field => result[field] !== undefined).map(field => [field, result[field]]))
  };
}

/**
 * Result rows for a table or report: a transformer gives one row per winding, everything else one row.
 * @param {Array<[string, any]>} entries
 * @returns {Array<[string, any]>}
 */
export function faultResultRows(entries) {
  return entries.flatMap(([id, result]) => {
    if (!Array.isArray(result?.windings) || !result.windings.length) return [/** @type {[string, any]} */ ([id, result])];
    const { windings, reportedSide, inputFingerprint, calculatedAt, studyOptions, modelLimits, openDeviceNote } = result;
    // Study-level fields belong to every side; the calculation behind the reported side is its own only.
    const shared = Object.fromEntries(Object.entries({ inputFingerprint, calculatedAt, studyOptions, modelLimits, openDeviceNote }).filter(([, value]) => value !== undefined));
    return windings.map((/** @type {any} */ winding) => {
      const base = winding.side === reportedSide ? result : shared;
      return /** @type {[string, any]} */ ([`${id} (${winding.side})`, { ...base, ...winding, windings: undefined, equipmentTag: `${result.equipmentTag || id} (${winding.side})` }]);
    });
  });
}
