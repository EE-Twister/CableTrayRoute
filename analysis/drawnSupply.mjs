// @ts-check
/**
 * The fault level typed at a utility source on the One-Line, for a bus the source feeds directly. A cable or a transformer
 * between them would lower it, so then there is no answer here and Short Circuit has to work it out.
 */

const read = (/** @type {any} */ comp, /** @type {string[]} */ names) => names.map(name => comp?.[name] ?? comp?.props?.[name]).find(value => Number(value) > 0);
const isUtility = (/** @type {any} */ comp) => /utility|^source$/.test(`${comp?.subtype || comp?.type || ''}`.toLowerCase()) && !/generator/.test(`${comp?.type || ''}`.toLowerCase());
/** Devices without an impedance of their own in these studies. */
const PASSES = /fuse|breaker|switch|disconnect|relay|meter|link|ct\b|recloser|contactor/;
const volts = (/** @type {any} */ comp) => Number(read(comp, ['voltage', 'volts'])) || Number(read(comp, ['baseKV', 'kV', 'kv'])) * 1000 || 0;

/**
 * @param {any[]} components of all sheets @param {string} busId
 * @returns {{ mva: number, xrRatio: number | null, name: string } | null} null where the source isn't at this bus or more than one feeds it
 */
export function drawnSupplyAt(components, busId) {
  const byId = new Map(components.filter(comp => comp?.id).map(comp => [comp.id, comp]));
  const bus = byId.get(busId);
  if (!bus) return null;
  /** @type {Map<string, Set<string>>} */
  const neighbors = new Map();
  const join = (/** @type {string} */ from, /** @type {string} */ to) => neighbors.set(from, (neighbors.get(from) || new Set()).add(to));
  let blocked = false;
  components.forEach(comp => (comp.connections || []).forEach((/** @type {any} */ connection) => {
    const target = typeof connection === 'string' ? connection : connection?.target;
    if (!byId.has(target)) return;
    // A cable on the line itself.
    const cable = typeof connection === 'object' && (connection.cable || connection.cableTag || connection.cable_tag);
    if (cable && (isUtility(comp) || isUtility(byId.get(target)))) blocked = true;
    if (cable) return;
    join(comp.id, target); join(target, comp.id);
  }));
  const reached = new Set([busId]);
  /** @type {any[]} */
  const supplies = [];
  for (const id of reached) for (const next of neighbors.get(id) || []) {
    const comp = byId.get(next);
    if (reached.has(next)) continue;
    if (isUtility(comp)) { reached.add(next); supplies.push(comp); } else if (PASSES.test(`${comp.type} ${comp.subtype}`.toLowerCase())) reached.add(next);
  }
  const [source] = supplies;
  const mva = Number(read(source, ['thevenin_mva', 'short_circuit_mva', 'scMVA']));
  if (blocked || supplies.length !== 1 || !(mva > 0)) return null;
  if (volts(source) && volts(bus) && Math.abs(volts(source) - volts(bus)) > 0.01 * volts(bus)) return null;
  const ratio = Number(read(source, ['xr_ratio', 'xrRatio', 'x_r_ratio']));
  return { mva, xrRatio: ratio > 0 ? ratio : null, name: source.label || source.tag || source.id };
}
