import { loadPower } from "../../analysis/loadPower.mjs";
import { withoutThousandsMarks } from "../../utils/numberText.mjs";

/** A number as the Load List reads it: '1,200' and '1 200' are 1200. */
export const number = value => {
  const parsed = Number.parseFloat(withoutThousandsMarks(value));
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * What a load takes from the panel in kVA, connected and on demand, as the Load List shows it: from the kW or hp,
 * kW ÷ efficiency ÷ power factor (0.90 where none is entered), times the load factor, and for the demand times the
 * demand factor. The kVA saved on such a row can be older than its kW or than that 0.90, so it doesn't count.
 * A row with only a kVA takes the saved one.
 * @returns {{ connected: number | null, demand: number | null, demandKw: number | null }}
 */
export function loadKva(load) {
  const power = loadPower({ ...load, kva: "" });
  if (power.from === "kW" || power.from === "hp") {
    return { connected: power.runningKw / power.usedPowerFactor, demand: power.demandKw / power.usedPowerFactor, demandKw: power.demandKw };
  }
  const connected = number(load?.kva);
  const demandKw = number(load?.demandKw);
  return {
    connected,
    demand: number(load?.demandKva) ?? connected ?? (demandKw !== null ? demandKw / power.usedPowerFactor : null),
    demandKw
  };
}
