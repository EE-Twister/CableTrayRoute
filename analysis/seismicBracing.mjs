/**
 * Cable Tray Seismic Bracing Calculator
 * Nonstructural component seismic force — ASCE 7 Chapter 13 and IBC §1613.
 *
 * Edition: the caller chooses ASCE 7-16 (the default, and what every result saved without an edition was made with) or
 * ASCE 7-22, which replaced ap and Rp with Hf, Rμ, CAR and Rpo.
 *
 * ASCE 7-22 §13.3.1:
 *     Fp = 0.4 × SDS × Ip × Wp × (Hf / Rμ) × (CAR / Rpo), with the same minimum and maximum as below
 *     Hf = 1 + 2.5 z/h where the period of the building is not known. The formula with the period never gives more.
 *     Rμ = 1.3 above grade where the structural system is not known, its smallest value. At grade Hf and Rμ are 1.0.
 *   Equation, limits, Hf and Rμ: UFC 3-301-01 guide, steps 4 to 4e,
 *     https://stg.wbdg.org/FFC/DOD/UFC/UFC_3-301-01_NONSTRUCTURAL_COMPONENT_DESIGN_RC_I_TO_IV.pdf
 *   CAR 1.0 and Rpo 1.5 for supports of distribution systems with braces (tension-only, cable, cold-formed or hot-rolled
 *   steel). Without braces, on rods in bending or on cantilever posts, CAR is 1.8 at grade and 2.2 above it:
 *     https://hcai.ca.gov/document/scu-webinar-handout-cbc-2025-changes-to-the-hcai-preapprovals
 *   The table's own row for the tray, apart from its supports, was not found in an open source.
 *
 * ASCE 7-16 method:
 *   The design seismic force for a nonstructural component (ASCE 7-16 §13.3.1):
 *
 *     Fp = (0.4 × ap × SDS × Wp) / (Rp / Ip) × (1 + 2z/h)
 *
 *   Subject to the limits:
 *     Fp_min = 0.3 × SDS × Ip × Wp
 *     Fp_max = 1.6 × SDS × Ip × Wp
 *
 *   For cable trays (ASCE 7-16 Table 13.6-1, row "electrical conduit and cable trays"):
 *     ap = 2.5  (component amplification factor)
 *     Rp = 6    (component response modification factor)
 *   Quoted for conduit and cable tray from that table in Eaton's bracing guideline approved by the State of
 *   California (OPM-0052, page MRH 1-18): https://hcai.ca.gov/document/OPM-0052
 *
 *   Brace forces:
 *     Lateral (transverse):    Fp_lateral    = Fp × Wp
 *     Longitudinal:            Fp_long       = Fp × Wp         (ASCE 7 §13.3.1: Fp acts
 *                                                               independently in each
 *                                                               horizontal direction)
 *     Vertical:                Fv            = ±0.2 × SDS × Wp  (ASCE 7 §12.4.2.2,
 *                                                                no Ip on Ev)
 *   These are forces per foot of tray. The load on one brace is the force times the
 *   length of tray that brace restrains, so the longer longitudinal spacing gives a
 *   longitudinal brace a larger load than a transverse one.
 *
 *   Maximum brace spacing:
 *     SDC A/B: bracing not required
 *     SDC C–F: lateral at ≤ 12 ft, longitudinal at ≤ 40 ft
 *     NOTE: The 12 ft / 40 ft spacings are NEMA VE 2 trapeze-support guidance
 *     values, not literal ASCE 7 limits. ASCE 7 prescribes the design
 *     force and connection requirements; verify spacing with the support
 *     manufacturer and the AHJ.
 *
 * References:
 *   ASCE 7-16 — Minimum Design Loads and Associated Criteria for Buildings and
 *               Other Structures, Chapter 13
 *   ASCE 7-22 — the same chapter of the next edition, which IBC 2024 uses
 *   IBC 2021  — §1613 Earthquake Loads
 *   NEMA VE 2  — Cable Tray Installation Guidelines (seismic / spacing guidance)
 */

