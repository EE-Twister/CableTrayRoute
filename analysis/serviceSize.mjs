// @ts-check
/** From the demand of a service to its current and the next standard main. */
import { nextStandardOcpd } from './autoSize.mjs';

/**
 * @param {{ demandKva: number, voltageV: any, phases: any, standard?: string }} service
 * @returns {{ amps: number, voltageV: number, phases: 1 | 3, mainA: number | null, tooLarge: boolean } | null} null without a voltage. The main is a rating of NEC 240.6(A), so it is left out in IEC mode.
 */
export function serviceSize({ demandKva, voltageV, phases, standard = 'nec' }) {
  const volts = Number(voltageV);
  const kva = Number(demandKva);
  if (!(volts > 0) || !(kva > 0)) return null;
  const phaseCount = Number(phases) === 1 ? 1 : 3;
  const amps = Math.round((kva * 1000) / (volts * (phaseCount === 3 ? Math.sqrt(3) : 1)) * 10) / 10;
  const mainA = standard === 'iec' ? null : nextStandardOcpd(amps);
  return { amps, voltageV: volts, phases: phaseCount, mainA, tooLarge: standard !== 'iec' && mainA === null };
}

/** Demand and running load of each category, largest first. @param {any} result from buildDemandSchedule() */
export function loadByCategory(result) {
  /** @type {Map<string, { name: string, connected: number, demand: number }>} */
  const byName = new Map();
  for (const row of result?.rows || []) {
    const name = row.categoryLabel || 'General / Other';
    const entry = byName.get(name) || { name, connected: 0, demand: 0 };
    entry.connected += Number(row.connectedKva) || 0;
    entry.demand += Number(row.demandKva) || 0;
    byName.set(name, entry);
  }
  return [...byName.values()].filter(entry => entry.connected > 0).sort((a, b) => b.connected - a.connected);
}
