/**
 * NEC Chapter 9, Table 9 — Alternating-Current Resistance and Reactance for
 * 600-Volt Cables, 3-Phase, 60 Hz, 75 °C (167 °F), Three Single Conductors in
 * Conduit. Values in ohms to neutral per 1000 ft.
 *
 * The NEC prints resistance for three raceway types — PVC, aluminum and steel
 * conduit — in that order. Reactance has one column shared by PVC and
 * aluminum conduit (nonmagnetic) and one for steel conduit.
 *
 * Columns:
 *   xlNonMag     — effective reactance XL, PVC and aluminum conduit
 *   xlSteel      — effective reactance XL, steel conduit
 *   rCu          — AC resistance, uncoated copper, PVC conduit
 *   rCuAlConduit — AC resistance, uncoated copper, aluminum conduit
 *   rCuSteel     — AC resistance, uncoated copper, steel conduit
 *   rAl          — AC resistance, aluminum conductor, PVC conduit
 *   rAlAlConduit — AC resistance, aluminum conductor, aluminum conduit
 *   rAlSteel     — AC resistance, aluminum conductor, steel conduit
 *
 * Reactance does not vary with conductor material. For the larger sizes the
 * aluminum-conduit resistance is the highest of the three columns, because
 * eddy currents in the aluminum raceway add loss; steel sits between PVC and
 * aluminum.
 *
 * Rows 14 AWG–1000 kcmil are the NEC (2017 and later) values. Rows 700, 800,
 * 900 and 1250–2000 kcmil are not in NEC Table 9; they are kept from an
 * earlier extrapolation, have no aluminum-conduit column, and fall back to the
 * PVC column for aluminum conduit.
 */

import { conductorMaterialOf, conductorSizeKey, isMetricSize } from '../utils/conductorSize.mjs';