/**
 * Seismic design category (SDC) table per ASCE 7-16 Tables 11.6-1 & 11.6-2.
 *
 * Occupancy (Risk) Category mapping to SDC for a given SDS (short-period) value.
 * Returns the more severe of the two tables (SDS and SD1 results combined by caller).
 *
 * @param {number} sds   – Design spectral acceleration at short period (g)
 * @param {'I'|'II'|'III'|'IV'} riskCategory
 * @returns {'A'|'B'|'C'|'D'|'E'|'F'}
 */
export function sdcFromSds(sds, riskCategory) {
  if (riskCategory === 'I' || riskCategory === 'II' || riskCategory === 'III') {
    if (sds < 0.167) return 'A';
    if (sds < 0.33)  return 'B';
    if (sds < 0.50)  return 'C';
    return 'D';
  }
  // Risk Category IV
  if (sds < 0.167) return 'A';
  if (sds < 0.33)  return 'C';
  return 'D';
}

/**
 * Seismic Design Category from SD1 (ASCE 7 Table 11.6-2), with a conservative
 * extension to E/F.
 *
 * ASSUMPTION: ASCE 7 Table 11.6-2 only assigns categories A–D (its top band is
 * SD1 ≥ 0.20 → D). Categories E and F are formally triggered by §11.6 when the
 * mapped 1-second spectral acceleration S1 ≥ 0.75 (E for Risk I–III, F for Risk
 * IV). This tool collects SD1 but not S1, so it uses the conservative SD1
 * thresholds below (≥ 0.30 → E, ≥ 0.50 → F) as a stand-in for the S1 rule. This
 * errs toward requiring bracing; for a code-of-record determination, evaluate
 * S1 directly per §11.6.
 *
 * @param {number} sd1   – Design spectral acceleration at 1-second period (g)
 * @param {'I'|'II'|'III'|'IV'} riskCategory
 * @returns {'A'|'B'|'C'|'D'|'E'|'F'}
 */
export function sdcFromSd1(sd1, riskCategory) {
  if (riskCategory === 'I' || riskCategory === 'II' || riskCategory === 'III') {
    if (sd1 < 0.067) return 'A';
    if (sd1 < 0.133) return 'B';
    if (sd1 < 0.20)  return 'C';
    if (sd1 < 0.30)  return 'D';   // Table 11.6-2 tops out at D (SD1 ≥ 0.20)
    if (sd1 < 0.50)  return 'E';   // conservative proxy for S1 ≥ 0.75 (§11.6)
    return 'F';                    // conservative proxy for very high seismicity
  }
  // Risk Category IV
  if (sd1 < 0.067) return 'A';
  if (sd1 < 0.133) return 'C';
  if (sd1 < 0.20)  return 'D';
  if (sd1 < 0.30)  return 'D';
  if (sd1 < 0.50)  return 'E'; // conservative proxy for S1 ≥ 0.75 (§11.6)
  return 'F';
}

const SDC_ORDER = ['A', 'B', 'C', 'D', 'E', 'F'];

/**
 * Determine the governing Seismic Design Category as the more severe of the
 * SDS-based and SD1-based categories (ASCE 7-16 §11.6).
 *
 * @param {number} sds
 * @param {number} sd1
 * @param {'I'|'II'|'III'|'IV'} riskCategory
 * @returns {'A'|'B'|'C'|'D'|'E'|'F'}
 */
export function calcSeismicDesignCategory(sds, sd1, riskCategory) {
  const a = sdcFromSds(sds, riskCategory);
  const b = sdcFromSd1(sd1, riskCategory);
  return SDC_ORDER.indexOf(a) >= SDC_ORDER.indexOf(b) ? a : b;
}

/**
 * The category as the pages may state it. Tables 11.6-1 and 11.6-2 end at D, and E or F needs S1, which isn't asked for.
 * So the stand-in E or F reads "D or higher". The calculation keeps the letter: forces and spacing are the same from D to F.
 * @param {string} sdc
 */
export const sdcName = sdc => (sdc === 'E' || sdc === 'F' ? 'D or higher' : `${sdc ?? '?'}`);

