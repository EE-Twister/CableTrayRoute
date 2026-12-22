// @ts-check
// A load-flow bus row normally carries a solved voltage. A bus the study could not solve carries a
// `status` instead and no `Vm`, `Va` or voltage, so nothing downstream can read it as a live bus:
//   'de-energized'  no closed path reaches it from a source
//   'not-solved'    it is wired to a source, but through devices the study cannot model
// Its load is in `unservedKW` and `unservedKVAR`; `Pd` and `Qd` are what the study served, zero.

/** @type {Readonly<Record<string, string>>} */
const LABELS = Object.freeze({ 'de-energized': 'De-energized', 'not-solved': 'Not solved' });

/**
 * What to show in place of a voltage, or '' for a bus that was solved.
 *
 * @param {{ status?: unknown } | null | undefined} bus
 */
export function busStatusLabel(bus) {
  return LABELS[String(bus?.status ?? '')] || '';
}

/**
 * @param {{ status?: unknown } | null | undefined} bus
 */
export function isUnsolvedBus(bus) {
  return busStatusLabel(bus) !== '';
}

/**
 * The buses a study could not solve, for a message: "MCC-2 (de-energized), PNL-4 (not solved)", or ''.
 *
 * @param {readonly any[] | null | undefined} buses
 */
export function describeUnsolvedBuses(buses) {
  /** @type {Map<string, string>} */
  const named = new Map();
  (Array.isArray(buses) ? buses : []).forEach(bus => {
    const label = busStatusLabel(bus);
    if (label) named.set(String(bus.id), `${bus.displayLabel || bus.label || bus.name || bus.ref || bus.id} (${label.toLowerCase()})`);
  });
  return [...named.values()].join(', ');
}