// Keyed by canonical size token (AWG number, "n/0", or kcmil number).
const TABLE_9 = {
  '14':   { xlNonMag: 0.058, xlSteel: 0.073, rCu: 3.1,   rCuAlConduit: 3.1,   rCuSteel: 3.1,   rAl: null,  rAlAlConduit: null,  rAlSteel: null },
  '12':   { xlNonMag: 0.054, xlSteel: 0.068, rCu: 2.0,   rCuAlConduit: 2.0,   rCuSteel: 2.0,   rAl: 3.2,   rAlAlConduit: 3.2,   rAlSteel: 3.2 },
  '10':   { xlNonMag: 0.050, xlSteel: 0.063, rCu: 1.2,   rCuAlConduit: 1.2,   rCuSteel: 1.2,   rAl: 2.0,   rAlAlConduit: 2.0,   rAlSteel: 2.0 },
  '8':    { xlNonMag: 0.052, xlSteel: 0.065, rCu: 0.78,  rCuAlConduit: 0.78,  rCuSteel: 0.78,  rAl: 1.3,   rAlAlConduit: 1.3,   rAlSteel: 1.3 },
  '6':    { xlNonMag: 0.051, xlSteel: 0.064, rCu: 0.49,  rCuAlConduit: 0.49,  rCuSteel: 0.49,  rAl: 0.81,  rAlAlConduit: 0.81,  rAlSteel: 0.81 },
  '4':    { xlNonMag: 0.048, xlSteel: 0.060, rCu: 0.31,  rCuAlConduit: 0.31,  rCuSteel: 0.31,  rAl: 0.51,  rAlAlConduit: 0.51,  rAlSteel: 0.51 },
  '3':    { xlNonMag: 0.047, xlSteel: 0.059, rCu: 0.25,  rCuAlConduit: 0.25,  rCuSteel: 0.25,  rAl: 0.40,  rAlAlConduit: 0.41,  rAlSteel: 0.40 },
  '2':    { xlNonMag: 0.045, xlSteel: 0.057, rCu: 0.19,  rCuAlConduit: 0.20,  rCuSteel: 0.20,  rAl: 0.32,  rAlAlConduit: 0.32,  rAlSteel: 0.32 },
  '1':    { xlNonMag: 0.046, xlSteel: 0.057, rCu: 0.15,  rCuAlConduit: 0.16,  rCuSteel: 0.16,  rAl: 0.25,  rAlAlConduit: 0.26,  rAlSteel: 0.25 },
  '1/0':  { xlNonMag: 0.044, xlSteel: 0.055, rCu: 0.12,  rCuAlConduit: 0.13,  rCuSteel: 0.12,  rAl: 0.20,  rAlAlConduit: 0.21,  rAlSteel: 0.20 },
  '2/0':  { xlNonMag: 0.043, xlSteel: 0.054, rCu: 0.10,  rCuAlConduit: 0.10,  rCuSteel: 0.10,  rAl: 0.16,  rAlAlConduit: 0.16,  rAlSteel: 0.16 },
  '3/0':  { xlNonMag: 0.042, xlSteel: 0.052, rCu: 0.077, rCuAlConduit: 0.082, rCuSteel: 0.079, rAl: 0.13,  rAlAlConduit: 0.13,  rAlSteel: 0.13 },
  '4/0':  { xlNonMag: 0.041, xlSteel: 0.051, rCu: 0.062, rCuAlConduit: 0.067, rCuSteel: 0.063, rAl: 0.10,  rAlAlConduit: 0.11,  rAlSteel: 0.10 },
  '250':  { xlNonMag: 0.041, xlSteel: 0.052, rCu: 0.052, rCuAlConduit: 0.057, rCuSteel: 0.054, rAl: 0.085, rAlAlConduit: 0.090, rAlSteel: 0.086 },
  '300':  { xlNonMag: 0.041, xlSteel: 0.051, rCu: 0.044, rCuAlConduit: 0.049, rCuSteel: 0.045, rAl: 0.071, rAlAlConduit: 0.076, rAlSteel: 0.072 },
  '350':  { xlNonMag: 0.040, xlSteel: 0.050, rCu: 0.038, rCuAlConduit: 0.043, rCuSteel: 0.039, rAl: 0.061, rAlAlConduit: 0.066, rAlSteel: 0.063 },
  '400':  { xlNonMag: 0.040, xlSteel: 0.049, rCu: 0.033, rCuAlConduit: 0.038, rCuSteel: 0.035, rAl: 0.054, rAlAlConduit: 0.059, rAlSteel: 0.055 },
  '500':  { xlNonMag: 0.039, xlSteel: 0.048, rCu: 0.027, rCuAlConduit: 0.032, rCuSteel: 0.029, rAl: 0.043, rAlAlConduit: 0.048, rAlSteel: 0.045 },
  '600':  { xlNonMag: 0.039, xlSteel: 0.048, rCu: 0.023, rCuAlConduit: 0.028, rCuSteel: 0.025, rAl: 0.036, rAlAlConduit: 0.041, rAlSteel: 0.038 },
  '750':  { xlNonMag: 0.038, xlSteel: 0.048, rCu: 0.019, rCuAlConduit: 0.024, rCuSteel: 0.021, rAl: 0.029, rAlAlConduit: 0.034, rAlSteel: 0.031 },
  '1000': { xlNonMag: 0.037, xlSteel: 0.046, rCu: 0.015, rCuAlConduit: 0.019, rCuSteel: 0.018, rAl: 0.023, rAlAlConduit: 0.027, rAlSteel: 0.025 },
  // Not in NEC Table 9 (extrapolated; unverified). No aluminum-conduit column.
  '700':  { xlNonMag: 0.0385, xlSteel: 0.0475, rCu: 0.021, rCuAlConduit: null, rCuSteel: 0.024, rAl: 0.031, rAlAlConduit: null, rAlSteel: 0.034 },
  '800':  { xlNonMag: 0.038, xlSteel: 0.046, rCu: 0.018,  rCuAlConduit: null, rCuSteel: 0.022, rAl: 0.028, rAlAlConduit: null, rAlSteel: 0.030 },
  '900':  { xlNonMag: 0.037, xlSteel: 0.046, rCu: 0.016,  rCuAlConduit: null, rCuSteel: 0.021, rAl: 0.025, rAlAlConduit: null, rAlSteel: 0.027 },
  '1250': { xlNonMag: 0.036, xlSteel: 0.045, rCu: 0.013,  rCuAlConduit: null, rCuSteel: 0.017, rAl: 0.019, rAlAlConduit: null, rAlSteel: 0.022 },
  '1500': { xlNonMag: 0.035, xlSteel: 0.043, rCu: 0.011,  rCuAlConduit: null, rCuSteel: 0.015, rAl: 0.016, rAlAlConduit: null, rAlSteel: 0.019 },
  '1750': { xlNonMag: 0.034, xlSteel: 0.043, rCu: 0.0098, rCuAlConduit: null, rCuSteel: 0.014, rAl: 0.014, rAlAlConduit: null, rAlSteel: 0.017 },
  '2000': { xlNonMag: 0.034, xlSteel: 0.042, rCu: 0.0090, rCuAlConduit: null, rCuSteel: 0.013, rAl: 0.013, rAlAlConduit: null, rAlSteel: 0.016 },
};