/** Why the page can't say more than "D or higher". Empty for the other categories. @param {string} sdc */
export const sdcNote = sdc => (sdc === 'E' || sdc === 'F'
  ? 'Category E or F applies where the mapped S1 is 0.75 g or more, and this page does not ask for S1. The forces and the brace spacing here are the same from D to F.' : '');

/**
 * Screening brace-spacing guidance based on NEMA VE 2 installation practice.
 * These values are not literal ASCE 7 maximum-spacing requirements.
 *
 * @param {'A'|'B'|'C'|'D'|'E'|'F'} sdc
 * @returns {{ lateral: number|null, longitudinal: number|null, required: boolean }}
 *   Spacings in feet; null indicates no requirement.
 */
export function maxBraceSpacing(sdc) {
  if (sdc === 'A' || sdc === 'B') {
    return { lateral: null, longitudinal: null, required: false };
  }
  // SDC C–F: lateral bracing at ≤ 12 ft, longitudinal at ≤ 40 ft
  return { lateral: 12, longitudinal: 40, required: true };
}

/** Factors of cable tray in ASCE 7-16 Table 13.6-1. */
export const TRAY_AP = 2.5;
export const TRAY_RP = 6;
/** The editions the force can be worked out with. */
export const ASCE_7_16 = 'ASCE 7-16';
export const ASCE_7_22 = 'ASCE 7-22';
/** ASCE 7-22 factors for a tray whose supports have braces, and Rμ above grade where the structural system isn't known. */
export const BRACED_CAR = 1;
export const BRACED_RPO = 1.5;
export const UNKNOWN_SYSTEM_RMU = 1.3;
/** The edition of a saved result. One without an edition was made with ASCE 7-16. @param {any} result */
export const editionOf = result => (result?.edition === ASCE_7_22 ? ASCE_7_22 : ASCE_7_16);
/** Said beside an ASCE 7-16 force, so that nobody takes it for the other edition. */
export const NEWER_EDITION_NOTE = 'Where ASCE 7-22 applies, as under IBC 2024, choose that edition: it asks for up to 44% more force above grade.';
/** What the ASCE 7-22 force counts on. */
export const BRACED_NOTE = 'It is for supports with braces (CAR 1.0). On rods in bending or cantilever posts without braces the factor is 2.2 above grade.';
/** The same for a page that asks for CAR: with another factor the force is not for braces. @param {number} [car] */
export const carNote = (car = BRACED_CAR) => (Number(car) === BRACED_CAR ? BRACED_NOTE : `It uses the CAR of ${car} that you entered.`);
/**
 * Overstrength factor for the anchors of a tray support in concrete or masonry: 2.0 in both editions.
 * ASCE 7-16 Table 13.6-1, conduit and cable trays, in Eaton's OPM-0052, page MRH 1-18: "Ωo = 2.0" (https://hcai.ca.gov/document/OPM-0052).
 * ASCE 7-22 Table 13.6-1, distribution system supports with steel bracing, and "Ω0p is required to increase the load
 * effects for anchors in concrete or masonry" (Section 13.4.2):
 * https://nibs.org/files/pdfs/20211209_2020NEHRP-training-materials_CH-8_Nonstructural-Components-Reduced.pdf
 */
export const ANCHOR_OVERSTRENGTH = 2;
/** What the anchor force leaves out. */
export const ANCHOR_NOTE = 'It is the sideways or lengthwise force alone. The angle of the brace, prying and the vertical load add to it.';
/** For a result with the factors that these pages used to start with, which are not those of cable tray. */
export const OLD_FACTORS_NOTE = 'This result has ap 1.0 and Rp 2.5. ASCE 7-16 has ap 2.5 and Rp 6 for cable tray, which gives up to 4% more earthquake force.';

