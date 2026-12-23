import { loadPower } from "../../analysis/loadPower.mjs";

const number = value => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** A power factor above 1 is a typing error: the load then counts at unity, as the Load List does without one. */
const readable = load => {
  const powerFactor = number(load?.powerFactor ?? load?.power_factor ?? load?.pf);
  return powerFactor !== null && powerFactor > 0 && powerFactor <= 1 ? { ...load, powerFactor } : { ...load, powerFactor: 1 };
};

/**
 * What a load takes from the panel in kVA, connected and on demand. The Load List saves both on a row. A row that has
 * only its kW, as in a sample or an import, is worked out the way the Load List does it: kW ÷ efficiency ÷ power
 * factor, times the load factor, and for the demand times the demand factor.
 * @returns {{ connected: number | null, demand: number | null }}
 */
export function loadKva(load) {
  const connected = number(load?.kva);
  const demand = number(load?.demandKva);
  if (connected !== null && demand !== null) return { connected, demand };
  const power = loadPower({ ...readable(load), hp: "", kva: "" });
  const demandKw = number(load?.demandKw);
  const worked = power.inputKw > 0 ? { connected: power.runningKw / power.usedPowerFactor, demand: power.demandKw / power.usedPowerFactor } : { connected: null, demand: null };
  return {
    connected: connected ?? worked.connected,
    demand: demand ?? connected ?? (demandKw !== null ? demandKw / power.usedPowerFactor : worked.demand)
  };
}
