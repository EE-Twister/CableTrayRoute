// @ts-check
/** What makes the power at each bus of a load-flow model, read from the One-Line. The model itself holds only kW and kvar. */
import { flattenOneLineComponents } from './advancedStudyProjectInputs.mjs';
import { isIBRDevice } from './loadFlowModel.js';
import { joinSheetLinks } from './sheetLinkJoin.mjs';
import { isSwitchOpen } from './switchState.mjs';

// The devices the load-flow model takes out when they are open.
const OPENABLE = new Set(['breaker', 'fuse', 'recloser', 'switch', 'contactor', 'disconnect']);
const targetOf = connection => (typeof connection === 'string' ? connection : connection?.target);
const kindOf = component => `${component.type || ''} ${component.subtype || ''}`;

/** The first number above 0 under these names, on the component or in its properties. @param {any} component @param {string[]} keys */
const above0 = (component, ...keys) => keys.flatMap(key => [component, component.parameters, component.props].map(holder => Number(holder?.[key]))).find(value => value > 0) || 0;

const ratedKva = component => above0(component, 'kva', 'rated_kva') || above0(component, 'mva', 'rated_mva') * 1000;

/** A machine with no output in the model turns no rotor there. @param {any} component */
const runs = component => above0(component, 'kw', 'power_kw', 'output_kw', 'pf', 'power_factor', 'powerFactor') > 0
  || [component.generation, component.props?.generation].some(output => Number(output?.kw ?? output?.p ?? output) > 0);

const isInverter = component => isIBRDevice(component) || /\b(ups|bess|bess_inverter)\b/i.test(kindOf(component));

/**
 * The kVA of the generators at each bus. Those on one bus add up, and one without a kVA adds nothing, so the sum can be
 * below the output of the bus. `inverterOnly` has the buses whose power comes from inverters and batteries alone.
 * @param {any} oneLine @param {Array<any>} [buses] the buses of the model
 * @returns {{ kva: Map<string, number>, inverterOnly: Set<string> }} by bus id
 */
export function generatorsByBus(oneLine, buses = []) {
  const components = /** @type {any[]} */ (joinSheetLinks(flattenOneLineComponents(oneLine || {})).components)
    .filter(component => component?.id && !(OPENABLE.has(String(component.type || '').toLowerCase()) && isSwitchOpen(component, 'normal')));
  const busIds = new Set(buses.map(bus => bus.id));
  /** Points the model adds at the terminals of equipment. @type {Map<string, string>} */
  const terminals = new Map(buses.flatMap(bus => (Array.isArray(bus.terminalOf) ? bus.terminalOf : []).map(id => [id, bus.id])));
  /** @type {Map<any, Set<any>>} */
  const wired = new Map(components.map(component => [component.id, new Set()]));
  components.forEach(component => (component.connections || []).map(targetOf).filter(id => wired.has(id)).forEach(id => {
    wired.get(component.id)?.add(id);
    wired.get(id)?.add(component.id);
  }));
  /** @param {string} id @returns {string | null} the nearest bus of the model */
  const busOf = id => {
    const seen = new Set([id]);
    for (const next of seen) {
      const bus = terminals.get(next) || (busIds.has(next) ? next : null);
      if (bus) return bus;
      wired.get(next)?.forEach(other => seen.add(other));
    }
    return null;
  };
  /** @type {Map<string, number>} */
  const kva = new Map();
  /** @type {Set<string>} */
  const inverterOnly = new Set();
  components.forEach(component => {
    const inverter = isInverter(component);
    if (!inverter && !(/generator|genset/i.test(kindOf(component)) && runs(component))) return;
    const bus = busOf(component.id);
    if (!bus) return;
    if (inverter) inverterOnly.add(bus);
    else kva.set(bus, (kva.get(bus) || 0) + ratedKva(component));
  });
  kva.forEach((_, bus) => inverterOnly.delete(bus));
  return { kva, inverterOnly };
}
