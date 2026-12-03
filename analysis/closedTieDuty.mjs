// @ts-check
// Fault duty with a normally-open tie closed. The short-circuit solver studies the diagram
// as drawn, so it never shows what a bus sees when its tie is closed and both sources feed
// a fault. This screening check adds the two sides' contributions (the sources are paralleled
// through a tie of negligible impedance, which is conservative) and compares the total with
// the interrupting rating of each bus and of the devices connected to it.

import { componentInterruptingRatingKA } from '../src/one-line/dataStateOverlayModel.mjs';

/**
 * @typedef {{ id: string, type?: string, tag?: string, ref?: string, label?: string, props?: Record<string, any>, connections?: { target: string }[], [key: string]: any }} TieComponent
 * @typedef {{ componentId: string, tag: string, ratingKA: number, closedKA: number }} TieOverDuty
 * @typedef {{ tieId: string, tieTag: string, sides: { busId: string, tag: string, openKA: number }[], closedKA: number, overDuty: TieOverDuty[] }} ClosedTieDuty
 */

const PROTECTIVE = new Set(['breaker', 'fuse', 'recloser', 'switch']);

/** @param {TieComponent} comp */
const tagOf = comp => String(comp.tag || comp.ref || comp.label || comp.id);

/** @param {TieComponent} comp */
export function isNormallyOpenTie(comp) {
  if (!PROTECTIVE.has(String(comp.type || '').toLowerCase())) return false;
  const state = String(comp.props?.state ?? comp.state ?? '').toLowerCase();
  return comp.props?.normally_open === true || comp.normally_open === true || state === 'open';
}

/**
 * @param {readonly TieComponent[]} components
 * @param {Record<string, { threePhaseKA?: unknown }> | null | undefined} shortCircuit results by component id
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
  /** @type {ClosedTieDuty[]} */
  const duties = [];
  for (const tie of components.filter(isNormallyOpenTie)) {
    const sides = [...(neighbours.get(tie.id) || [])]
      .map(id => /** @type {TieComponent} */ (byId.get(id)))
      .filter(comp => String(comp.type || '').toLowerCase() === 'bus' && kA(comp.id) > 0);
    if (sides.length < 2) continue;
    const closedKA = sides.reduce((sum, bus) => sum + kA(bus.id), 0);
    /** @type {TieOverDuty[]} */
    const overDuty = [];
    for (const bus of sides) {
      const candidates = [bus, ...[...(neighbours.get(bus.id) || [])].map(id => /** @type {TieComponent} */ (byId.get(id))).filter(comp => comp.id !== tie.id && PROTECTIVE.has(String(comp.type || '').toLowerCase()))];
      for (const comp of candidates) {
        const ratingKA = componentInterruptingRatingKA(comp);
        if (ratingKA !== null && closedKA > ratingKA && !overDuty.some(item => item.componentId === comp.id)) {
          overDuty.push({ componentId: comp.id, tag: tagOf(comp), ratingKA, closedKA });
        }
      }
    }
    duties.push({ tieId: tie.id, tieTag: tagOf(tie), sides: sides.map(bus => ({ busId: bus.id, tag: tagOf(bus), openKA: kA(bus.id) })), closedKA, overDuty });
  }
  return duties;
}
