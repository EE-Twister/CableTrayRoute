// @ts-check
/**
 * The current of each cable of a ductbank. A cable with none of its own in the Cable Schedule takes the full-load
 * current of what it feeds in the Load List, as the Cable Schedule and Voltage Drop show it. Where nothing is known the
 * load stays blank, and the cable is not checked: a blank is not 0 A.
 */
import { resolveCableStudyInputs } from '../../analysis/voltageDropStudy.mjs';

/** The currents this page filled in from the Load List, by cable tag. @type {Map<string, number>} */
const filled = new Map();

/** @param {any[]} cables rows of the Cable Schedule @param {any[]} loads rows of the Load List @returns {any[]} the rows, with the currents known */
export function withKnownLoads(cables, loads) {
  const rows = Array.isArray(cables) ? cables : [];
  const entered = (/** @type {any} */ cable) => [cable?.est_load, cable?.load_current, cable?.current, cable?.amps].some(value => Number.parseFloat(value) > 0);
  if (rows.every(entered)) return rows;
  const resolved = resolveCableStudyInputs(rows, loads);
  return rows.map((cable, index) => {
    const amps = Math.round(Number(resolved[index]?.est_load) * 10) / 10;
    if (entered(cable) || !(amps > 0)) return cable;
    filled.set(String(cable.tag || cable.name || cable.id), amps);
    return { ...cable, est_load: amps };
  });
}

/** Rows handed over by another page, with the currents of the schedule where they have none. @param {any} route @param {any[]} known from withKnownLoads() */
export function fillRouteLoads(route, known) {
  if (!Array.isArray(route?.cables)) return route;
  const byTag = new Map(known.map(cable => [String(cable.tag || cable.name || cable.id), cable.est_load]));
  return { ...route, cables: route.cables.map((/** @type {any} */ cable) => (Number.parseFloat(cable?.est_load) > 0 ? cable : { ...cable, est_load: byTag.get(String(cable?.tag)) ?? null })) };
}

/** Which of these loads come from the Load List, in a sentence. @param {{ tag: string, load: any }[]} cables */
export function loadSourceNote(cables) {
  const tags = cables.filter(cable => filled.has(cable.tag) && filled.get(cable.tag) === Number(cable.load)).map(cable => cable.tag);
  if (!tags.length) return '';
  const names = `${tags.slice(0, 3).join(', ')}${tags.length > 3 ? ` and ${tags.length - 3} more` : ''}`;
  return `${names} ${tags.length === 1 ? 'has no load of its' : 'have no load of their'} own in the Cable Schedule, so the full-load current of what ${tags.length === 1 ? 'it feeds' : 'they feed'} in the Load List was taken.`;
}
