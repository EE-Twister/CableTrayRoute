// One-Line components as the page stores them when they are placed from the palette (addComponent in
// oneline.js): the library props copied to `props` and flattened onto the component, a zero `impedance`,
// and, for a transformer, its %Z written into `impedance` in ohms at the secondary voltage.
import { readFileSync } from 'node:fs';
import { syncTransformerDefaults } from '../../utils/transformerProperties.js';

const parsed = JSON.parse(readFileSync(new URL('../../componentLibrary.json', import.meta.url), 'utf8'));
const library = Array.isArray(parsed) ? parsed : parsed.components;

export function place(subtype, id, props = {}, connections = []) {
  const meta = library.find(item => item.subtype === subtype);
  if (!meta) throw new Error(`No library component ${subtype}`);
  const values = { ...structuredClone(meta.props), ...props };
  const component = {
    id,
    type: meta.type,
    subtype,
    label: id,
    impedance: { r: 0, x: 0 },
    ...structuredClone(values),
    props: values,
    connections: connections.map(connection => (typeof connection === 'string'
      ? { target: connection, sourcePort: 0, targetPort: 0, impedance: { r: 0, x: 0 } }
      : { impedance: { r: 0, x: 0 }, ...connection }))
  };
  if (meta.type === 'transformer') syncTransformerDefaults(component, { forceBase: true });
  return component;
}

const atKV = kv => ({ volts: kv * 1000, baseKV: kv, kV: kv, prefault_voltage: kv });
/** A bus as placed, without the X/R default so the solved X/R is used. */
export const placeBus = (id, kv, connections = [], props = {}) => place('bus', id, { ...atKV(kv), xr_ratio: '', ...props }, connections);
export const placeUtility = (id, kv, mva, connections, props = {}) => place('utility', id, { ...atKV(kv), source_voltage_base: kv, thevenin_mva: mva, ...props }, connections);
/** Primary on port 0, secondary on port 1. */
export const placeTransformer = (id, { kva, z, xr, primaryKV, secondaryKV }, target, props = {}) => place('two_winding', id, {
  kva, percent_z: z, xr_ratio: xr, volts_primary: primaryKV * 1000, volts_secondary: secondaryKV * 1000, ...props
}, target ? [{ target, sourcePort: 1, targetPort: 0 }] : []);

export const close = (actual, expected, tolerance, label) => {
  if (!(Math.abs(actual - expected) <= tolerance)) throw new Error(`${label}: ${actual} vs ${expected}`);
};
