// @ts-check
/** The capacitor banks on the One-Line, as the harmonic studies need them: size at the voltage of the bus, and reactor. */
import { isSwitchOpen } from './switchState.mjs';

const SWITCHES = new Set(['breaker', 'fuse', 'recloser', 'switch', 'contactor', 'disconnect']);
/** Outside this range a rated voltage doesn't fit its bus. IEEE 18 lets a capacitor run at up to 110% of its rated voltage. */
const FITTING_VOLTAGE = { least: 0.5, most: 1.1 };

/** @param {any} component */
const kindOf = component => `${component?.type || ''} ${component?.subtype || ''}`.toLowerCase();
/** @param {any} component */
export const isCapacitorBank = component => kindOf(component).includes('capacitor');

/** The first field that holds a number above 0, in the properties first. @param {any} component @param {string[]} names @returns {number | null} */
function positive(component, names) {
  for (const holder of [component?.props, component?.parameters, component]) {
    for (const name of names) {
      const number = Number(holder?.[name]);
      if (Number.isFinite(number) && number > 0) return number;
    }
  }
  return null;
}

/**
 * A capacitor gives less than its rated kvar below its rated voltage: kvar = rated kvar x (V / rated V)^2.
 * 100 kvar rated 600 V gives 64 kvar on 480 V.
 *   EC&M, https://www.ecmweb.com/archive/power-factor-correction-and-harmonic-resonance-volatile-mix
 *   Electrotek PQS0502, https://powerquality.blog/2022/10/28/harmonic-evaluation-at-an-industrial-facility/
 * @param {number} ratedKvar @param {number | null} ratedKv blank counts as rated for the bus @param {number} busKv
 * @returns {{ kvar: number, fits: boolean }} `fits` is false when the two voltages can't belong together; the kvar is then the rated one
 */
export function kvarAtBus(ratedKvar, ratedKv, busKv) {
  if (!ratedKv || !(busKv > 0)) return { kvar: ratedKvar, fits: true };
  const ratio = busKv / ratedKv;
  if (ratio < FITTING_VOLTAGE.least || ratio > FITTING_VOLTAGE.most) return { kvar: ratedKvar, fits: false };
  return { kvar: ratedKvar * ratio * ratio, fits: true };
}

/**
 * One drawn bank at the voltage of its bus, with all its steps on.
 * @param {any} component @param {{ busKv: number, frequencyHz: number }} at
 * @returns {{ id: string, label: string, kvar: number | null, reactorPct: number | null, detuned: boolean, problem: string }}
 *   `problem` says, as the end of a sentence that starts with the label, why the bank can't be modeled
 */
export function readCapacitorBank(component, { busKv, frequencyHz }) {
  const props = { ...component, ...(component.parameters || {}), ...(component.props || {}) };
  const label = String(props.tag || props.ref || props.name || props.label || component.id);
  const ratedKvar = positive(component, ['rated_kvar', 'kvar', 'kVAr', 'reactive_power_kvar']);
  const ratedKv = positive(component, ['rated_kv', 'rated_voltage_kv']);
  // The box for the reactor decides. Its percent stays in the fields when the box is cleared.
  const tuningHz = positive(component, ['tuning_hz', 'detuned_hz']);
  const reactorPct = props.detuned === false ? null
    : positive(component, ['reactor_pct', 'reactor_percent', 'detuning_percent']) ?? (tuningHz ? 100 * (frequencyHz / tuningHz) ** 2 : null);
  const detuned = props.detuned === true || reactorPct !== null;
  const { kvar, fits } = ratedKvar ? kvarAtBus(ratedKvar, ratedKv, busKv) : { kvar: null, fits: true };
  const problem = kvar === null ? 'has no rated kvar'
    : !fits ? `is rated ${ratedKv} kV, which doesn’t fit its ${busKv} kV bus`
      : detuned && !(reactorPct !== null && reactorPct < 100) ? 'has a detuned reactor without a percent or a tuning frequency' : '';
  return { id: component.id, label, kvar, reactorPct, detuned, problem };
}

/** The banks that are switched on. @param {any[]} components */
export const banksInService = components => components.filter(component => isCapacitorBank(component) && !isSwitchOpen(component));

/** The drawing without its open switches, so that nothing is reached through one. @param {any[]} components */
export const withoutOpenSwitches = components => components.filter(component => !(SWITCHES.has(String(component?.type || '').toLowerCase()) && isSwitchOpen(component)));

/** @param {any[]} components @returns {Map<string, Set<string>>} each component with the ones it is wired to */
function wiresOf(components) {
  const known = new Set(components.map(component => component.id));
  /** @type {Map<string, Set<string>>} */
  const wires = new Map();
  /** @param {string} from @param {string} to */
  const join = (from, to) => { if (!wires.has(from)) wires.set(from, new Set()); wires.get(from)?.add(to); };
  components.forEach(component => (component.connections || []).forEach((/** @type {any} */ connection) => {
    const target = typeof connection === 'string' ? connection : connection?.target;
    if (!component.id || !known.has(target)) return;
    join(component.id, target);
    join(target, component.id);
  }));
  return wires;
}

/** The nearest of the given nodes for every component that is wired to one. @param {any[]} components @param {Iterable<string>} ids @param {Map<string, Set<string>>} [wires] */
export function nearestNodes(components, ids, wires = wiresOf(components)) {
  const nearest = new Map([...ids].map(id => [id, id]));
  for (const [id, node] of nearest) (wires.get(id) || []).forEach(next => { if (!nearest.has(next)) nearest.set(next, node); });
  return nearest;
}

/**
 * The banks on the same voltage level as each load: wired to it without a transformer or an open switch between.
 * @param {any[]} components
 * @returns {(id: string) => any[]}
 */
export function banksBeside(components) {
  if (!banksInService(components).length) return () => [];
  const level = withoutOpenSwitches(components).filter(component => !kindOf(component).includes('transformer'));
  const wires = wiresOf(level);
  const reached = banksInService(level).map(bank => ({ bank, ids: nearestNodes(level, [bank.id], wires) }));
  return id => reached.filter(({ ids }) => ids.has(id)).map(({ bank }) => bank);
}