const OHMS_PER_1000FT_TO_PER_M = 1 / 304.8; // 1000 ft = 304.8 m

/**
 * The Table 9 key of a size ("#4/0 AWG", "250 kcmil", "3-#1/0 CU"), '' for a metric or unreadable size.
 * Table 9 lists AWG and kcmil sizes only, so "10 mm2" never becomes the unrelated AWG 10 row.
 */
export const normalizeSizeToken = conductorSizeKey;

/** Return true when a conductor description uses a metric cross-sectional area. */
export const isMetricConductorSize = isMetricSize;

function isAluminum(material) {
  return /al/i.test(material || '');
}

/**
 * Classify a conduit description into the Table 9 raceway column.
 * Steel and iron conduit are magnetic ('steel'): RMC (also sold as RGS and GRC, galvanized rigid), IMC, EMT and,
 * where nothing says aluminum, flexible metal conduit (FMC, LFMC). Aluminum conduit has its own resistance
 * column ('aluminum'). PVC, ENT, LFNC, fiberglass and other nonmetallic conduit use the PVC column ('pvc'),
 * also when they are called rigid. A PVC coating doesn't change the steel under it.
 *
 * @param {string} conduit
 * @param {string} [unrecognised] what to answer for a blank or unknown description
 * @returns {any} 'pvc', 'aluminum' or 'steel', or `unrecognised`
 */
export function table9ConduitType(conduit, unrecognised = 'pvc') {
  const text = String(conduit || '');
  if (/alumin(?:um|ium)|\bal(?:um)?\b/i.test(text)) return 'aluminum';
  if (/non[- ]?magnetic/i.test(text)) return 'pvc';
  if (/pvc|non[- ]?metallic|fib(?:er|re)[- ]?glass|\b(?:ent|lfnc|rtrc|hdpe|frp)\b/i.test(text) && !/coated/i.test(text)) return 'pvc';
  if (/steel|iron|galvani[sz]ed|rigid|rmc|rgs|grc|grs|imc|emt|\bl?fmc\b|metal|magnetic/i.test(text)) return 'steel';
  return unrecognised;
}

/**
 * NEC Table 9 AC resistance and reactance for a conductor, in ohms PER METER.
 *
 * @param {string} size      Conductor size (AWG / kcmil)
 * @param {string} material  'CU'/'copper' or 'AL'/'aluminum'; blank takes the material named in the size
 * @param {string} conduit   Conduit/raceway material (steel ⇒ magnetic)
 * @returns {{ R:number, X:number }|null} ohms per meter, or null if size unknown
 */
export function table9Impedance(size, material, conduit) {
  const row = TABLE_9[normalizeSizeToken(size)];
  if (!row) return null;
  const conduitType = table9ConduitType(conduit);
  const X1000 = conduitType === 'steel' ? row.xlSteel : row.xlNonMag;
  const aluminum = isAluminum(conductorMaterialOf(material, size));
  let R1000;
  if (conduitType === 'steel') {
    R1000 = aluminum ? row.rAlSteel : row.rCuSteel;
  } else if (conduitType === 'aluminum') {
    // Rows outside NEC Table 9 carry no aluminum-conduit value; use PVC.
    R1000 = (aluminum ? row.rAlAlConduit : row.rCuAlConduit) ?? (aluminum ? row.rAl : row.rCu);
  } else {
    R1000 = aluminum ? row.rAl : row.rCu;
  }
  if (R1000 == null) return null; // e.g. aluminum not listed for 14 AWG
  return { R: R1000 * OHMS_PER_1000FT_TO_PER_M, X: X1000 * OHMS_PER_1000FT_TO_PER_M };
}

export default { table9Impedance, table9ConduitType, normalizeSizeToken, isMetricConductorSize };
