// @ts-check
/**
 * NEC-Informed Equipment Auto-Sizing
 *
 * Automatically selects conductor sizes, overcurrent device ratings, and transformer
 * kVA ratings based on selected NEC 2023 rule checks.
 *
 * Key NEC references:
 *   NEC 210.20  — Overcurrent protection for continuous loads (125%)
 *   NEC 215.3   — Feeders for continuous loads (125%)
 *   NEC 240.4   — Protection of conductors
 *   NEC 240.6(A)— Standard ampere ratings for fuses and circuit breakers
 *   NEC 110.14(C) — Terminal temperature limitations
 *   NEC 310.16  — Ampacity tables (formerly Table 310.15(B)(16); used as baseline)
 *   NEC 310.17  — Free-air ampacities, the basis for single conductors in cable tray (392.80(A)(2))
 *   NEC 430.22  — Motor branch circuit conductor sizing (125% of FLC)
 *   NEC 430.52  — Motor branch circuit short-circuit and ground-fault protection
 *   NEC 430.250 — Full load current — three-phase AC motors (Table)
 *   NEC 430.248 — Full load current — single-phase AC motors (Table)
 *   NEC 450.3   — Transformer overcurrent protection
 */

import { currentPhaseBasis } from '../utils/cablePhases.js';
import { conductorSizeLabel } from '../utils/conductorSize.mjs';

// ---------------------------------------------------------------------------
// Standard breaker/fuse ratings — NEC 240.6(A)
// ---------------------------------------------------------------------------
export const STANDARD_OCPD_RATINGS = [
  15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90,
  100, 110, 125, 150, 175, 200, 225, 250, 300, 350,
  400, 450, 500, 600, 700, 800, 1000, 1200, 1600,
  2000, 2500, 3000, 4000, 5000, 6000
];

// ---------------------------------------------------------------------------
// NEC Table 310.16 (formerly 310.15(B)(16)) — Ampacity of insulated conductors rated 0–2000V
// in conduit/cable, 60/75/90°C columns, 30°C ambient, ≤3 current-carrying conductors
//
// Format: size plus 60C/75C/90C copper and aluminum ampacity columns.
// ---------------------------------------------------------------------------
export const NEC_AMPACITY_TABLE = [
  // size       60°C Cu  75°C Cu  90°C Cu  60°C Al  75°C Al  90°C Al
  { size: '#14 AWG',  cu60: 15,  cu75: 20,  cu90: 25,  al60: null, al75: null, al90: null  },
  { size: '#12 AWG',  cu60: 20,  cu75: 25,  cu90: 30,  al60: 15,   al75: 20,   al90: 25    },
  { size: '#10 AWG',  cu60: 30,  cu75: 35,  cu90: 40,  al60: 25,   al75: 30,   al90: 35    },
  { size: '#8 AWG',   cu60: 40,  cu75: 50,  cu90: 55,  al60: 35,   al75: 40,   al90: 45    },
  { size: '#6 AWG',   cu60: 55,  cu75: 65,  cu90: 75,  al60: 40,   al75: 50,   al90: 55    },
  { size: '#4 AWG',   cu60: 70,  cu75: 85,  cu90: 95,  al60: 55,   al75: 65,   al90: 75    },
  { size: '#3 AWG',   cu60: 85,  cu75: 100, cu90: 115, al60: 65,   al75: 75,   al90: 85    },
  { size: '#2 AWG',   cu60: 95,  cu75: 115, cu90: 130, al60: 75,   al75: 90,   al90: 100   },
  { size: '#1 AWG',   cu60: 110, cu75: 130, cu90: 145, al60: 85,   al75: 100,  al90: 115   },
  { size: '1/0 AWG',  cu60: 125, cu75: 150, cu90: 170, al60: 100,  al75: 120,  al90: 135   },
  { size: '2/0 AWG',  cu60: 145, cu75: 175, cu90: 195, al60: 115,  al75: 135,  al90: 150   },
  { size: '3/0 AWG',  cu60: 165, cu75: 200, cu90: 225, al60: 130,  al75: 155,  al90: 175   },
  { size: '4/0 AWG',  cu60: 195, cu75: 230, cu90: 260, al60: 150,  al75: 180,  al90: 205   },
  { size: '250 kcmil',cu60: 215, cu75: 255, cu90: 290, al60: 170,  al75: 205,  al90: 230   },
  { size: '300 kcmil',cu60: 240, cu75: 285, cu90: 320, al60: 195,  al75: 230,  al90: 260   },
  { size: '350 kcmil',cu60: 260, cu75: 310, cu90: 350, al60: 210,  al75: 250,  al90: 280   },
  { size: '400 kcmil',cu60: 280, cu75: 335, cu90: 380, al60: 225,  al75: 270,  al90: 305   },
  { size: '500 kcmil',cu60: 320, cu75: 380, cu90: 430, al60: 260,  al75: 310,  al90: 350   },
  { size: '600 kcmil',cu60: 350, cu75: 420, cu90: 475, al60: 285,  al75: 340,  al90: 385   },
  { size: '750 kcmil',cu60: 400, cu75: 475, cu90: 535, al60: 320,  al75: 385,  al90: 435   },
  { size: '1000 kcmil',cu60: 455,cu75: 545, cu90: 615, al60: 375,  al75: 445,  al90: 500   },
];

// ---------------------------------------------------------------------------
// NEC Table 310.17 — Ampacity of single insulated conductors in free air, 30°C ambient.
// Sizes below 1/0 AWG are left out on purpose: NEC 392.10(B)(1)(a) does not allow
// single conductors smaller than 1/0 AWG in cable tray, the only use made of this table.
// Values: https://omnicable.com/technical-resources/nec-ampacity-data (all columns).
// The 60 and 75°C columns were checked against Army FM 5-424, Tables B-4 and B-6:
// https://www.globalsecurity.org/military/library/policy/army/fm/5-424/b.htm
// (its 4/0 aluminum 60°C value is 230 A, an older edition; the current one is 235 A).
// ---------------------------------------------------------------------------
export const NEC_FREE_AIR_AMPACITY_TABLE = [
  { size: '1/0 AWG',   cu60: 195, cu75: 230, cu90: 260,  al60: 150, al75: 180, al90: 205 },
  { size: '2/0 AWG',   cu60: 225, cu75: 265, cu90: 300,  al60: 175, al75: 210, al90: 235 },
  { size: '3/0 AWG',   cu60: 260, cu75: 310, cu90: 350,  al60: 200, al75: 240, al90: 270 },
  { size: '4/0 AWG',   cu60: 300, cu75: 360, cu90: 405,  al60: 235, al75: 280, al90: 315 },
  { size: '250 kcmil', cu60: 340, cu75: 405, cu90: 455,  al60: 265, al75: 315, al90: 355 },
  { size: '300 kcmil', cu60: 375, cu75: 445, cu90: 500,  al60: 290, al75: 350, al90: 395 },
  { size: '350 kcmil', cu60: 420, cu75: 505, cu90: 570,  al60: 330, al75: 395, al90: 445 },
  { size: '400 kcmil', cu60: 455, cu75: 545, cu90: 615,  al60: 355, al75: 425, al90: 480 },
  { size: '500 kcmil', cu60: 515, cu75: 620, cu90: 700,  al60: 405, al75: 485, al90: 545 },
  { size: '600 kcmil', cu60: 575, cu75: 690, cu90: 780,  al60: 455, al75: 545, al90: 615 },
  { size: '750 kcmil', cu60: 655, cu75: 785, cu90: 885,  al60: 515, al75: 620, al90: 700 },
  { size: '1000 kcmil', cu60: 780, cu75: 935, cu90: 1055, al60: 625, al75: 750, al90: 845 },
];

