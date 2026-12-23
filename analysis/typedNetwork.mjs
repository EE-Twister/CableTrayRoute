// @ts-check
/**
 * A small network typed in rows, as the load flow studies take it: a source and the circuits that leave it, each a cable
 * or a transformer with the load at its far end. It is for a question that isn't worth a drawing.
 *
 * Cables take their ohms from NEC Chapter 9 Table 9 and their rating from NEC Table 310.16 at 75 °C, both of which the
 * app already uses for the Cable Schedule. A transformer's percent impedance is split by its X/R.
 */
import { table9Impedance } from '../src/necTable9.mjs';
import { tableAmpacity } from './autoSize.mjs';

/**
 * @typedef {{
 *   from: string, to: string, kind: 'cable' | 'transformer',
 *   size?: string, material?: string, sets?: any, lengthFt?: any,
 *   kva?: any, impedancePct?: any, xr?: any, secondaryKV?: any,
 *   loadKw?: any, powerFactor?: any
 * }} TypedCircuit
 */
/** @typedef {{ row: number, field: string, text: string }} TypedProblem `row` is -1 for the source */

const M_PER_FT = 0.3048;
const key = value => String(value ?? '').trim().toLowerCase();
const read = value => (String(value ?? '').trim() === '' ? null : Number(value));
const above = (value, least = 0) => { const number = read(value); return number !== null && Number.isFinite(number) && number > least ? number : null; };

/** A plant feeder, a motor control center and two motors, so that a new user sees a whole network. */
export const exampleNetwork = () => ({
  sourceName: 'Utility', sourceKV: '4.16',
  circuits: /** @type {TypedCircuit[]} */ ([
    { from: 'Utility', to: 'SWBD-1', kind: 'transformer', kva: '500', impedancePct: '5', xr: '4', secondaryKV: '0.48', loadKw: '', powerFactor: '0.85' },
    { from: 'SWBD-1', to: 'MCC-1', kind: 'cable', size: '250 kcmil', material: 'Copper', sets: '1', lengthFt: '200', loadKw: '60', powerFactor: '0.85' },
    { from: 'MCC-1', to: 'P-1', kind: 'cable', size: '#4 AWG', material: 'Copper', sets: '1', lengthFt: '150', loadKw: '40', powerFactor: '0.85' },
  ]),
});

/** Percent impedance and X/R of a transformer as ohms on its primary side. @param {number} pct @param {number} xr @param {number} kva @param {number} kv */
export function transformerOhms(pct, xr, kva, kv) {
  const z = (pct / 100) * (kv * kv) / (kva / 1000);
  const r = z / Math.sqrt(1 + xr * xr);
  return { r, x: r * xr };
}

/**
 * @param {{ sourceName?: string, sourceKV?: any, circuits: TypedCircuit[] }} typed
 * @returns {{ model: { buses: any[], branches: any[] } | null, problems: TypedProblem[] }}
 */
