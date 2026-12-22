// @ts-check
// Fault duty with a normally-open tie closed. The short-circuit solver studies the diagram
// as drawn, so it never shows what a bus sees when its tie is closed and both sources feed
// a fault. When a bus's result carries its impedance provenance, the two sides are joined as a
// network (analysis/closedTieNetwork.mjs): each bus keeps its own source impedance to ground and
// the tie joins them, so unequal sources, source X/R and the tie impedance are all accounted for.
// Without that data it falls back to adding the two sides' currents (tie impedance neglected,
// which is conservative). Either way the result is compared with the interrupting rating of each
// bus and of the devices connected to it.

import { componentInterruptingRatingKA } from './equipmentRatings.mjs';
import { interruptingDuty, systemXR } from './interruptingDuty.mjs';
import { solveClosedTieNetwork } from './closedTieNetwork.mjs';
import { isMarkedNormallyOpen, isSwitchOpen } from './switchState.mjs';

/**
 * @typedef {{ id: string, type?: string, tag?: string, ref?: string, label?: string, props?: Record<string, any>, connections?: { target: string }[], [key: string]: any }} TieComponent
 * @typedef {{ componentId: string, tag: string, ratingKA: number, closedKA: number, dutyKA: number, xr: number, voltageKV: number | null }} TieOverDuty
 * @typedef {{ busId: string, tag: string, openKA: number, closedKA: number }} TieSide
 * @typedef {{ tieId: string, tieTag: string, method: 'network' | 'sum', sides: TieSide[], closedKA: number, overDuty: TieOverDuty[] }} ClosedTieDuty
 */

const PROTECTIVE = new Set(['breaker', 'fuse', 'recloser', 'switch']);

/** @param {TieComponent} comp */
const tagOf = comp => String(comp.tag || comp.ref || comp.label || comp.id);

/**
 * A tie to study as if closed: marked normally open and open now. A normally-open tie that has been
 * closed is already part of the short-circuit network, so it is not studied again here.
 *
 * @param {TieComponent} comp
 */
export function isNormallyOpenTie(comp) {
  if (!PROTECTIVE.has(String(comp.type || '').toLowerCase())) return false;
  return isMarkedNormallyOpen(comp) && isSwitchOpen(comp);
}

/**
 * The closed-tie current on the X/R a device of this rating is tested at (the rule every duty check uses).
 * @param {TieComponent | undefined} component
 * @param {{ closedKA: number, xr: number, voltageKV: number | null }} tie
 * @param {number | null} ratingKA
 */
export function tieDutyKA(component, { closedKA, xr, voltageKV }, ratingKA) {
  return interruptingDuty({ threePhaseKA: closedKA, asymXR: xr, prefaultKV: voltageKV }, { component, ratingKA })?.dutyKA ?? closedKA;
}

/**
 * @param {readonly TieComponent[]} components
 * @param {Record<string, { threePhaseKA?: unknown, prefaultKV?: unknown, impedanceProvenance?: { totalR?: unknown, totalX?: unknown, faultBusVoltageKV?: unknown } }> | null | undefined} shortCircuit results by component id
 * @returns {ClosedTieDuty[]}
 */
export function buildClosedTieDuty(components, shortCircuit) {
  const byId = new Map(components.map(comp => [comp.id, comp]));
  /** @type {Map<string, Set<string>>} */
  const neighbours = new Map(components.map(comp => [comp.id, new Set()]));
  for (const comp of components) {
    for (const connection of comp.connections || []) {
      if (!byId.has(connection.target)) continue;
      /** @type {Set<string>} */ (neighbours.get(comp.id)).add(connection.target);
      /** @type {Set<string>} */ (neighbours.get(connection.target)).add(comp.id);
    }
  }
  const kA = (/** @type {string} */ id) => Number(shortCircuit?.[id]?.threePhaseKA);
  /** The bus voltage, so a rating fix picks from the series for that voltage class. */
  const busKV = (/** @type {string} */ id) => {
    const value = Number(shortCircuit?.[id]?.prefaultKV) || Number(shortCircuit?.[id]?.impedanceProvenance?.faultBusVoltageKV);
    return value > 0 ? value : null;
  };
  /** @type {ClosedTieDuty[]} */
  const duties = [];
  for (const tie of components.filter(isNormallyOpenTie)) {
    const sides = [...(neighbours.get(tie.id) || [])]
      .map(id => /** @type {TieComponent} */ (byId.get(id)))
      .filter(comp => String(comp.type || '').toLowerCase() === 'bus' && kA(comp.id) > 0);
    if (sides.length < 2) continue;
    const sum = sides.reduce((total, bus) => total + kA(bus.id), 0);
    const nodes = sides.map(bus => {
      const provenance = shortCircuit?.[bus.id]?.impedanceProvenance;
      return { id: bus.id, rOhm: Number(provenance?.totalR), xOhm: Number(provenance?.totalX), voltageKV: Number(provenance?.faultBusVoltageKV), openKA: kA(bus.id) };
    });
    const solvable = nodes.every(node => Number.isFinite(node.rOhm) && Number.isFinite(node.xOhm) && node.voltageKV > 0 && Math.hypot(node.rOhm, node.xOhm) > 0);
    const solved = solvable
      ? solveClosedTieNetwork(nodes, sides.slice(1).map(bus => ({ a: sides[0].id, b: bus.id, rOhm: Number(tie.props?.tie_r_ohm) || 0, xOhm: Number(tie.props?.tie_x_ohm) || 0 })))
      : null;
    /** @type {Map<string, number>} */
    const closedByBus = new Map(sides.map(bus => [bus.id, solved ? /** @type {number} */ (solved.find(item => item.id === bus.id)?.closedKA) : sum]));
    // The highest X/R of the sides stands for the joined network.
    const xr = Math.max(...sides.map(bus => systemXR(shortCircuit?.[bus.id]) ?? 0));
    /** @type {TieOverDuty[]} */
    const overDuty = [];
    for (const bus of sides) {
      const closedKA = /** @type {number} */ (closedByBus.get(bus.id));
      const candidates = [bus, ...[...(neighbours.get(bus.id) || [])].map(id => /** @type {TieComponent} */ (byId.get(id))).filter(comp => comp.id !== tie.id && PROTECTIVE.has(String(comp.type || '').toLowerCase()))];
      for (const comp of candidates) {
        const ratingKA = componentInterruptingRatingKA(comp);
        const dutyKA = tieDutyKA(comp, { closedKA, xr, voltageKV: busKV(bus.id) }, ratingKA);
        if (ratingKA !== null && dutyKA > ratingKA && !overDuty.some(item => item.componentId === comp.id)) {
          overDuty.push({ componentId: comp.id, tag: tagOf(comp), ratingKA, closedKA, dutyKA, xr, voltageKV: busKV(bus.id) });
        }
      }
    }
    duties.push({ tieId: tie.id, tieTag: tagOf(tie), method: solved ? 'network' : 'sum', sides: sides.map(bus => ({ busId: bus.id, tag: tagOf(bus), openKA: kA(bus.id), closedKA: /** @type {number} */ (closedByBus.get(bus.id)) })), closedKA: Math.max(...closedByBus.values()), overDuty });
  }
  return duties;
}