// ---------------------------------------------------------------------------
// NEC Table 430.250 — Full Load Current (FLC), Three-Phase AC Motors, 60 Hz
// Format: { hp, v115, v200, v208, v230, v460, v575 }
// ---------------------------------------------------------------------------
export const MOTOR_FLC_3PH = [
  { hp: 0.5,  v200: 2.5,  v208: 2.4,  v230: 2.2,  v460: 1.1,  v575: 0.9  },
  { hp: 0.75, v200: 3.7,  v208: 3.5,  v230: 3.2,  v460: 1.6,  v575: 1.3  },
  { hp: 1,    v200: 4.8,  v208: 4.6,  v230: 4.2,  v460: 2.1,  v575: 1.7  },
  { hp: 1.5,  v200: 6.9,  v208: 6.6,  v230: 6.0,  v460: 3.0,  v575: 2.4  },
  { hp: 2,    v200: 7.8,  v208: 7.5,  v230: 6.8,  v460: 3.4,  v575: 2.7  },
  { hp: 3,    v200: 11,   v208: 10.6, v230: 9.6,  v460: 4.8,  v575: 3.9  },
  { hp: 5,    v200: 17.5, v208: 16.7, v230: 15.2, v460: 7.6,  v575: 6.1  },
  { hp: 7.5,  v200: 25.3, v208: 24.2, v230: 22,   v460: 11,   v575: 9    },
  { hp: 10,   v200: 32.2, v208: 30.8, v230: 28,   v460: 14,   v575: 11   },
  { hp: 15,   v200: 48.3, v208: 46.2, v230: 42,   v460: 21,   v575: 17   },
  { hp: 20,   v200: 62.1, v208: 59.4, v230: 54,   v460: 27,   v575: 22   },
  { hp: 25,   v200: 78.2, v208: 74.8, v230: 68,   v460: 34,   v575: 27   },
  { hp: 30,   v200: 92,   v208: 88,   v230: 80,   v460: 40,   v575: 32   },
  { hp: 40,   v200: 120,  v208: 114,  v230: 104,  v460: 52,   v575: 41   },
  { hp: 50,   v200: 150,  v208: 143,  v230: 130,  v460: 65,   v575: 52   },
  { hp: 60,   v200: 177,  v208: 169,  v230: 154,  v460: 77,   v575: 62   },
  { hp: 75,   v200: 221,  v208: 211,  v230: 192,  v460: 96,   v575: 77   },
  { hp: 100,  v200: 285,  v208: 273,  v230: 248,  v460: 124,  v575: 99   },
  { hp: 125,  v200: 359,  v208: 343,  v230: 312,  v460: 156,  v575: 125  },
  { hp: 150,  v200: 414,  v208: 396,  v230: 360,  v460: 180,  v575: 144  },
  { hp: 200,  v200: 552,  v208: 528,  v230: 480,  v460: 240,  v575: 192  },
  { hp: 250,  v460: 302,  v575: 242  },
  { hp: 300,  v460: 361,  v575: 289  },
  { hp: 350,  v460: 414,  v575: 336  },
  { hp: 400,  v460: 477,  v575: 382  },
  { hp: 450,  v460: 515,  v575: 412  },
  { hp: 500,  v460: 590,  v575: 472  },
];

// ---------------------------------------------------------------------------
// NEC Table 430.248 — Full Load Current (FLC), Single-Phase AC Motors, 60 Hz
// All four voltage columns: NEC 2020 Table 430.248 as reproduced at
// https://elliottelectric.com/StaticPages/ElectricalReferences/ElectricalTables/Amperes_Single_Phase_Alternate.aspx
// ---------------------------------------------------------------------------
export const MOTOR_FLC_1PH = [
  { hp: 0.17, v115: 4.4,  v200: 2.5,  v208: 2.4,  v230: 2.2 },
  { hp: 0.25, v115: 5.8,  v200: 3.3,  v208: 3.2,  v230: 2.9 },
  { hp: 0.33, v115: 7.2,  v200: 4.1,  v208: 4.0,  v230: 3.6 },
  { hp: 0.5,  v115: 9.8,  v200: 5.6,  v208: 5.4,  v230: 4.9 },
  { hp: 0.75, v115: 13.8, v200: 7.9,  v208: 7.6,  v230: 6.9 },
  { hp: 1,    v115: 16,   v200: 9.2,  v208: 8.8,  v230: 8.0 },
  { hp: 1.5,  v115: 20,   v200: 11.5, v208: 11.0, v230: 10 },
  { hp: 2,    v115: 24,   v200: 13.8, v208: 13.2, v230: 12 },
  { hp: 3,    v115: 34,   v200: 19.6, v208: 18.7, v230: 17 },
  { hp: 5,    v115: 56,   v200: 32.2, v208: 30.8, v230: 28 },
  { hp: 7.5,  v115: 80,   v200: 46.0, v208: 44.0, v230: 40 },
  { hp: 10,   v115: 100,  v200: 57.5, v208: 55.0, v230: 50 },
];

// ---------------------------------------------------------------------------
// Standard transformer kVA ratings (U.S. NEMA typical preferred ratings)
//
// NEMA dry-type distribution transformer product ranges are typically published
// in distinct single-phase and three-phase kVA steps. We use phase-specific
// series so recommendations align with common U.S. catalog offerings.
// ---------------------------------------------------------------------------
export const STANDARD_XFMR_KVA = {
  '1ph': [15, 25, 37.5, 50, 75, 100, 167, 250, 333, 500],
  '3ph': [15, 30, 45, 75, 112.5, 150, 225, 300, 500, 750, 1000, 1500, 2000, 2500],
};

// ---------------------------------------------------------------------------
// Conductor cost data — indicative $/ft per conductor
// Source: RS Means Electrical Cost Data (use for comparison only;
// verify with current supplier quotes before procurement).
// Cu: THWN-2 copper building wire
// Al: XHHW-2 aluminum building wire (≥ #8 AWG per NEC 310.14(C))
// ---------------------------------------------------------------------------
export const CU_COST_PER_FT = {
  '#14 AWG': 0.18, '#12 AWG': 0.25, '#10 AWG': 0.40,
  '#8 AWG':  0.65, '#6 AWG':  0.90, '#4 AWG':  1.30,
  '#3 AWG':  1.60, '#2 AWG':  1.90, '#1 AWG':  2.40,
  '1/0 AWG': 3.10, '2/0 AWG': 3.80, '3/0 AWG': 4.80,
  '4/0 AWG': 6.00,
  '250 kcmil': 7.50, '300 kcmil':  9.00, '350 kcmil': 10.00,
  '400 kcmil': 11.50, '500 kcmil': 13.00, '600 kcmil': 16.00,
  '750 kcmil': 19.00, '1000 kcmil': 25.00,
};

export const AL_COST_PER_FT = {
  '#8 AWG':  0.30, '#6 AWG':  0.40, '#4 AWG':  0.55,
  '#3 AWG':  0.65, '#2 AWG':  0.70, '#1 AWG':  0.90,
  '1/0 AWG': 1.10, '2/0 AWG': 1.35, '3/0 AWG': 1.65,
  '4/0 AWG': 2.10,
  '250 kcmil': 2.75, '300 kcmil': 3.20, '350 kcmil': 3.60,
  '400 kcmil': 4.20, '500 kcmil': 4.80, '600 kcmil': 6.00,
  '750 kcmil': 7.00, '1000 kcmil': 9.50,
};

// ---------------------------------------------------------------------------
// NEC Table 310.15(B)(1)(a) — Ambient temperature correction factors
// Applied when ambient temperature differs from the 30°C reference.
// Rows: [maxAmbientC, factor_60C, factor_75C, factor_90C]
// ---------------------------------------------------------------------------
const AMBIENT_TEMP_CORRECTION = [
  { maxAmbientC: 10,  cu60: 1.29, cu75: 1.20, cu90: 1.15 },
  { maxAmbientC: 15,  cu60: 1.22, cu75: 1.15, cu90: 1.12 },
  { maxAmbientC: 20,  cu60: 1.15, cu75: 1.11, cu90: 1.08 },
  { maxAmbientC: 25,  cu60: 1.08, cu75: 1.05, cu90: 1.04 },
  { maxAmbientC: 30,  cu60: 1.00, cu75: 1.00, cu90: 1.00 },
  { maxAmbientC: 35,  cu60: 0.91, cu75: 0.94, cu90: 0.96 },
  { maxAmbientC: 40,  cu60: 0.82, cu75: 0.88, cu90: 0.91 },
  { maxAmbientC: 45,  cu60: 0.71, cu75: 0.82, cu90: 0.87 },
  { maxAmbientC: 50,  cu60: 0.58, cu75: 0.75, cu90: 0.82 },
  { maxAmbientC: 55,  cu60: 0.41, cu75: 0.67, cu90: 0.76 },
  { maxAmbientC: 60,  cu60: 0.00, cu75: 0.58, cu90: 0.71 },
  { maxAmbientC: 65,  cu60: 0.00, cu75: 0.47, cu90: 0.65 },
  { maxAmbientC: 70,  cu60: 0.00, cu75: 0.33, cu90: 0.58 },
  { maxAmbientC: 75,  cu60: 0.00, cu75: 0.00, cu90: 0.50 },
  { maxAmbientC: 80,  cu60: 0.00, cu75: 0.00, cu90: 0.41 },
  { maxAmbientC: 85,  cu60: 0.00, cu75: 0.00, cu90: 0.29 },
  { maxAmbientC: 90,  cu60: 0.00, cu75: 0.00, cu90: 0.00 },
];

