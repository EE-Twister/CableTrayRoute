// @ts-check
// One record of a conductor's physical properties for any size text the app can read.
//
// The ampacity and thermal models used to take a size that was missing from their table as "no resistance"
// or "no insulation", which rated 300 kcmil above 350 kcmil. A size is now either fully described here or
// null, and the callers refuse a null.
import conductorProperties from '../data/conductor_properties.js';
import { parseConductorSize } from '../utils/conductorSize.mjs';
import { R20_AL, R20_CU } from './iec60228.mjs';

/** @typedef {{ area_cm: number, rdc_cu: number, rdc_al: number, insulation_thickness: number }} ConductorRow */

const TABLE = /** @type {Record<string, ConductorRow>} */ (conductorProperties);
const ROWS_BY_AREA = Object.values(TABLE).sort((a, b) => a.area_cm - b.area_cm);

/** Ohms per metre of one circular mil at 20 °C, with the 2% stranding allowance NEC Chapter 9 Table 8 shows. */
const CALCULATED_OHM_CIRCULAR_MIL = Object.freeze({
  cu: 1.02 * 0.017241 / 0.000506707479,
  al: 1.02 * 0.028264 / 0.000506707479,
});

/** Typical insulation thickness (in) at an area between two table rows. @param {number} circularMils */
function insulationAt(circularMils) {
  const upper = ROWS_BY_AREA.findIndex(row => row.area_cm >= circularMils);
  if (upper === 0) return ROWS_BY_AREA[0].insulation_thickness;
  if (upper < 0) return ROWS_BY_AREA[ROWS_BY_AREA.length - 1].insulation_thickness;
  const [a, b] = [ROWS_BY_AREA[upper - 1], ROWS_BY_AREA[upper]];
  const fraction = (circularMils - a.area_cm) / (b.area_cm - a.area_cm);
  return a.insulation_thickness + fraction * (b.insulation_thickness - a.insulation_thickness);
}

/** @type {Map<string, Readonly<ConductorRow & { label: string }> | null>} */
const cache = new Map();

/**
 * Area (circular mils), DC resistance at 20 °C (ohms per metre) and typical insulation (in) of a conductor.
 * Table sizes come from data/conductor_properties.js, other AWG and kcmil sizes from their area, and metric
 * sizes from IEC 60228. A resistance is NaN when no value exists, such as 2.5 mm² aluminum.
 * @param {unknown} size
 * @returns {Readonly<ConductorRow & { label: string }> | null} null when the size can't be read
 */
export function conductorRecord(size) {
  const parsed = parseConductorSize(size);
  if (!parsed.system) return null;
  const known = cache.get(parsed.label);
  if (known !== undefined) return known;
  const row = TABLE[parsed.label];
  /** @type {(ConductorRow & { label: string }) | null} */
  let record;
  if (row) {
    record = { ...row, label: parsed.label };
  } else {
    const metric = parsed.system === 'metric';
    const iec = String(parsed.areaMm2);
    const rdc_cu = metric ? R20_CU[iec] / 1000 : CALCULATED_OHM_CIRCULAR_MIL.cu / parsed.circularMils;
    const rdc_al = metric ? R20_AL[iec] / 1000 : CALCULATED_OHM_CIRCULAR_MIL.al / parsed.circularMils;
    record = Number.isFinite(rdc_cu)
      ? { label: parsed.label, area_cm: parsed.circularMils, rdc_cu, rdc_al, insulation_thickness: insulationAt(parsed.circularMils) }
      : null;
  }
  const result = record && Object.freeze(record);
  cache.set(parsed.label, result);
  return result;
}

/** True for an aluminum material name, code or alloy ('Al', 'Alu', 'AL8000'). @param {unknown} material */
export const isAluminumName = material => /\balu?(?![a-z])|alum/i.test(String(material ?? ''));
