import { loadPower } from "../../analysis/loadPower.mjs";

const number = value => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * What a load takes from the panel in kVA, connected and on demand. The Load List saves both on a row. A row that has
 * only its kW, as in a sample or an import, is worked out the way the Load List does it: kW ÷ efficiency ÷ power
 * factor (0.90 where none is entered), times the load factor, and for the demand times the demand factor.
 * `demandKw` belongs to that demand: the saved kW, or the demand kVA times the power factor of the load.
 * @returns {{ connected: number | null, demand: number | null, demandKw: number | null }}
 */
export function loadKva(load) {
  const connected = number(load?.kva);
  const demand = number(load?.demandKva);
  const demandKw = number(load?.demandKw);
  const power = loadPower({ ...load, kva: "" });
  const worked = power.inputKw > 0 ? { connected: power.runningKw / power.usedPowerFactor, demand: power.demandKw / power.usedPowerFactor } : { connected: null, demand: null };
  const drawn = demand ?? connected ?? (demandKw !== null ? demandKw / power.usedPowerFactor : worked.demand);
  // Without a power factor on the row, the saved kVA and kW give it.
  const factor = power.powerFactor === null && connected > 0 && power.runningKw > 0 ? Math.min(1, power.runningKw / connected) : power.usedPowerFactor;
  return { connected: connected ?? worked.connected, demand: drawn, demandKw: demandKw ?? (drawn !== null && power.from !== "" ? drawn * factor : null) };
}