// ---------------------------------------------------------------------------
// NEC 310.15(C)(1) — Bundling / adjustment factors for more than 3
// current-carrying conductors in a raceway or cable.
// ---------------------------------------------------------------------------
const BUNDLING_FACTORS = [
  { maxConductors:  3, factor: 1.00 },
  { maxConductors:  6, factor: 0.80 },
  { maxConductors:  9, factor: 0.70 },
  { maxConductors: 20, factor: 0.50 },
  { maxConductors: 30, factor: 0.45 },
  { maxConductors: 40, factor: 0.40 },
  { maxConductors: Infinity, factor: 0.35 },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Return the NEC 310.15(B)(1)(a) ambient temperature correction factor.
 *
 * @param {number} ambientTempC  Actual ambient temperature in °C.
 * @param {60|75|90} tempRating  Conductor insulation temperature rating.
 * @returns {number}  Correction factor (≤1.0 above 30°C, ≥1.0 below 30°C).
 *                   Returns 0 when the ambient exceeds the conductor rating.
 */
export function ambientTempFactor(ambientTempC, tempRating = 75) {
  const col = tempRating >= 90 ? 'cu90' : tempRating >= 75 ? 'cu75' : 'cu60';
  const row = AMBIENT_TEMP_CORRECTION.find(r => ambientTempC <= r.maxAmbientC);
  return row ? (row[col] ?? 0) : 0;
}

/**
 * Return the NEC 310.15(C)(1) bundling adjustment factor.
 *
 * @param {number} bundledConductors  Number of current-carrying conductors in raceway/cable.
 * @returns {number}  Derating factor (1.0 when ≤3 conductors).
 */
export function bundlingFactor(bundledConductors) {
  const row = BUNDLING_FACTORS.find(r => bundledConductors <= r.maxConductors);
  return row ? row.factor : BUNDLING_FACTORS[BUNDLING_FACTORS.length - 1].factor;
}

// ---------------------------------------------------------------------------
// NEC 392.80(A)(2) — ampacity of single-conductor cables (2000 V or less) in cable tray,
// as a fraction of NEC Table 310.17 (free air), for 1/0 AWG to 500 kcmil and 600 kcmil up:
//   tray_spaced:   uncovered, single layer, at least one cable diameter apart: 100%
//   tray_touching: uncovered, no maintained spacing: 65% / 75%
//   tray_covered:  solid unventilated covers for more than 6 ft: 60% / 70%
// The Table 310.15(C)(1) adjustment does not apply to these cables.
// https://www.ecmag.com/magazine/articles/article-detail/ampacity-calculations-cable-tray-installations-can-be-tricky-part-2
// https://expertce.com/learn-articles/cable-tray-conductor-ampacity-calculation-nec-392-80/
// Covered trays: https://solar365.com/green-homes/national-electric-code-2008/cable-trays/page/0/8?page=0%2C8
// Any other installation type (conduit, tray_multiconductor) uses Table 310.16.
// ---------------------------------------------------------------------------
/** @typedef {'conduit'|'tray_multiconductor'|'tray_spaced'|'tray_touching'|'tray_covered'} InstallationType */
/** @type {Record<string, { to500: number, from600: number }>} */
const SINGLE_CONDUCTOR_TRAY_FACTORS = {
  tray_spaced:   { to500: 1.00, from600: 1.00 },
  tray_touching: { to500: 0.65, from600: 0.75 },
  tray_covered:  { to500: 0.60, from600: 0.70 },
};
const SIZES_FROM_600_KCMIL = new Set(['600 kcmil', '750 kcmil', '1000 kcmil']);

/**
 * True for the installation types that mean single-conductor cables in cable tray.
 * @param {string} [installationType]
 */
export function isSingleConductorTray(installationType = 'conduit') {
  return Object.prototype.hasOwnProperty.call(SINGLE_CONDUCTOR_TRAY_FACTORS, installationType);
}

/**
 * Return the NEC 392.80(A)(2) fraction of the Table 310.17 ampacity for single
 * conductors in cable tray (1.0 for every other installation).
 *
 * @param {InstallationType|string} [installationType]
 * @param {string} [size]  Conductor size; without one the 1/0 AWG to 500 kcmil value is returned
 * @returns {number}
 */
export function trayFillFactor(installationType = 'conduit', size = '') {
  if (!isSingleConductorTray(installationType)) return 1.00;
  const factors = SINGLE_CONDUCTOR_TRAY_FACTORS[installationType];
  return SIZES_FROM_600_KCMIL.has(size) ? factors.from600 : factors.to500;
}

/**
 * Find the next standard OCPD rating at or above the required ampacity.
 *
 * @param {number} requiredAmps
 * @returns {number|null} Standard OCPD rating, or null if > 6000A
 */
export function nextStandardOcpd(requiredAmps) {
  return STANDARD_OCPD_RATINGS.find(r => r >= requiredAmps) ?? null;
}

/**
 * NEC 240.4: does an overcurrent device protect conductors of this ampacity?
 * Up to 800 A, 240.4(B) accepts the next standard rating above a non-standard
 * ampacity; above 800 A, 240.4(C) needs an ampacity of at least the device
 * rating. 240.21(C) rules out the next-size-up step for transformer secondaries.
 *
 * @param {number} totalAmpacity  Installed ampacity of all parallel sets together
 * @param {number} ocpd           Device rating
 * @param {boolean} [allowNextSizeUp]
 */
export function ocpdProtectsAmpacity(totalAmpacity, ocpd, allowNextSizeUp = true) {
  if (totalAmpacity >= ocpd - 1e-9) return true;
  if (!allowNextSizeUp || ocpd > 800) return false;
  // 25 x 0.75 x 0.8 is 15.000000000000002: a rounding trace must not reach the next rating.
  const allowed = nextStandardOcpd(totalAmpacity - 1e-6);
  return allowed === null || allowed >= ocpd;
}

/**
 * NEC 240.4(D) small-conductor maximum OCPD limits.
 *
 * Returns null when no special small-conductor cap applies for the size/material.
 *
 * @param {string} size
 * @param {'copper'|'aluminum'} material
 * @returns {number|null}
 */
export function smallConductorMaxOcpd(size, material = 'copper') {
  const label = conductorSizeLabel(size);
  if (material === 'copper') {
    if (label === '#14 AWG') return 15;
    if (label === '#12 AWG') return 20;
    if (label === '#10 AWG') return 30;
    return null;
  }
  if (label === '#12 AWG') return 15;
  if (label === '#10 AWG') return 25;
  return null;
}

export function normalizeConductorMaterial(material = 'copper') {
  const text = String(material || '').toLowerCase();
  return text.includes('al') ? 'aluminum' : 'copper';
}

/**
 * Round a stated temperature rating down to an NEC column (60, 75, or 90 °C).
 * @param {unknown} value
 * @param {60|75|90} [fallback=75]
 * @returns {60|75|90}
 */
export function normalizeTemperatureRating(value, fallback = 75) {
  const rating = Number.parseInt(String(value), 10);
  if (rating >= 90) return 90;
  if (rating >= 75) return 75;
  if (rating >= 60) return 60;
  return fallback;
}

export function ampacityColumn(material = 'copper', tempRating = 75) {
  const prefix = normalizeConductorMaterial(material) === 'aluminum' ? 'al' : 'cu';
  const rating = normalizeTemperatureRating(tempRating);
  return `${prefix}${rating}`;
}

export function tableAmpacity(size, material = 'copper', tempRating = 75) {
  const label = conductorSizeLabel(size);
  const row = NEC_AMPACITY_TABLE.find(entry => entry.size === label);
  if (!row) return null;
  const ampacity = row[ampacityColumn(material, tempRating)];
  return ampacity ?? null;
}

/**
 * NEC 110.14(C)(1) terminal column when no termination rating is stated: 60°C
 * for circuits rated 100 A or less, 75°C above 100 A. The equipment rating
 * decides when it is known; otherwise the circuit rating does.
 *
 * @param {{requiredOcpd?: number|null, equipmentRatedAmps?: number|string|null}} [options]
 * @returns {60|75}
 */
export function inferTerminalTempRating({ requiredOcpd = null, equipmentRatedAmps = null } = {}) {
  const equipmentRating = Number.parseFloat(String(equipmentRatedAmps));
  const rating = Number.isFinite(equipmentRating) && equipmentRating > 0 ? equipmentRating : Number(requiredOcpd);
  return rating > 100 ? 75 : 60;
}

/**
 * Find the next standard transformer kVA at or above the required kVA.
 *
 * @param {number} requiredKva
 * @returns {number|null}
 */
export function nextStandardXfmrKva(requiredKva, phase = '3ph') {
  const series = STANDARD_XFMR_KVA[phase] || STANDARD_XFMR_KVA['3ph'];
  return series.find(kva => kva >= requiredKva) ?? null;
}

/**
 * Select conductor size from NEC Table 310.16 (formerly 310.15(B)(16)), or from
 * Table 310.17 for single conductors in cable tray (NEC 392.80(A)(2)).
 *
 * A size is accepted when all of these hold:
 *   - its ampacity before ambient and bundling factors, and its terminal-column
 *     ampacity, reach requiredAmps (NEC 210.19(A)(1)(a), 215.2(A)(1)(a), 110.14(C));
 *   - its ampacity after those factors reaches loadAmps (210.19(A)(1)(b), 215.2(A)(1)(b));
 *   - requiredOcpd, when given, protects it (NEC 240.4(B), (C) and (D)).
 * The 65/75% tray limit is counted as part of the unadjusted ampacity, the stricter reading.
 * https://www.ecmweb.com/national-electrical-code/code-basics/article/20904664/conductor-sizing-part-2-of-2
 *
 * @param {number} requiredAmps         Required ampacity per conductor, continuous-load factor included
 * @param {'copper'|'aluminum'} material
 * @param {60|75|90} tempRating         Conductor insulation temperature rating (°C)
 * @param {object}  [options]
 * @param {number}  [options.ambientTempC=30]        Ambient temperature in °C
 * @param {number}  [options.bundledConductors=1]    Number of current-carrying conductors in the raceway, or in the multiconductor cable in tray
 * @param {InstallationType|string} [options.installationType='conduit']
 * @param {number|null} [options.loadAmps]       Load per conductor without the continuous-load factor; defaults to requiredAmps
 * @param {number|null} [options.requiredOcpd]   OCPD rating that must protect the conductors (NEC 240.4)
 * @param {number} [options.parallelSets=1]      Sets sharing the OCPD, for the 240.4 check
 * @param {boolean} [options.allowNextSizeUp=true]  False where 240.4(B) does not apply (transformer secondaries)
 * @param {string|null} [options.minimumSize]    Smallest size to consider
 * @param {number|string|null} [options.terminalTempRating] Equipment termination temperature rating for NEC 110.14(C)
 * @returns {{size: string, ampacity: number, ampacityTable: string, tableAmpacity: number, terminalAmpacity: number, terminalTempRating: 60|75|90|null, insulationTempRating: 60|75|90, deratedAmpacity: number, installedAmpacity: number, deratingFactor: number, trayFactor: number}|null}
 */
export function selectConductorSize(requiredAmps, material = 'copper', tempRating = 75, options = {}) {
  const {
    ambientTempC = 30,
    bundledConductors = 1,
    installationType = 'conduit',
    loadAmps = null,
    requiredOcpd = null,
    parallelSets = 1,
    allowNextSizeUp = true,
    minimumSize = null,
    terminalTempRating = null,
  } = options;
  const normalizedMaterial = normalizeConductorMaterial(material);
  const insulationTempRating = normalizeTemperatureRating(tempRating);
  const normalizedTerminalTempRating = terminalTempRating == null
    ? null
    : normalizeTemperatureRating(terminalTempRating, insulationTempRating);
  const singleInTray = isSingleConductorTray(installationType);

  const tempFactor = ambientTempFactor(ambientTempC, insulationTempRating);
  // NEC 392.80(A)(2): the conductor-count adjustment is not used for single conductors in tray.
  const bundleFactor = singleInTray ? 1 : bundlingFactor(bundledConductors);
  const adjustment = tempFactor * bundleFactor;
  if (adjustment <= 0) return null; // ambient exceeds conductor rating

  const col = ampacityColumn(normalizedMaterial, insulationTempRating);
  const terminalCol = normalizedTerminalTempRating == null
    ? null
    : ampacityColumn(normalizedMaterial, normalizedTerminalTempRating);
  const minimumIndex = minimumSize ? NEC_AMPACITY_TABLE.findIndex(row => row.size === minimumSize) : 0;
  const neededAfterAdjustment = loadAmps ?? requiredAmps;
  const EPS = 1e-9;

  for (const row of NEC_AMPACITY_TABLE.slice(Math.max(0, minimumIndex))) {
    const tableRow = singleInTray ? NEC_FREE_AIR_AMPACITY_TABLE.find(entry => entry.size === row.size) : row;
    const tableValue = tableRow?.[col];
    if (tableValue == null) continue;
    const trayFactor = trayFillFactor(installationType, row.size);
    const unadjusted = tableValue * trayFactor;
    const deratedAmpacity = unadjusted * adjustment;
    // Terminations are always checked in Table 310.16, whatever the wiring method (110.14(C)(1)).
    const terminalAmpacity = terminalCol ? row[terminalCol] : tableValue;
    if (terminalAmpacity == null) continue;
    const installedAmpacity = Math.min(deratedAmpacity, terminalAmpacity);
    if (unadjusted < requiredAmps - EPS || terminalAmpacity < requiredAmps - EPS) continue;
    if (deratedAmpacity < neededAfterAdjustment - EPS) continue;
    if (requiredOcpd !== null) {
      const maxSmallOcpd = smallConductorMaxOcpd(row.size, normalizedMaterial);
      if (maxSmallOcpd !== null && requiredOcpd > maxSmallOcpd) continue;
      if (!ocpdProtectsAmpacity(installedAmpacity * parallelSets, requiredOcpd, allowNextSizeUp)) continue;
    }
    return {
      size: row.size,
      ampacity: terminalAmpacity,
      ampacityTable: singleInTray ? '310.17' : '310.16',
      tableAmpacity: tableValue,
      terminalAmpacity,
      terminalTempRating: normalizedTerminalTempRating,
      insulationTempRating,
      deratedAmpacity,
      installedAmpacity,
      deratingFactor: adjustment * trayFactor,
      trayFactor,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Cost & parallel conductor helpers
// ---------------------------------------------------------------------------

// Sizes eligible for parallel installation per NEC 310.10(H) (≥ 1/0 AWG)
const PARALLEL_ELIGIBLE_SIZES = new Set(
  NEC_AMPACITY_TABLE
    .slice(NEC_AMPACITY_TABLE.findIndex(r => r.size === '1/0 AWG'))
    .map(r => r.size)
);

/**
 * Return the installed cost per linear foot for a single conductor of the
 * given size and material (indicative RS Means pricing; verify with supplier).
 *
 * @param {string} size              Conductor size matching NEC_AMPACITY_TABLE (e.g. '1/0 AWG')
 * @param {'copper'|'aluminum'} material
 * @returns {number|null}            $/ft, or null if size is not in the cost table
 */
export function conductorCostPerFt(size, material) {
  return material === 'aluminum'
    ? (AL_COST_PER_FT[size] ?? null)
    : (CU_COST_PER_FT[size] ?? null);
}

/**
 * Return true if the conductor size meets the NEC 310.10(H) minimum for
 * parallel installations (1/0 AWG or larger).
 *
 * @param {string} size
 * @returns {boolean}
 */
export function meetsParallelRequirement(size) {
  return PARALLEL_ELIGIBLE_SIZES.has(conductorSizeLabel(size));
}

/**
 * Evaluate a single conductor configuration (material + parallel count) for
 * ampacity adequacy, cost, and NEC 310.10(H) code compliance.
 *
 * When nParallel > 1 the NEC requires each set to be run in its own separate
 * conduit/raceway.  The bundling factor is therefore computed with 3 current-
 * carrying conductors per conduit (one per phase, balanced 3-phase), overriding
 * the caller's bundledConductors value which only applies to single-set runs.
 *
 * @param {number} requiredAmps                Total required ampacity (after continuous-load factor)
 * @param {'copper'|'aluminum'} material
 * @param {60|75|90} tempRating
 * @param {number} nParallel                   Parallel conductor sets per phase (1–4)
 * @param {object} [options]
 * @param {number} [options.ambientTempC=30]
 * @param {number} [options.bundledConductors=1]   Applies only when nParallel === 1
 * @param {InstallationType|string} [options.installationType='conduit']
 * @param {number|string|null} [options.terminalTempRating]
 * @param {number|null} [options.requiredOcpd]
 * @param {number|null} [options.loadAmps]   Total load without the continuous-load factor
 * @returns {object|null}  null when no table entry can satisfy the requirement
 */
export function evaluateConductorOption(requiredAmps, material, tempRating, nParallel, options = {}) {
  const {
    ambientTempC = 30,
    installationType = 'conduit',
    terminalTempRating = null,
    requiredOcpd = nextStandardOcpd(requiredAmps),
    loadAmps = null,
  } = options;
  // Parallel sets each run in a separate conduit → 3 current-carrying conductors/conduit.
  // A multiconductor cable in tray keeps the count inside each cable.
  const bundledConductors = nParallel > 1 && installationType !== 'tray_multiconductor' ? 3 : (options.bundledConductors ?? 1);

  const conductor = selectConductorSize(requiredAmps / nParallel, material, tempRating, {
    ambientTempC, bundledConductors, installationType, terminalTempRating, requiredOcpd,
    loadAmps: loadAmps === null ? null : loadAmps / nParallel,
    parallelSets: nParallel,
  });
  if (!conductor) return null;

  const violatesParallelRule = nParallel > 1 && !meetsParallelRequirement(conductor.size);
  const costEach = conductorCostPerFt(conductor.size, material);
  const costPerFtPerPhase = costEach !== null
    ? Math.round(costEach * nParallel * 100) / 100
    : null;

  const notes = [];
  if (nParallel > 1) {
    notes.push(String(installationType).startsWith('tray_')
      ? `${nParallel} conductors/phase, sets grouped in the tray — NEC 310.10(H), 392.20(C)`
      : `${nParallel} conductors/phase in ${nParallel} separate conduits — NEC 310.10(H)`);
  }
  if (material === 'aluminum') {
    notes.push('Al-rated terminals required — NEC 110.14');
  }
  if (violatesParallelRule) {
    notes.push('⚠ Parallel minimum not met — NEC 310.10(H) requires ≥ 1/0 AWG');
  }

  return {
    size: conductor.size,
    material,
    tempRating,
    terminalTempRating: conductor.terminalTempRating,
    nParallel,
    tableAmpacity: conductor.tableAmpacity,
    terminalAmpacity: conductor.terminalAmpacity,
    installedAmpacity: Math.round(conductor.installedAmpacity * nParallel * 10) / 10,
    deratingFactor: conductor.deratingFactor,
    costPerFtEach: costEach,
    costPerFtPerPhase,
    violatesParallelRule,
    notes,
  };
}

/**
 * Evaluate all valid conductor configurations (Cu/Al × 1–maxParallel sets) for
 * a given load and return them sorted cheapest first ($/ft per phase).
 *
 * Configurations that violate NEC 310.10(H) (parallel < 1/0 AWG) are excluded.
 *
 * @param {number} requiredAmps    Total required ampacity (after continuous-load factor)
 * @param {60|75|90} [tempRating=75]
 * @param {object}  [options]
 * @param {number}  [options.ambientTempC=30]
 * @param {number}  [options.bundledConductors=1]
 * @param {InstallationType|string} [options.installationType='conduit']
 * @param {boolean} [options.allowAluminum=true]
 * @param {number}  [options.maxParallel=4]
 * @param {number|string|null} [options.terminalTempRating]
 * @param {number|null} [options.requiredOcpd]
 * @param {number|null} [options.loadAmps]   Total load without the continuous-load factor
 * @returns {Array<object>}   Code-compliant options sorted by costPerFtPerPhase ascending
 */
export function minimizeCostConductors(requiredAmps, tempRating = 75, options = {}) {
  const {
    ambientTempC = 30,
    bundledConductors = 1,
    installationType = 'conduit',
    allowAluminum = true,
    maxParallel = 4,
    terminalTempRating = null,
    requiredOcpd = nextStandardOcpd(requiredAmps),
    loadAmps = null,
  } = options;

  const results = [];
  /** @type {Array<'copper'|'aluminum'>} */
  const materials = allowAluminum ? ['copper', 'aluminum'] : ['copper'];

  for (const material of materials) {
    for (let nParallel = 1; nParallel <= maxParallel; nParallel++) {
      const opt = evaluateConductorOption(requiredAmps, material, tempRating, nParallel, {
        ambientTempC, bundledConductors, installationType, terminalTempRating, requiredOcpd, loadAmps,
      });
      if (!opt || opt.violatesParallelRule) continue;
      results.push(opt);
    }
  }

  // Sort by cost ascending; entries without cost data go last
  results.sort((a, b) => {
    if (a.costPerFtPerPhase === null && b.costPerFtPerPhase === null) return 0;
    if (a.costPerFtPerPhase === null) return 1;
    if (b.costPerFtPerPhase === null) return -1;
    return a.costPerFtPerPhase - b.costPerFtPerPhase;
  });

  return results;
}

/**
 * Map a nameplate / system voltage to the NEC Table 430.250 column. The table
 * footnote applies the 230 V column to 220–240 V and the 460 V column to
 * 440–480 V, and the 575 V column to 550–600 V.
 */
export function tableVoltage3Ph(voltage) {
  const v = Number(voltage);
  if (v >= 220 && v <= 240) return 230;
  if (v >= 440 && v <= 480) return 460;
  if (v >= 550 && v <= 600) return 575;
  return v;
}

/** Map a voltage to the NEC Table 430.248 column (110–120 V → 115, 220–240 V → 230; 200 and 208 V have their own). */
export function tableVoltage1Ph(voltage) {
  const v = Number(voltage);
  if (v >= 110 && v <= 120) return 115;
  if (v >= 220 && v <= 240) return 230;
  return v;
}

/**
 * The table row for a motor: the exact horsepower, else the next one listed for
 * that voltage. Null above the last row; the largest row would understate the
 * current of a bigger motor.
 * @param {Array<Record<string, number|undefined>>} table
 * @param {number} hp
 * @param {string} voltageKey
 * @returns {number|null}
 */
function motorTableCurrent(table, hp, voltageKey) {
  const listed = table.filter(row => row[voltageKey] != null);
  const row = listed.find(entry => Number(entry.hp) >= hp);
  return row?.[voltageKey] ?? null;
}

/**
 * Look up the three-phase motor FLC from NEC Table 430.250.
 *
 * @param {number} hp   Motor nameplate horsepower
 * @param {number} voltage  System voltage (200, 208, 230, 460, 575)
 * @returns {number|null} Full load current in amperes; null outside the table
 */
export function motorFLC3Ph(hp, voltage) {
  return motorTableCurrent(MOTOR_FLC_3PH, hp, `v${tableVoltage3Ph(voltage)}`);
}

/**
 * Look up the single-phase motor FLC from NEC Table 430.248.
 *
 * @param {number} hp   Motor nameplate horsepower
 * @param {number} voltage  115, 200, 208 or 230
 * @returns {number|null} Full load current in amperes; null outside the table
 */
export function motorFLC1Ph(hp, voltage) {
  return motorTableCurrent(MOTOR_FLC_1PH, hp, `v${tableVoltage1Ph(voltage)}`);
}

/**
 * Why a motor has no NEC table current: past the last row, or a voltage the
 * table does not list. Empty when the table has a value.
 *
 * @param {number} hp
 * @param {number} voltage
 * @param {'3ph'|'1ph'|string} [phase]
 * @returns {string}
 */
export function motorFlcUnavailableReason(hp, voltage, phase = '3ph') {
  const singlePhase = phase === '1ph';
  if ((singlePhase ? motorFLC1Ph(hp, voltage) : motorFLC3Ph(hp, voltage)) !== null) return '';
  /** @type {Array<Record<string, number|undefined>>} */
  const table = singlePhase ? MOTOR_FLC_1PH : MOTOR_FLC_3PH;
  const key = `v${singlePhase ? tableVoltage1Ph(voltage) : tableVoltage3Ph(voltage)}`;
  const name = singlePhase ? 'NEC Table 430.248 (single-phase)' : 'NEC Table 430.250 (three-phase)';
  const listed = table.filter(row => row[key] != null);
  if (!listed.length) return `No FLC data for ${hp} HP at ${voltage}V: ${name} has no ${voltage} V column`;
  return `No FLC data for ${hp} HP at ${voltage}V: ${name} stops at ${listed[listed.length - 1].hp} HP for this voltage. Size the motor from the manufacturer's full-load current`;
}

// ---------------------------------------------------------------------------
// Load sizing — general feeder / branch circuits
// ---------------------------------------------------------------------------

/**
 * Reject blank, non-numeric, zero and negative values. A bare `x <= 0` check
 * lets NaN through, which then propagates into every derived result.
 */
function requirePositive(value, label) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a number greater than zero`);
  }
}

/**
 * The tray rule behind a result, with the assumptions the user must confirm.
 * @param {string} installationType
 * @param {string|undefined|null} size
 * @returns {string|null}
 */
function trayRuleText(installationType, size) {
  if (installationType === 'tray_multiconductor') {
    return 'NEC 392.80(A)(1) — multiconductor cable in tray: Table 310.16; Table 310.15(C)(1) counts only the conductors inside one cable. Uncovered tray assumed (95% where solid covers run more than 6 ft)';
  }
  if (!isSingleConductorTray(installationType)) return null;
  const percent = Math.round(trayFillFactor(installationType, size || '') * 100);
  const condition = {
    tray_spaced: 'uncovered tray, single layer, at least one cable diameter apart',
    tray_touching: 'uncovered tray, no maintained spacing',
    tray_covered: 'solid unventilated covers for more than 6 ft',
  }[installationType];
  return `NEC 392.80(A)(2) — single-conductor cables, ${condition}: ${percent}% of Table 310.17. NEC 392.10(B)(1) — industrial establishments only, 1/0 AWG minimum`;
}

/**
 * How much of a load runs for 3 hours or more: none, all, or the part entered.
 * @param {number} load @param {{ continuous?: boolean, continuousPart?: number | null }} duty @returns {number}
 */
function continuousPartOf(load, { continuous, continuousPart }) {
  if (!continuous) return 0;
  if (continuousPart == null) return load;
  if (!Number.isFinite(continuousPart) || continuousPart < 0) throw new Error('Continuous part must be zero or a positive number');
  // A part worked out from kW can miss the whole by round-off.
  if (continuousPart > load * (1 + 1e-9)) throw new Error('Continuous part must not be more than the whole load');
  return Math.min(continuousPart, load);
}

/**
 * Size a feeder or branch circuit for a general load (NEC 210.20 / 215.3 / 240.4).
 *
 * Rules applied:
 *   - Required ampacity = 125% of the continuous part of the load and 100% of the rest (NEC 210.20/215.3)
 *   - Conductor: smallest size whose ampacity is at least the required ampacity before
 *     ambient (NEC 310.15(B)(1)(a)) and bundling (NEC 310.15(C)(1)) factors, at least the
 *     load current after them, and protected by the OCPD (NEC 240.4)
 *   - OCPD: next standard size ≥ required ampacity (NEC 240.6(A))
 *
 * @param {object} params
 * @param {number} params.loadAmps              Load current (A)
 * @param {boolean} [params.continuous]         True if the load, or a part of it, is continuous (≥3 hours). Default: true
 * @param {number|null} [params.continuousAmps] The part of the load current that is continuous; blank means all of it
 * @param {'copper'|'aluminum'} [params.material]  Conductor material. Default: 'copper'
 * @param {60|75|90} [params.tempRating]        Conductor temperature rating. Default: 75
 * @param {number} [params.ambientTempC]        Ambient temperature in °C. Default: 30
 * @param {number} [params.bundledConductors]   Number of current-carrying conductors in raceway. Default: 1
 * @param {InstallationType|string} [params.installationType]  Default: 'conduit'
 * @param {number|string|null} [params.terminalTempRating]  Equipment termination rating for NEC 110.14(C); blank means not stated
 * @param {number|null} [params.equipmentRatedAmps]   Equipment rating the conductor must also serve
 * @returns {object} Sizing results
 */
export function sizeFeeder(params) {
  const {
    loadAmps,
    continuous = true,
    continuousAmps = null,
    material = 'copper',
    tempRating = 75,
    ambientTempC = 30,
    bundledConductors = 1,
    installationType = 'conduit',
    terminalTempRating = null,
    equipmentRatedAmps = null,
  } = params;

  requirePositive(loadAmps, 'Load current');

  const continuousPart = continuousPartOf(loadAmps, { continuous, continuousPart: continuousAmps });
  const requiredAmps = loadAmps + 0.25 * continuousPart;
  const ocpd = nextStandardOcpd(requiredAmps);
  // With no equipment rating entered, the feeder OCPD is the equipment rating
  // that governs the NEC 110.14(C)(1) terminal temperature screen.
  const appliedTerminalTempRating = terminalTempRating == null || terminalTempRating === ''
    ? inferTerminalTempRating({ requiredOcpd: ocpd ?? requiredAmps, equipmentRatedAmps })
    : terminalTempRating;
  // The 125% applies before the ambient and bundling factors, the load itself after
  // them; the OCPD must then still protect the installed ampacity (NEC 240.4).
  const conductor = selectConductorSize(requiredAmps, material, tempRating, {
    ambientTempC,
    bundledConductors,
    installationType,
    loadAmps,
    requiredOcpd: ocpd,
    terminalTempRating: appliedTerminalTempRating,
  });
  if (!conductor) {
    // Find the minimum parallel set count that satisfies the load (NEC 310.10(H))
    let parallelSuggestion = null;
    for (let nParallel = 2; nParallel <= 6; nParallel++) {
      const opt = evaluateConductorOption(requiredAmps, material, tempRating, nParallel, {
        ambientTempC, installationType, terminalTempRating: appliedTerminalTempRating, loadAmps,
      });
      if (opt && !opt.violatesParallelRule) {
        parallelSuggestion = {
          count: nParallel,
          size: opt.size,
          installedAmpacity: opt.installedAmpacity,
          note: `${nParallel} × ${opt.size} ${material} (NEC 310.10(H) — min size 1/0 AWG${String(installationType).startsWith('tray_') ? '' : ', each set in a separate conduit'})`,
        };
        break;
      }
    }
    return {
      error: 'Load exceeds maximum single-conductor capacity; use parallel conductors',
      loadAmps,
      continuousAmps: continuousPart,
      requiredAmps: Math.round(requiredAmps * 100) / 100,
      ocpdRating: ocpd,
      parallelSuggestion,
    };
  }

  const derating = conductor.deratingFactor;

  return {
    loadAmps,
    continuous: continuousPart > 0,
    continuousAmps: continuousPart,
    requiredAmps: Math.round(requiredAmps * 100) / 100,
    conductorSize: conductor.size,
    conductorAmpacity: conductor.ampacity,
    tableAmpacity: conductor.tableAmpacity,
    terminalAmpacity: conductor.terminalAmpacity,
    terminalTempRating: conductor.terminalTempRating,
    insulationTempRating: conductor.insulationTempRating,
    installedAmpacity: Math.round(conductor.installedAmpacity * 10) / 10,
    deratingFactor: derating,
    ampacityTable: conductor.ampacityTable,
    trayFactor: conductor.trayFactor,
    ambientTempC,
    bundledConductors,
    installationType,
    material,
    tempRating,
    ocpdRating: ocpd,
    nec: {
      continuousRule: 'NEC 210.20(A) / 215.3 — 125% of the continuous load and 100% of the rest',
      conductorRule: `NEC Table ${conductor.ampacityTable} — ${conductor.insulationTempRating}C insulation data with NEC 110.14(C) ${conductor.terminalTempRating}C terminal cap (Table 310.16)`,
      adjustmentRule: conductor.deratingFactor < 1 && continuousPart > 0 ? 'NEC 210.19(A)(1) / 215.2(A)(1) — 125% of the continuous load before ambient and bundling factors, 100% of it after' : null,
      terminalRule: `NEC 110.14(C) — conductor ampacity limited by ${conductor.terminalTempRating}C equipment termination rating`,
      ambientRule: ambientTempC !== 30 ? `NEC 310.15(B)(1)(a) — ambient ${ambientTempC}°C correction factor ${ambientTempFactor(ambientTempC, conductor.insulationTempRating).toFixed(2)}` : null,
      bundlingRule: bundledConductors > 3 && !isSingleConductorTray(installationType) ? `NEC 310.15(C)(1) — ${bundledConductors} conductors bundling factor ${bundlingFactor(bundledConductors).toFixed(2)}` : null,
      trayRule: trayRuleText(installationType, conductor?.size),
      ocpdRule: 'NEC 240.4(B) / 240.6(A) — standard OCPD at or above required load ampacity',
      smallConductorRule: 'NEC 240.4(D) — #14 Cu max 15A, #12 Cu max 20A, #10 Cu max 30A; #12 Al max 15A, #10 Al max 25A',
    }
  };
}

// ---------------------------------------------------------------------------
// Motor branch circuit sizing — NEC 430
// ---------------------------------------------------------------------------

/**
 * Size a motor branch circuit per NEC 430 (conductor + OCPD + starter overload relay).
 *
 * Rules applied:
 *   - Branch circuit conductor: 125% of motor FLC (NEC 430.22)
 *   - Branch circuit OCPD (inverse time breaker): 250% of FLC, next standard size
 *     (NEC 430.52, Table 430.52 — standard AC squirrel cage motor)
 *   - Overload relay (thermal protection): 125% of the nameplate full-load current for
 *     motors marked with a service factor of 1.15 or more or a temperature rise of 40 C or
 *     less, 115% for all other motors (NEC 430.32(A)(1)). NEC 430.6(A)(2) sizes overloads
 *     from the nameplate current; table FLC is used only when no nameplate value is given.
 *   - Ambient temperature and bundling correction factors applied when provided
 *     (NEC 310.15(B)(1)(a) and 310.15(C)(1))
 *
 * @param {object} params
 * @param {number} params.hp                     Motor nameplate HP
 * @param {number} params.voltage                System voltage (V)
 * @param {'3ph'|'1ph'} [params.phase]           Motor phase. Default '3ph'
 * @param {'copper'|'aluminum'} [params.material]  Default 'copper'
 * @param {60|75|90} [params.tempRating]         Conductor insulation temperature rating (°C). Default 75
 * @param {boolean} [params.highSF]              True if service factor ≥ 1.15 or rise ≤ 40 C. Default: true
 * @param {number|null} [params.nameplateFla]    Motor nameplate full-load amps for the overload (NEC 430.6(A)(2))
 * @param {number} [params.ambientTempC]         Ambient temperature in °C. Default: 30
 * @param {number} [params.bundledConductors]    Number of current-carrying conductors in raceway. Default: 1
 * @param {InstallationType|string} [params.installationType]  Default: 'conduit'
 * @param {number|string|null} [params.terminalTempRating]  Equipment termination rating for NEC 110.14(C); blank means not stated
 * @param {number|null} [params.equipmentRatedAmps]   Equipment rating the conductor must also serve
 * @returns {object} Motor branch circuit sizing
 */
export function sizeMotorBranch(params) {
  const {
    hp,
    voltage,
    phase = '3ph',
    material = 'copper',
    tempRating = 75,
    highSF = true,
    nameplateFla = null,
    ambientTempC = 30,
    bundledConductors = 1,
    installationType = 'conduit',
    terminalTempRating = null,
    equipmentRatedAmps = null,
  } = params;

  requirePositive(hp, 'Motor HP');
  requirePositive(voltage, 'Voltage');

  const flc = phase === '1ph' ? motorFLC1Ph(hp, voltage) : motorFLC3Ph(hp, voltage);
  if (flc === null) {
    return { error: motorFlcUnavailableReason(hp, voltage, phase) };
  }

  // Branch circuit conductor: 125% of FLC (NEC 430.22)
  const conductorRequired = flc * 1.25;

  // Branch circuit OCPD: 250% for inverse time breaker (NEC 430.52, Table 430.52)
  // If 250% doesn't correspond to a standard size, next standard size above is allowed
  // per NEC 430.52(C)(1)
  const ocpdRequired = flc * 2.5;
  const ocpd = nextStandardOcpd(ocpdRequired);
  // The breaker is oversized for starting, so the conductor current, not the breaker
  // rating, decides whether this counts as a circuit over 100 A for NEC 110.14(C)(1).
  const appliedTerminalTempRating = terminalTempRating == null || terminalTempRating === ''
    ? inferTerminalTempRating({ requiredOcpd: conductorRequired, equipmentRatedAmps })
    : terminalTempRating;
  // NEC 430.22 asks for an ampacity of 125% of the FLC, so the 125% is kept after the
  // ambient and bundling factors. The OCPD does not set the size: Table 240.4(G)
  // sends motor circuits to Article 430.
  const conductor = selectConductorSize(conductorRequired, material, tempRating, {
    ambientTempC,
    bundledConductors,
    installationType,
    terminalTempRating: appliedTerminalTempRating,
  });

  // Overload relay (NEC 430.32(A)(1)): 125% for a service factor of 1.15 or more or a
  // marked rise of 40 C or less, 115% for every other motor. NEC 430.6(A)(2) bases the
  // overload on the nameplate current, so table FLC is only the fallback.
  const overloadPercent = highSF ? 1.25 : 1.15;
  const nameplate = Number(nameplateFla);
  const hasNameplate = nameplateFla !== null && Number.isFinite(nameplate) && nameplate > 0;
  const overloadBasisAmps = hasNameplate ? nameplate : flc;
  const overloadBasis = hasNameplate ? 'nameplate' : 'table';
  const overloadSetpoint = overloadBasisAmps * overloadPercent;

  const derating = conductor ? conductor.deratingFactor : 1;

  return {
    hp,
    voltage,
    phase,
    flc: Math.round(flc * 10) / 10,
    // Branch circuit conductor
    conductorRequired: Math.round(conductorRequired * 100) / 100,
    conductorSize: conductor ? conductor.size : null,
    conductorAmpacity: conductor ? conductor.ampacity : null,
    tableAmpacity: conductor ? conductor.tableAmpacity : null,
    terminalAmpacity: conductor ? conductor.terminalAmpacity : null,
    terminalTempRating: conductor ? conductor.terminalTempRating : appliedTerminalTempRating,
    insulationTempRating: conductor ? conductor.insulationTempRating : tempRating,
    installedAmpacity: conductor ? Math.round(conductor.installedAmpacity * 10) / 10 : null,
    deratingFactor: derating,
    ambientTempC,
    bundledConductors,
    installationType,
    material,
    // Branch circuit OCPD (inverse time breaker)
    ocpdRequired: Math.round(ocpdRequired * 100) / 100,
    ocpdRating: ocpd,
    ocpdType: 'Inverse time breaker',
    // Overload relay
    overloadSetpoint: Math.round(overloadSetpoint * 10) / 10,
    overloadPercent: Math.round(overloadPercent * 100),
    overloadBasisAmps: Math.round(overloadBasisAmps * 10) / 10,
    overloadBasis,
    nec: {
      flcSource: phase === '1ph' ? 'NEC Table 430.248' : 'NEC Table 430.250',
      conductorRule: `NEC 430.22 — 125% of motor FLC; NEC 110.14(C) ${appliedTerminalTempRating}C terminal cap`,
      terminalRule: `NEC 110.14(C) — conductor ampacity limited by ${appliedTerminalTempRating}C equipment termination rating`,
      ambientRule: ambientTempC !== 30 ? `NEC 310.15(B)(1)(a) — ambient ${ambientTempC}°C correction factor ${ambientTempFactor(ambientTempC, tempRating).toFixed(2)}` : null,
      bundlingRule: bundledConductors > 3 && !isSingleConductorTray(installationType) ? `NEC 310.15(C)(1) — ${bundledConductors} conductors bundling factor ${bundlingFactor(bundledConductors).toFixed(2)}` : null,
      trayRule: trayRuleText(installationType, conductor?.size),
      ocpdRule: 'NEC 430.52, Table 430.52 — 250% FLC (inverse time breaker)',
      overloadRule: overloadBasis === 'nameplate'
        ? `NEC 430.32(A)(1) — ${Math.round(overloadPercent * 100)}% of nameplate FLA (NEC 430.6(A)(2))`
        : `NEC 430.32(A)(1) — ${Math.round(overloadPercent * 100)}% of table FLC; enter the nameplate FLA per NEC 430.6(A)(2)`,
    }
  };
}

// ---------------------------------------------------------------------------
// Transformer sizing and protection — NEC 450
// ---------------------------------------------------------------------------

const MAX_SECONDARY_SETS = 16;
const MAX_SECONDARY_OPTIONS = 4;

/**
 * Copper secondary conductors that reach the device rating, fewest sets first.
 * @param {number} ocpd
 * @param {number|string} terminalTempRating
 */
function transformerSecondaryOptions(ocpd, terminalTempRating) {
  /** @type {Array<{ sets: number, conductor: NonNullable<ReturnType<typeof selectConductorSize>> }>} */
  const options = [];
  for (let sets = 1; sets <= MAX_SECONDARY_SETS && options.length < MAX_SECONDARY_OPTIONS; sets++) {
    const conductor = selectConductorSize(ocpd / sets, 'copper', 75, {
      terminalTempRating,
      requiredOcpd: ocpd,
      parallelSets: sets,
      allowNextSizeUp: false,
      minimumSize: sets > 1 ? '1/0 AWG' : null,
    });
    if (!conductor) continue;
    // More sets of a size that already works add nothing.
    if (options.some(option => option.sets > 1 && option.conductor.size === conductor.size)) break;
    options.push({ sets, conductor });
  }
  // A single conductor below 1/0 AWG has no parallel alternative worth offering.
  return options[0]?.sets === 1 && !meetsParallelRequirement(options[0].conductor.size) ? options.slice(0, 1) : options;
}

/**
 * NEC Table 450.3(A), any location, circuit breakers and fuses, in percent of the rated current. Note 1 allows the next
 * higher standard rating. A secondary of 1000 V or less takes 125% at either impedance. In supervised locations
 * the table allows more on the secondary (250%), which is not used here.
 * Copies of the table: https://www.lornmac.com/highVoltageTransformers.html and
 * https://electrical-engineering-portal.com/overcurrent-protection-transformer-nec-450-3
 */
const TABLE_450_3_A = [
  { maxImpedancePct: 6, range: 'not more than 6%', primaryBreaker: 6, primaryFuse: 3, secondaryBreaker: 3, secondaryFuse: 2.5 },
  { maxImpedancePct: 10, range: 'more than 6% and not more than 10%', primaryBreaker: 4, primaryFuse: 3, secondaryBreaker: 2.5, secondaryFuse: 2.25 },
];
// NEC 240.6(A) lists 1, 3, 6 and 10 A for fuses only.
const SMALL_FUSE_RATINGS = [1, 3, 6, 10];

/** @param {unknown} value */
const positiveNumberOrNull = value => {
  const number = Number.parseFloat(String(value ?? ''));
  return Number.isFinite(number) && number > 0 ? number : null;
};

/** Primary or secondary device of 1000 V or less by NEC Table 450.3(B): Note 1 allows the next size up at 9 A or more only. */
function table450_3B(ratedAmps) {
  const percent = ratedAmps >= 9 ? 125 : ratedAmps >= 2 ? 167 : 300;
  const required = ratedAmps * percent / 100;
  const rating = percent === 125
    ? nextStandardOcpd(required)
    : [...SMALL_FUSE_RATINGS, ...STANDARD_OCPD_RATINGS].filter(size => size <= required + 1e-9).pop() ?? null;
  return { percent, required, rating };
}

/**
 * Size a transformer and its overcurrent protection per NEC 450.3.
 *
 * Rules applied:
 *   - Primary of 1000 V or less: 125% of the rated current, next standard size up; below 9 A 167%, which is a hard
 *     limit (NEC 450.3(B), Table 450.3(B))
 *   - Primary above 1000 V: Table 450.3(A) for any location with a circuit breaker. The impedance decides between
 *     600% and 400%; with none given the lower holds
 *   - Secondary OCPD: 125% of secondary rated current (both tables, 1000 V or less)
 *   - Secondary conductors: ampacity not less than the secondary OCPD rating. NEC 240.21(C)
 *     does not allow the 240.4(B) next-size-up step for transformer secondary conductors:
 *     https://www.ecmweb.com/national-electrical-code/code-basics/article/20892739/transformer-secondary-conductors
 *   - Transformer kVA: next standard size above required load kVA
 *
 * @param {object} params
 * @param {number} params.loadKva         Required transformer load (kVA)
 * @param {number} params.primaryVoltage  Primary voltage (V)
 * @param {number} params.secondaryVoltage Secondary voltage (V)
 * @param {'3ph'|'1ph'|number|string} [params.phase]   Default '3ph'; 1 or 2 phases size as '1ph'
 * @param {number|string|null} [params.secondaryTerminalTempRating]  Secondary equipment termination rating; blank means not stated
 * @param {number|null} [params.secondaryEquipmentRatedAmps]   Secondary equipment rating
 * @param {number|null} [params.impedancePct]   Nameplate impedance (%), for a primary above 1000 V; blank means not known
 * @returns {object} Transformer sizing results
 */
export function sizeTransformer(params) {
  const {
    loadKva,
    primaryVoltage,
    secondaryVoltage,
    phase: phaseInput = '3ph',
    secondaryTerminalTempRating = null,
    secondaryEquipmentRatedAmps = null,
    impedancePct = null,
  } = params;

  requirePositive(loadKva, 'Load kVA');
  requirePositive(primaryVoltage, 'Primary voltage');
  requirePositive(secondaryVoltage, 'Secondary voltage');
  const phase = currentPhaseBasis(phaseInput);

  const xfmrKva = nextStandardXfmrKva(loadKva, phase);
  if (xfmrKva === null) {
    const series = STANDARD_XFMR_KVA[phase] || STANDARD_XFMR_KVA['3ph'];
    throw new Error(`Load of ${loadKva} kVA exceeds the largest standard ${phase === '1ph' ? 'single-phase' : 'three-phase'} transformer (${series[series.length - 1]} kVA); size it from manufacturer data`);
  }
  const sqrtPhase = phase === '3ph' ? Math.sqrt(3) : 1;

  const primaryRatedAmps = (xfmrKva * 1000) / (sqrtPhase * primaryVoltage);
  const secondaryRatedAmps = (xfmrKva * 1000) / (sqrtPhase * secondaryVoltage);

  const impedance = positiveNumberOrNull(impedancePct);
  const mediumVoltage = primaryVoltage > 1000;
  // With no impedance the second row holds for both: a device within it is allowed at 6% or less too.
  const limits = mediumVoltage ? (impedance === null ? TABLE_450_3_A[1] : TABLE_450_3_A.find(item => impedance <= item.maxImpedancePct)) : null;
  const beyondTable = mediumVoltage && !limits;
  const mediumVoltageSecondary = mediumVoltage && secondaryVoltage > 1000;
  /** One side of a transformer above 1000 V. Note 1 of the table allows the next higher standard rating. */
  const byTableA = (ratedAmps, factor) => ({ percent: Math.round(factor * 100), required: ratedAmps * factor, rating: nextStandardOcpd(ratedAmps * factor) });
  const NOT_COVERED = { percent: null, required: null, rating: null };

  const primary = !mediumVoltage ? table450_3B(primaryRatedAmps)
    : limits ? byTableA(primaryRatedAmps, limits.primaryBreaker) : NOT_COVERED;
  const primaryFuse = limits ? byTableA(primaryRatedAmps, limits.primaryFuse) : null;
  // The same percentages with a primary device of 1000 V or less: 125%, or 167% below 9 A.
  const secondary = beyondTable ? NOT_COVERED
    : mediumVoltageSecondary && limits ? byTableA(secondaryRatedAmps, limits.secondaryBreaker)
      : mediumVoltage ? byTableA(secondaryRatedAmps, 1.25) : table450_3B(secondaryRatedAmps);
  const primaryOcpdRequired = primary.required;
  const primaryOcpd = primary.rating;
  const secondaryOcpdRequired = secondary.required;
  const secondaryOcpd = secondary.rating;
  const round1 = value => (value === null ? null : Math.round(value * 10) / 10);
  const appliedSecondaryTerminalTempRating = secondaryTerminalTempRating == null || secondaryTerminalTempRating === ''
    ? inferTerminalTempRating({ requiredOcpd: secondaryOcpd ?? secondaryOcpdRequired ?? secondaryRatedAmps * 1.25, equipmentRatedAmps: secondaryEquipmentRatedAmps })
    : secondaryTerminalTempRating;

  // Table 310.16 covers cables up to 2000 V, so the conductors of a higher secondary are not sized here.
  const secondaryOptions = secondaryOcpd === null || mediumVoltageSecondary
    ? []
    : transformerSecondaryOptions(secondaryOcpd, appliedSecondaryTerminalTempRating);
  const secondaryConductor = secondaryOptions[0]?.conductor ?? null;

  return {
    loadKva,
    xfmrKva,
    phase,
    primaryVoltage,
    secondaryVoltage,
    primaryRatedAmps: Math.round(primaryRatedAmps * 10) / 10,
    primaryOcpdRequired: round1(primaryOcpdRequired),
    primaryOcpdRating: primaryOcpd,
    primaryOcpdFactor: primary.percent === null ? null : `${primary.percent}%`,
    primaryFuseRating: primaryFuse?.rating ?? null,
    primaryFuseFactor: primaryFuse ? `${primaryFuse.percent}%` : null,
    protectionTable: mediumVoltage ? '450.3(A)' : '450.3(B)',
    impedancePct: impedance,
    impedanceAssumed: mediumVoltage && impedance === null,
    mediumVoltageSecondary,
    secondaryRatedAmps: Math.round(secondaryRatedAmps * 10) / 10,
    secondaryOcpdRequired: round1(secondaryOcpdRequired),
    secondaryOcpdRating: secondaryOcpd,
    secondaryOcpdFactor: secondary.percent === null ? null : `${secondary.percent}%`,
    secondaryConductorSize: secondaryConductor ? secondaryConductor.size : null,
    secondaryConductorSets: secondaryConductor ? secondaryOptions[0].sets : null,
    secondaryConductorOptions: secondaryOptions.map(({ sets, conductor }) => ({
      sets, size: conductor.size, ampacity: conductor.installedAmpacity, totalAmpacity: conductor.installedAmpacity * sets,
    })),
    secondaryConductorAmpacity: secondaryConductor ? secondaryConductor.ampacity : null,
    secondaryTableAmpacity: secondaryConductor ? secondaryConductor.tableAmpacity : null,
    secondaryTerminalAmpacity: secondaryConductor ? secondaryConductor.terminalAmpacity : null,
    secondaryTerminalTempRating: secondaryConductor ? secondaryConductor.terminalTempRating : appliedSecondaryTerminalTempRating,
    nec: {
      xfmrSizing: 'Next NEMA standard kVA (phase-specific) ≥ required load kVA',
      primaryRule: beyondTable
        ? `NEC Table 450.3(A) has no limits for an impedance above 10% (${impedance}%), so the devices are not sized`
        : limits
          ? `NEC 450.3(A), Table 450.3(A), any location — circuit breaker up to ${primary.percent}% of primary rated current, fuse up to ${primaryFuse?.percent}% (${primaryFuse?.rating} A), ${impedance === null ? 'the limits for an impedance of more than 6% and up to 10%, because none is entered' : `for an impedance of ${limits.range}`}. These are the largest devices allowed, with a secondary device as below`
          : `NEC 450.3(B), Table 450.3(B) — ${primary.percent}% of primary rated current${primary.percent === 125 ? '' : ', next lower standard rating'}`,
      secondaryRule: beyondTable ? null : `NEC ${mediumVoltage ? '450.3(A), Table 450.3(A)' : '450.3(B), Table 450.3(B)'} — ${secondary.percent}% of secondary rated current${mediumVoltage ? ' (any location)' : ''}`,
      conductorRule: secondaryConductor
        ? `NEC 240.21(C) — secondary conductor ampacity at least the ${secondaryOcpd} A secondary device; the 240.4(B) next-size-up rule does not apply. NEC Table 310.16 with NEC 110.14(C) ${appliedSecondaryTerminalTempRating}C terminal cap`
        : beyondTable ? 'Secondary conductors not sized, because their device is not sized'
          : mediumVoltageSecondary ? 'Secondary conductors not sized: they need medium-voltage cable, and NEC Table 310.16 covers up to 2000 V'
            : 'Secondary conductors not sized: the secondary current is above the largest standard device rating (6000 A). Use busway or several secondary mains',
      lengthRule: 'NEC 240.21(C)(2) to (6) — check the secondary conductor length limit (10 ft, 25 ft or outdoor) and the primary-device ratio for the installation',
    }
  };
}

// ---------------------------------------------------------------------------
// Convenience: size from kW/kVAR load instead of amps
// ---------------------------------------------------------------------------

/**
 * Convert a kW/PF load to current and call sizeFeeder.
 *
 * @param {object} params
 * @param {number} params.kw              Real power (kW)
 * @param {number} [params.pf]            Power factor (0–1). Default 0.85
 * @param {number} params.voltage         Line-to-line voltage (V)
 * @param {'3ph'|'1ph'|number|string} [params.phase]   Default '3ph'; 1 or 2 phases (line to line) size as '1ph'
 * @param {boolean} [params.continuous]   Default: true
 * @param {number|null} [params.continuousKw]  The part of the kW that is continuous; blank means all of it
 * @param {'copper'|'aluminum'} [params.material]
 * @param {60|75|90} [params.tempRating]
 * @returns {object}
 */
export function sizeFeederFromKw(params) {
  const {
    kw,
    pf = 0.85,
    voltage,
    phase: phaseInput = '3ph',
    continuousKw = null,
    ...rest
  } = params;
  // A two-phase (line-to-line) load is single phase: I = P / (V · pf).
  const phase = currentPhaseBasis(phaseInput);

  requirePositive(kw, 'Load kW');
  if (!Number.isFinite(pf) || pf <= 0 || pf > 1) throw new Error('Power factor must be a number between 0 and 1');
  requirePositive(voltage, 'Voltage');

  const sqrtPhase = phase === '3ph' ? Math.sqrt(3) : 1;
  const loadAmps = (kw * 1000) / (sqrtPhase * voltage * pf);

  const continuousAmps = continuousKw == null ? null : loadAmps * continuousKw / kw;

  return {
    ...sizeFeeder({ loadAmps, continuousAmps, ...rest }),
    kw,
    pf,
    voltage,
    phase,
    loadAmps: Math.round(loadAmps * 10) / 10,
  };
}
