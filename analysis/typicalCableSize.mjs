// @ts-check
/**
 * A diameter and a weight for a cable known only by its conductors, to start from until the data sheet is at hand. A cable in the app's
 * list has the listed values; any other has its diameter worked out from the bare conductors, a usual insulation and jacket.
 */
import { conductorRecord } from './conductorData.mjs';
import { cableUnitWeight } from './supportSpan.mjs';
import { estimateCableOd } from '../src/routing/cableOdEstimate.mjs';
import cableSizes from '../data/cableSizes.json' with { type: 'json' };

/** @param {unknown} size */
const labelOf = size => conductorRecord(size)?.label || '';
const LISTED = new Map(cableSizes.map(entry => [`${entry.conductors}|${labelOf(entry.size)}`, entry]));

/**
 * @param {unknown} conductors @param {unknown} size
 * @returns {{ odIn: number, weightLbPerFt: number | null, listed: string, detail: string } | null} null when the size can't be read.
 *   `listed` is the name in the app's list, or '' for an estimate
 */
export function typicalCable(conductors, size) {
  const count = Math.trunc(Number(conductors));
  const record = conductorRecord(size);
  if (!(count >= 1) || !record) return null;
  const listed = LISTED.get(`${count}|${record.label}`);
  if (listed) return { odIn: listed.OD, weightLbPerFt: listed.weight, listed: listed.label, detail: `Typical ${count}-conductor power cable from the app's list. Use the diameter on the data sheet of your cable.` };
  // The table holds the area in circular mils: its square root is the diameter in thousandths of an inch.
  const bare = Math.sqrt(record.area_cm) / 1000;
  const od = estimateCableOd({ coreDiameter: bare + 2 * record.insulation_thickness, conductors: count });
  const weight = count > 1 ? cableUnitWeight({ conductors: count, conductor_size: record.label }).weightLbFt : null;
  return {
    odIn: Number(od.toFixed(2)), weightLbPerFt: weight === null ? null : Number(weight.toFixed(2)), listed: '',
    detail: `Estimated from ${count} conductor${count === 1 ? '' : 's'} of ${record.label} with a usual insulation${count === 1 ? '' : ' and jacket'}. Use the diameter on the data sheet of your cable.`,
  };
}
