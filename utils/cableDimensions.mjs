// @ts-check
/**
 * The outside diameter and weight that a cable keeps under names the Cable Schedule does not show.
 *
 * Samples and imported files store `diameter` and `weight`, which conduit fill, tray fill and pull cards read
 * when the schedule's own `cable_od` is blank. When the conductor size is changed they still describe the old
 * cable: a #4 cable changed to 1/0 was still 0.750 in to every fill check. So they go with the old cable, and
 * those checks ask for the diameter.
 */
const DIAMETERS = ['cableOD', 'outside_diameter', 'outsideDiameter', 'outerDiameterIn', 'diameter', 'od', 'OD'];
const AREAS = ['cable_area', 'cableArea', 'area', 'area_in2', 'areaIn2', 'conduit_area', 'conduitArea'];
const WEIGHTS = ['weight_lb_ft', 'weight', 'weight_lbs_ft', 'weightLbsPerFt', 'cable_weight_lb_ft'];
const TENSIONS = ['max_tension', 'maxTension', 'allowableTension', 'allowable_tension_lbf', 'pulling_tension_limit_lbf'];
/** The fields that make it another cable. */
const CONSTRUCTION = ['conductor_size', 'conductors', 'insulation_type', 'insulation_thickness', 'cable_type', 'cable_rating', 'shielding_jacket', 'ground_size'];

/** @param {any} value */
const text = value => String(value ?? '').trim().toLowerCase();
/** @param {any} value */
const isNumber = value => Number.parseFloat(String(value ?? '')) > 0;

/**
 * Whether the cable was changed into another one. Filling in a field that was blank describes the same cable.
 * @param {any} before @param {any} after
 */
export function isOtherCable(before, after) {
  return CONSTRUCTION.some(field => text(before?.[field]) !== '' && text(before?.[field]) !== text(after?.[field]));
}

/**
 * The record after an edit, without the diameter, area, weight and pulling tension of the cable it replaced.
 * A value that the same edit entered stays, and so does the visible `cable_od`. When `cable_od` itself is
 * entered or cleared, the other diameters and areas go, because some pages read them first.
 * @template {Record<string, any>} T
 * @param {any} before the stored record
 * @param {T} after
 * @returns {T} `after` itself when nothing has to go
 */
export function withoutReplacedDimensions(before, after) {
  if (!before || !after) return after;
  const other = isOtherCable(before, after);
  const newDiameter = text(before.cable_od) !== text(after.cable_od);
  const stale = [...(other || newDiameter ? [...DIAMETERS, ...AREAS] : []), ...(other ? [...WEIGHTS, ...TENSIONS] : [])]
    .filter(field => isNumber(after[field]) && text(after[field]) === text(before[field]));
  if (!stale.length) return after;
  const next = { ...after };
  stale.forEach(field => { delete next[field]; });
  return next;
}

/**
 * What to tell the user after cables were changed into other ones, one line per cable.
 * @param {any[]} beforeRows @param {any[]} afterRows
 * @returns {string[]}
 */
export function replacedDimensionNotes(beforeRows, afterRows) {
  const byId = new Map((beforeRows || []).map(row => [row.id, row]));
  return (afterRows || []).flatMap(after => {
    const before = byId.get(after.id);
    if (!before || !isOtherCable(before, after)) return [];
    const name = String(after.tag || after.id);
    if (isNumber(after.cable_od)) {
      return text(after.cable_od) === text(before.cable_od)
        ? [`${name}: the Cable O.D. of ${after.cable_od} in was entered before this change. Check that it fits the new cable.`] : [];
    }
    const gone = DIAMETERS.map(field => (after[field] === undefined ? before[field] : null)).find(isNumber);
    return gone ? [`${name}: the outside diameter of ${gone} in belonged to the earlier cable and was removed. Enter the Cable O.D. so that fill can be checked.`] : [];
  });
}