export function typedNetworkModel({ sourceName = '', sourceKV, circuits }) {
  /** @type {TypedProblem[]} */
  const problems = [];
  const miss = (row, field, text) => { problems.push({ row, field, text }); };
  const source = String(sourceName).trim() || 'Source';
  const kv = above(sourceKV);
  if (kv === null) miss(-1, 'sourceKV', 'Enter the voltage of the source in kV.');
  /** @type {Map<string, any>} */
  const buses = new Map([[key(source), { id: key(source), label: source, name: source, displayLabel: source, type: 'bus', busType: 'slack', baseKV: kv, load: { kw: 0, kvar: 0 }, connections: [] }]]);
  /** @type {any[]} */
  const branches = [];
  const fed = new Map();
  circuits.forEach((circuit, row) => {
    const [from, to] = [String(circuit.from ?? '').trim(), String(circuit.to ?? '').trim()];
    if (!from) miss(row, 'from', 'Name the bus this circuit starts at.');
    if (!to) miss(row, 'to', 'Name the bus this circuit ends at.');
    if (from && key(from) === key(to)) miss(row, 'to', 'A circuit must end at another bus than it starts at.');
    if (circuit.kind === 'transformer') {
      if (above(circuit.kva) === null) miss(row, 'kva', 'Enter the rating in kVA.');
      if (above(circuit.impedancePct) === null) miss(row, 'impedancePct', 'Enter the impedance in percent.');
      if (above(circuit.xr) === null) miss(row, 'xr', 'Enter the X/R ratio.');
      if (above(circuit.secondaryKV) === null) miss(row, 'secondaryKV', 'Enter the secondary voltage in kV.');
    } else {
      if (above(circuit.lengthFt) === null) miss(row, 'lengthFt', 'Enter a length above 0.');
      const sets = above(circuit.sets);
      if (sets === null || !Number.isInteger(sets)) miss(row, 'sets', 'Enter 1 or more sets.');
      if (!table9Impedance(circuit.size || '', circuit.material || '', '')) miss(row, 'size', 'Choose a size that NEC Table 9 has for this material.');
    }
    const kw = read(circuit.loadKw);
    if (kw !== null && !(kw >= 0)) miss(row, 'loadKw', 'Enter a load of 0 kW or more.');
    const pf = read(circuit.powerFactor);
    if (kw !== null && kw > 0 && !(pf !== null && pf > 0 && pf <= 1)) miss(row, 'powerFactor', 'Enter a power factor above 0 and up to 1.');
  });
  // Base voltages spread from the source, in whatever order the rows were typed.
  let open = circuits.map((circuit, row) => ({ circuit, row })).filter(({ circuit }) => key(circuit.from) && key(circuit.to) && key(circuit.from) !== key(circuit.to));
  for (let found = true; found && open.length;) {
    found = false;
    open = open.filter(entry => {
      const { circuit, row } = entry;
      let [a, b] = [key(circuit.from), key(circuit.to)];
      if (!buses.has(a) && buses.has(b) && circuit.kind !== 'transformer') [a, b] = [b, a];
      const start = buses.get(a);
      if (!start) return true;
      const baseKV = circuit.kind === 'transformer' ? above(circuit.secondaryKV) : start.baseKV;
      const known = buses.get(b);
      if (known && known.baseKV && baseKV && Math.abs(known.baseKV - baseKV) / known.baseKV > 0.001) {
        miss(row, circuit.kind === 'transformer' ? 'secondaryKV' : 'to', `${known.label} already has ${known.baseKV} kV, and this circuit would bring ${baseKV} kV to it.`);
      }
      if (!known) buses.set(b, { id: b, label: String(b === key(circuit.to) ? circuit.to : circuit.from).trim(), type: 'bus', busType: 'PQ', baseKV, load: { kw: 0, kvar: 0 }, connections: [] });
      fed.set(row, true);
      found = true;
      return false;
    });
  }
  open.forEach(({ circuit, row }) => miss(row, 'from', `${String(circuit.from).trim()} isn't connected to ${source}. Add the circuit that feeds it, or correct the name.`));
  if (!circuits.length) miss(-1, 'sourceKV', 'Add a circuit.');
  if (problems.length) return { model: null, problems };
  circuits.forEach((circuit, row) => {
    const [from, to] = [key(circuit.from), key(circuit.to)];
    const start = buses.get(from);
    const end = buses.get(to);
    end.name = end.label;
    end.displayLabel = end.label;
    const kw = above(circuit.loadKw) || 0;
    if (kw) {
      const pf = Number(circuit.powerFactor);
      end.load = { kw: end.load.kw + kw, kvar: end.load.kvar + kw * Math.tan(Math.acos(pf)) };
    }
    const isTransformer = circuit.kind === 'transformer';
    const name = isTransformer ? `Transformer to ${end.label}` : `Cable to ${end.label}`;
    const base = { id: `typed-${row + 1}`, from, to, name, label: name };
    if (isTransformer) {
      branches.push({ ...base, type: 'transformer', impedance: transformerOhms(Number(circuit.impedancePct), Number(circuit.xr), Number(circuit.kva), start.baseKV), ratingKva: Number(circuit.kva) });
      return;
    }
    const perMeter = /** @type {{ R: number, X: number }} */ (table9Impedance(circuit.size || '', circuit.material || '', ''));
    const sets = Number(circuit.sets);
    const metres = Number(circuit.lengthFt) * M_PER_FT;
    const ampacity = tableAmpacity(circuit.size || '', circuit.material, 75);
    branches.push({ ...base, type: 'cable', impedance: { r: (perMeter.R * metres) / sets, x: (perMeter.X * metres) / sets }, ...(ampacity ? { rating: ampacity * sets } : {}) });
  });
  return { model: { buses: [...buses.values()], branches }, problems };
}
