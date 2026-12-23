// @ts-check
/** The same design with aluminum conductors, one that carries the same current by NEC Table 310.16. */
import { NEC_AMPACITY_TABLE, tableAmpacity } from './autoSize.mjs';
import { standardConductorSize } from './cableScheduleFields.mjs';

/** @param {any} size */
const plain = size => String(size ?? '').replace(/^#/, '').trim();

/**
 * @param {any[]} bom items for embodiedCO2e
 * @returns {{ bom: any[], changed: Array<{ id: string, from: string, to: string }>, kept: string[] }} `kept` names copper cables with no aluminum size that carries as much
 */
export function aluminumDesign(bom) {
  /** @type {Array<{ id: string, from: string, to: string }>} */
  const changed = [];
  /** @type {string[]} */
  const kept = [];
  const next = (bom || []).map(item => {
    if (item.type !== 'cable' || item.material === 'Al') return item;
    const from = standardConductorSize(item.size) || plain(item.size);
    const needed = tableAmpacity(from, 'copper', 75);
    const to = needed ? NEC_AMPACITY_TABLE.find((/** @type {any} */ row) => Number(row.al75) >= needed)?.size : null;
    if (!to) { kept.push(item.id || from || 'a cable'); return item; }
    changed.push({ id: item.id || '', from, to });
    // A factor entered for the copper cable is not one for the aluminum cable.
    const { co2eKgPerUnit, epdSource, ...rest } = item;
    return { ...rest, size: to, material: 'Al' };
  });
  return { bom: next, changed, kept };
}