/**
 * ASCE 7 §13.3.1 component seismic force, in the edition chosen.
 *
 * @param {object} params
 * @param {number} params.sds        – Design spectral acceleration at short period (g)
 * @param {number} params.wp         – Component operating weight per linear foot (lbs/ft)
 * @param {number} params.z          – Height of attachment point above grade/base (ft)
 * @param {number} params.h          – Average roof height above base (ft)
 * @param {number} [params.ap=2.5]   – Component amplification factor
 * @param {number} [params.rp=6]     – Component response modification factor
 * @param {number} [params.ip=1.0]   – Component importance factor (1.0 or 1.5)
 * @param {string} [params.edition='ASCE 7-16'] – or 'ASCE 7-22', which uses car and rpo in place of ap and rp
 * @param {number} [params.car=1]    – Component resonance ductility factor CAR
 * @param {number} [params.rpo=1.5]  – Component strength factor Rpo
 * @returns {{
 *   fp:         number,  // Design seismic force per unit weight (g), applied
 *   fpMin:      number,  // Minimum Fp (g)
 *   fpMax:      number,  // Maximum Fp (g)
 *   heightFactor: number, // height amplification: 1 + 2z/h, or Hf of ASCE 7-22
 *   rmu:        number,  // Rμ of ASCE 7-22, 1 in ASCE 7-16
 *   equation:   number,  // what the equation gives before its limits (g)
 * }}
 */
export function calcComponentForceFactor(params) {
  const { sds, z, h } = params;
  const ap = params.ap ?? TRAY_AP;
  const rp = params.rp ?? TRAY_RP;
  const ip = params.ip ?? 1.0;
  const newer = params.edition === ASCE_7_22;
  const car = params.car ?? BRACED_CAR;
  const rpo = params.rpo ?? BRACED_RPO;

  if (!Number.isFinite(sds) || sds < 0) throw new Error('sds must be a non-negative number');
  if (!Number.isFinite(z) || z < 0)   throw new Error('z must be non-negative');
  if (!Number.isFinite(h) || h <= 0)  throw new Error('h must be positive');
  if (z > h) throw new Error('Attachment height z cannot exceed roof height h');

  const heightFactor = 1 + (newer ? 2.5 : 2) * (z / h);
  const rmu = newer && z > 0 ? UNKNOWN_SYSTEM_RMU : 1;
  const fp    = newer
    ? 0.4 * sds * ip * (heightFactor / rmu) * (car / rpo)
    : (0.4 * ap * sds / (rp / ip)) * heightFactor;
  const fpMin = 0.3 * sds * ip;
  const fpMax = 1.6 * sds * ip;

  return {
    fp:           Math.round(Math.min(Math.max(fp, fpMin), fpMax) * 1e6) / 1e6,
    fpMin:        Math.round(fpMin * 1e6) / 1e6,
    fpMax:        Math.round(fpMax * 1e6) / 1e6,
    heightFactor: Math.round(heightFactor * 1000) / 1000,
    rmu,
    equation:     fp,
  };
}

/**
 * Calculate seismic brace forces for a cable tray section.
 *
 * @param {object} params
 * @param {number} params.sds          – Design spectral acceleration at short period (g)
 * @param {number} params.sd1          – Design spectral acceleration at 1-second period (g)
 * @param {'I'|'II'|'III'|'IV'} params.riskCategory
 * @param {number} params.wp           – Tray + cable weight per linear foot of tray (lbs/ft)
 * @param {number} params.z            – Height of tray attachment above grade (ft)
 * @param {number} params.h            – Average roof/structure height above grade (ft)
 * @param {number} [params.traySpan]   – Support span being evaluated (ft); used for total Wp
 * @param {number} [params.ap=2.5]
 * @param {number} [params.rp=6]
 * @param {number} [params.ip=1.0]
 * @param {string} [params.edition='ASCE 7-16'] – or 'ASCE 7-22'
 * @param {number} [params.car=1]      – CAR, for ASCE 7-22
 * @param {number} [params.rpo=1.5]    – Rpo, for ASCE 7-22
 * @returns {{
 *   sdc:               string,  // Seismic Design Category
 *   edition:           string,
 *   ap?:               number,  // factors used: ap and rp in ASCE 7-16, car and rpo in ASCE 7-22
 *   rp?:               number,
 *   car?:              number,
 *   rpo?:              number,
 *   fpFactor:          number,  // Fp/Wp ratio (dimensionless g)
 *   wpPerFt:           number,  // lbs/ft
 *   lateralForce:      number,  // lbs per linear foot of tray
 *   longitudinalForce: number,  // lbs per linear foot (= lateral, ASCE 7 §13.3.1)
 *   anchorForce:       number,  // lbs per linear foot, for an anchor in concrete or masonry, in either direction
 *   verticalForce:     number,  // lbs per linear foot (±0.2 × SDS × Wp)
 *   maxLateralSpacing: number|null,  // ft
 *   maxLongSpacing:    number|null,  // ft
 *   bracingRequired:   boolean,
 *   recommendation:    string,
 * }}
 */
export function calcBraceForces(params) {
  const { sds, sd1, riskCategory, wp, z, h } = params;
  const ip = params.ip ?? 1.0;
  const ap = params.ap ?? TRAY_AP;
  const rp = params.rp ?? TRAY_RP;
  const edition = editionOf(params);
  const car = params.car ?? BRACED_CAR;
  const rpo = params.rpo ?? BRACED_RPO;
  const factors = edition === ASCE_7_22 ? { car, rpo } : { ap, rp };
  if (!Number.isFinite(wp) || wp <= 0) {
    throw new Error('wp must be a finite positive number (lbs/ft).');
  }

  const sdc = calcSeismicDesignCategory(sds, sd1, riskCategory);
  const spacing = maxBraceSpacing(sdc);

  if (!spacing.required) {
    return {
      sdc,
      edition,
      ...factors,
      fpFactor:          0,
      wpPerFt:           wp,
      lateralForce:      0,
      longitudinalForce: 0,
      anchorForce:       0,
      verticalForce:     Math.round(0.2 * sds * wp * 100) / 100,
      maxLateralSpacing: null,
      maxLongSpacing:    null,
      bracingRequired:   false,
      recommendation:
        `SDC ${sdcName(sdc)}: Seismic bracing of cable trays is not required by ASCE 7 for ` +
        `this Seismic Design Category and Risk Category. Verify with local AHJ.`,
    };
  }

  const { fp } = calcComponentForceFactor({ sds, z, h, ip, edition, ...factors });
  const lateralForce      = Math.round(fp * wp * 100) / 100;    // lbs/ft
  // ASCE 7 §13.3.1 applies the full Fp independently in each horizontal direction.
  const longitudinalForce = lateralForce;
  // Vertical seismic load effect Ev = 0.2·SDS·D (ASCE 7 §12.4.2.2). The
  // importance factor Ip is NOT applied to Ev — it only scales the horizontal
  // component force Fp. Matches the no-bracing branch above.
  const verticalForce     = Math.round(0.2 * sds * wp * 100) / 100;

  const rec =
    `SDC ${sdcName(sdc)}: Lateral bracing required at ≤ ${spacing.lateral} ft, ` +
    `longitudinal at ≤ ${spacing.longitudinal} ft. ` +
    `Lateral force = ${lateralForce.toFixed(2)} lbs/ft, ` +
    `longitudinal = ${longitudinalForce.toFixed(2)} lbs/ft, ` +
    `${ANCHOR_OVERSTRENGTH} times that for an anchor in concrete or masonry, ` +
    `vertical = ±${verticalForce.toFixed(2)} lbs/ft (per ${edition} §13.3.1).`;

  return {
    sdc,
    edition,
    ...factors,
    fpFactor:          fp,
    wpPerFt:           wp,
    lateralForce,
    longitudinalForce,
    anchorForce:       Math.round(ANCHOR_OVERSTRENGTH * lateralForce * 100) / 100,
    verticalForce,
    maxLateralSpacing:  spacing.lateral,
    maxLongSpacing:     spacing.longitudinal,
    bracingRequired:    true,
    recommendation:     rec,
  };
}

/**
 * Evaluate seismic bracing for multiple trays at once.
 *
 * @param {Array<{tray_id: string, wp_per_ft: number}>} trays
 * @param {object} siteParams  – { sds, sd1, riskCategory, z, h, ip? }
 * @returns {Array<{ tray_id: string, result: ReturnType<calcBraceForces> }>}
 */
export function evaluateTraysBracing(trays, siteParams) {
  return trays.map(tray => ({
    tray_id: tray.tray_id || tray.id || '?',
    result:  calcBraceForces({ ...siteParams, wp: tray.wp_per_ft }),
  }));
}
