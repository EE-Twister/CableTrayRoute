/**
 * Embodied Carbon / Sustainability Footprint — Gap #85
 *
 * Calculates cradle-to-gate embodied CO₂e (Scope 3) from project BOM and
 * capitalised operating CO₂e (Scope 2) from annual I²R losses over the
 * project lifetime.
 *
 * Factor sources / methodology:
 *   Cable: the mass of the conductor times a published factor for the metal.
 *   Other embodied factors: representative industry EPD averages per IEC/EN 15804
 *     (cradle-to-gate, A1–A3).  Values represent typical mid-range for common
 *     cable, tray, conduit, and electrical equipment types.  Item-level
 *     co2eKgPerUnit overrides take precedence when present.
 *   Operating losses: P_loss [kW] × 8 760 h/yr × gridFactor [kg CO₂e/kWh]
 *     × projectLifeYears, summed across all conductors whose losses are known.
 *   Grid emission factors: EPA eGRID2023 Revision 2 total-output CO₂e rates
 *     for the United States and its eGRID subregions. International screening
 *     factors are retained for legacy projects and are clearly identified.
 *
 * Final designs must be verified against manufacturer-specific EPDs and the
 * project-specific grid emission factor before use in formal sustainability
 * reports or LEED / BREEAM submittals.
 */

import { conductorAreaMm2, standardConductorSize } from './cableScheduleFields.mjs';

// ---------------------------------------------------------------------------
// Grid emission factors (kg CO₂e per kWh of electricity consumed)
// ---------------------------------------------------------------------------

/**
 * EPA eGRID2023 Revision 2 total-output CO₂e rates are published in lb/MWh.
 * Values below are converted with 1 lb = 0.45359237 kg and 1 MWh = 1,000 kWh.
 *
 * @type {Record<string, Object>}
 */
const EGRID_SUMMARY_URL = 'https://www.epa.gov/egrid/summary-data';

function egridFactor(label, originalValue, geography) {
  return Object.freeze({
    label,
    kgPerKwh: Number((originalValue * 0.00045359237).toFixed(6)),
    source: 'EPA eGRID2023 Revision 2',
    sourceYear: 2023,
    release: 'Revision 2 — June 12, 2025',
    url: EGRID_SUMMARY_URL,
    geography,
    methodology: 'Total output CO₂e emission rate',
    originalValue,
    originalUnit: 'lb CO₂e/MWh',
    quality: 'published',
  });
}

export const GRID_EMISSION_FACTORS = {
  us:   egridFactor('United States — national average', 770.884, 'United States'),
  AKGD: egridFactor('AKGD — ASCC Alaska Grid', 905.109, 'EPA eGRID subregion AKGD'),
  AKMS: egridFactor('AKMS — ASCC Miscellaneous', 522.400, 'EPA eGRID subregion AKMS'),
  AZNM: egridFactor('AZNM — WECC Southwest', 706.189, 'EPA eGRID subregion AZNM'),
  CAMX: egridFactor('CAMX — WECC California', 429.983, 'EPA eGRID subregion CAMX'),
  ERCT: egridFactor('ERCT — ERCOT All', 736.629, 'EPA eGRID subregion ERCT'),
  FRCC: egridFactor('FRCC — Florida', 784.785, 'EPA eGRID subregion FRCC'),
  HIMS: egridFactor('HIMS — HICC Miscellaneous', 1133.294, 'EPA eGRID subregion HIMS'),
  HIOA: egridFactor('HIOA — HICC Oahu', 1498.947, 'EPA eGRID subregion HIOA'),
  MROE: egridFactor('MROE — MRO East', 1404.963, 'EPA eGRID subregion MROE'),
  MROW: egridFactor('MROW — MRO West', 926.552, 'EPA eGRID subregion MROW'),
  NEWE: egridFactor('NEWE — NPCC New England', 543.178, 'EPA eGRID subregion NEWE'),
  NWPP: egridFactor('NWPP — WECC Northwest', 635.267, 'EPA eGRID subregion NWPP'),
  NYCW: egridFactor('NYCW — NYC / Westchester', 865.744, 'EPA eGRID subregion NYCW'),
  NYLI: egridFactor('NYLI — Long Island', 1189.333, 'EPA eGRID subregion NYLI'),
  NYUP: egridFactor('NYUP — Upstate New York', 242.776, 'EPA eGRID subregion NYUP'),
  PRMS: egridFactor('PRMS — Puerto Rico Miscellaneous', 1548.530, 'EPA eGRID subregion PRMS'),
  RFCE: egridFactor('RFCE — RFC East', 599.170, 'EPA eGRID subregion RFCE'),
  RFCM: egridFactor('RFCM — RFC Michigan', 975.978, 'EPA eGRID subregion RFCM'),
  RFCW: egridFactor('RFCW — RFC West', 916.054, 'EPA eGRID subregion RFCW'),
  RMPA: egridFactor('RMPA — WECC Rockies', 1042.539, 'EPA eGRID subregion RMPA'),
  SPNO: egridFactor('SPNO — SPP North', 867.740, 'EPA eGRID subregion SPNO'),
  SPSO: egridFactor('SPSO — SPP South', 875.567, 'EPA eGRID subregion SPSO'),
  SRMV: egridFactor('SRMV — SERC Mississippi Valley', 741.741, 'EPA eGRID subregion SRMV'),
  SRMW: egridFactor('SRMW — SERC Midwest', 1248.582, 'EPA eGRID subregion SRMW'),
  SRSO: egridFactor('SRSO — SERC South', 846.007, 'EPA eGRID subregion SRSO'),
  SRTV: egridFactor('SRTV — SERC Tennessee Valley', 903.306, 'EPA eGRID subregion SRTV'),
  SRVC: egridFactor('SRVC — SERC Virginia / Carolina', 596.326, 'EPA eGRID subregion SRVC'),
  eu: {
    label: 'European Union — legacy screening factor',
    kgPerKwh: 0.233,
    source: 'IEA 2023 legacy project factor',
    sourceYear: 2023,
    geography: 'European Union',
    methodology: 'Legacy screening value — verify before formal reporting',
    quality: 'legacy-screening',
  },
  uk: {
    label: 'United Kingdom — legacy screening factor',
    kgPerKwh: 0.207,
    source: 'DESNZ 2023 legacy project factor',
    sourceYear: 2023,
    geography: 'United Kingdom',
    methodology: 'Legacy screening value — verify before formal reporting',
    quality: 'legacy-screening',
  },
  ca: {
    label: 'Canada — legacy screening factor',
    kgPerKwh: 0.130,
    source: 'NRCAN 2022 legacy project factor',
    sourceYear: 2022,
    geography: 'Canada',
    methodology: 'Legacy screening value — verify before formal reporting',
    quality: 'legacy-screening',
  },
  au: {
    label: 'Australia NEM — legacy screening factor',
    kgPerKwh: 0.510,
    source: 'DCCEEW 2023 legacy project factor',
    sourceYear: 2023,
    geography: 'Australia NEM',
    methodology: 'Legacy screening value — verify before formal reporting',
    quality: 'legacy-screening',
  },
  cn: {
    label: 'China — legacy screening factor',
    kgPerKwh: 0.581,
    source: 'IEA 2023 legacy project factor',
    sourceYear: 2023,
    geography: 'China',
    methodology: 'Legacy screening value — verify before formal reporting',
    quality: 'legacy-screening',
  },
  custom: {
    label: 'Custom / project-specific',
    kgPerKwh: 0.400,
    source: 'User-defined',
    geography: 'User-defined',
    methodology: 'User-supplied factor',
    quality: 'user-supplied',
  },
};

// ---------------------------------------------------------------------------
// Embodied CO₂e factor library (A1–A3 cradle-to-gate)
// ---------------------------------------------------------------------------

/**
 * Published cradle-to-gate CO₂e of conductor metal and its density. Cathode and ingot only: drawing and stranding are
 * not in it.
 *   Copper cathode, world average, 2019 data: 3,965 kg CO₂e per tonne (International Copper Association, table 4)
 *     https://internationalcopper.org/wp-content/uploads/2023/05/ICA-LCI-GlobalSummary-202305-F.pdf
 *   Primary aluminum ingot, North America, 2016 data: 8,510 kg CO₂e per tonne (Aluminum Association EPD 102.1)
 *     https://www.aluminum.org/sites/default/files/2022-10/102.1_EPD_AA_Primary_Ingot.pdf
 *     The world average is 14.8 kg/kg (2023): https://international-aluminium.org/landing/aluminium-carbon-footprint-faqs/
 */
export const CONDUCTOR_METAL = Object.freeze({
  Cu: Object.freeze({ kgCO2ePerKg: 3.965, densityKgPerM3: 8890 }),
  Al: Object.freeze({ kgCO2ePerKg: 8.51, densityKgPerM3: 2703 }),
});

/**
 * kg CO₂e for a metre of one conductor: its area times the density times the factor above. 240 mm² of copper is
 * 2.13 kg/m, so 8.46 kg CO₂e/m. Insulation, sheath, screen and armor are not in it, so it is a lower bound. Declarations
 * for whole cables read 17.0 and 23.4 kg/m at 240 mm²:
 *   https://materials.oneclicklca.com/en/material/power-cable-with-copper-conductor-and-xlpe-insulation/688d0b0555a7de15631eb3e4
 *   https://www.aenor.com/documents/d/guest/globalepd-en-50693-042-bruno-baldassari-n1vv-k-unipolar
 * @param {number} areaMm2 @param {'Cu'|'Al'} material
 */
function conductorKgPerM(areaMm2, material) {
  const { kgCO2ePerKg, densityKgPerM3 } = CONDUCTOR_METAL[material];
  return Number(((areaMm2 / 1e6) * densityKgPerM3 * kgCO2ePerKg).toFixed(3));
}

const CABLE_BANDS_MM2 = [2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300, 400, 500, 630];
/** In the smallest cables the insulation weighs more than the metal, so these keep the earlier figures, which are higher. */
const SMALL_CABLES = { 2.5: { Cu: 0.110, Al: 0.065 }, 4: { Cu: 0.155 } };

/**
 * Cable embodied CO₂e in kg per metre of conductor, by conductor area (mm²). A size between two bands takes the larger.
 *
 * AWG to mm² approximate equivalents used for lookup:
 *   14 AWG ≈ 2.5 mm²  | 12 AWG ≈ 4 mm²   | 10 AWG ≈ 6 mm²
 *    8 AWG ≈ 10 mm²   |  6 AWG ≈ 16 mm²  |  4 AWG ≈ 25 mm²
 *    2 AWG ≈ 35 mm²   |  1 AWG ≈ 50 mm²  | 1/0 ≈ 55 mm²
 *   2/0 ≈ 70 mm²      | 3/0 ≈ 95 mm²     | 4/0 ≈ 120 mm²
 *  250 kcmil ≈ 127 mm² | 350 kcmil ≈ 177 mm² | 500 kcmil ≈ 253 mm²
 */
export const CABLE_CO2E = Object.freeze(Object.fromEntries(CABLE_BANDS_MM2.map(area => [area, {
  Cu: conductorKgPerM(area, 'Cu'), Al: conductorKgPerM(area, 'Al'), ...SMALL_CABLES[area],
}])));

/**
 * AWG size label → nearest mm² band for CO₂e lookup.
 */
export const AWG_TO_MM2 = Object.freeze({
  '14 AWG': 2.5,  '12 AWG': 4,    '10 AWG': 6,
  '8 AWG':  10,   '6 AWG':  16,   '4 AWG':  25,
  '2 AWG':  35,   '1 AWG':  50,   '1/0':    55,
  '1/0 AWG': 55,  '2/0':    70,   '2/0 AWG': 70,
  '3/0':    95,   '3/0 AWG': 95,  '4/0':    120,  '4/0 AWG': 120,
  '250 kcmil': 127, '300 kcmil': 152, '350 kcmil': 177,
  '400 kcmil': 203, '500 kcmil': 253, '600 kcmil': 304,
  '750 kcmil': 380,
});

/**
 * Cable tray embodied CO₂e in kg CO₂e per metre run.
 *
 * Steel values from Niedax, OBO, and B-Line EPDs (galvanised carbon steel).
 * Aluminium values are approximately 1.8× steel by mass, but Al production
 * is more energy-intensive — net ratio ~1.4× per metre for same load class.
 * FRP values from Enduro / Fibre-Glass Systems EPD ranges.
 *
 * Keyed by nominal tray width in inches.
 */
export const TRAY_CO2E = Object.freeze({
  //  width_in: { steel: kg/m, aluminum: kg/m, frp: kg/m }
  6:  { steel: 2.8,  aluminum: 3.2,  frp: 1.6 },
  9:  { steel: 3.4,  aluminum: 3.9,  frp: 1.9 },
  12: { steel: 4.1,  aluminum: 4.7,  frp: 2.3 },
  18: { steel: 5.6,  aluminum: 6.4,  frp: 3.2 },
  24: { steel: 7.2,  aluminum: 8.2,  frp: 4.0 },
  30: { steel: 8.8,  aluminum: 10.0, frp: 4.9 },
  36: { steel: 10.4, aluminum: 11.8, frp: 5.8 },
});

/**
 * Conduit embodied CO₂e in kg CO₂e per metre.
 *
 * Steel conduit: based on Atkore / ABB Thomas & Betts EPD typical values
 * (galvanised EMT, IMC, RGS).  PVC: based on Charlotte Pipe EPDs.
 *
 * Keyed by NEC trade size (in).
 */
export const CONDUIT_CO2E = Object.freeze({
  //  trade_size: { emt: kg/m, imc: kg/m, rgs: kg/m, pvc: kg/m }
  0.5:  { emt: 0.65,  imc: 0.95,  rgs: 1.20, pvc: 0.18 },
  0.75: { emt: 0.90,  imc: 1.30,  rgs: 1.65, pvc: 0.24 },
  1:    { emt: 1.20,  imc: 1.75,  rgs: 2.20, pvc: 0.31 },
  1.25: { emt: 1.55,  imc: 2.25,  rgs: 2.85, pvc: 0.40 },
  1.5:  { emt: 1.90,  imc: 2.70,  rgs: 3.40, pvc: 0.49 },
  2:    { emt: 2.55,  imc: 3.60,  rgs: 4.55, pvc: 0.65 },
  2.5:  { emt: 3.20,  imc: 4.55,  rgs: 5.75, pvc: 0.82 },
  3:    { emt: 3.90,  imc: 5.50,  rgs: 6.95, pvc: 0.99 },
  3.5:  { emt: 4.55,  imc: 6.45,  rgs: 8.15, pvc: 1.16 },
  4:    { emt: 5.25,  imc: 7.40,  rgs: 9.35, pvc: 1.33 },
});

/**
 * Equipment embodied CO₂e in kg CO₂e per unit (typical).
 *
 * These are screening-level estimates based on published lifecycle assessment
 * literature (ETH ecoinvent v3.9, Siemens Eco Declaration, ABB EPD ranges).
 * Equipment is highly variable — use item-level co2eKgPerUnit overrides for
 * named equipment when EPD data is available.
 *
 * Keyed by equipment category.
 */
export const EQUIPMENT_CO2E = Object.freeze({
  transformer_dist:    { label: 'Distribution Transformer (< 500 kVA)',   kgPerUnit: 450  },
  transformer_power:   { label: 'Power Transformer (500–5000 kVA)',        kgPerUnit: 2800 },
  transformer_large:   { label: 'Large Transformer (> 5 MVA)',             kgPerUnit: 9500 },
  switchgear_lv:       { label: 'LV Switchgear / MCC (per section)',       kgPerUnit: 380  },
  switchgear_mv:       { label: 'MV Switchgear (per breaker bay)',         kgPerUnit: 850  },
  breaker_lv:          { label: 'LV Circuit Breaker (< 2000 A)',           kgPerUnit: 28   },
  breaker_mv:          { label: 'MV Circuit Breaker',                      kgPerUnit: 120  },
  motor_lt:            { label: 'LV Motor (< 100 hp)',                     kgPerUnit: 180  },
  motor_ht:            { label: 'MV Motor (> 100 hp)',                     kgPerUnit: 650  },
  generator_diesel:    { label: 'Diesel Generator (per kW rated)',         kgPerUnit: 3.5  },
  ups_system:          { label: 'UPS / Battery System (per kWh rated)',    kgPerUnit: 80   },
  vfd:                 { label: 'Variable Frequency Drive (per kW rated)', kgPerUnit: 8    },
  panel_board:         { label: 'Panelboard / Load Center',                kgPerUnit: 95   },
  busway_per_m:        { label: 'Busway / Bus Duct (per metre)',           kgPerUnit: 12   },
  general:             { label: 'General Electrical Equipment',             kgPerUnit: 50   },
});

// ---------------------------------------------------------------------------
// CO₂e lookup helpers
// ---------------------------------------------------------------------------

/**
 * Look up the nearest cable CO₂e factor for a given conductor size and material.
 *
 * @param {string|number} sizeLabel - AWG string (e.g. "4 AWG") or mm² number
 * @param {'Cu'|'Al'} material - conductor material
 * @returns {{ kgPerM: number, mm2Used: number } | null}
 */
export function cableCO2eFactor(sizeLabel, material = 'Cu') {
  let targetMm2 = null;

  if (typeof sizeLabel === 'number') {
    targetMm2 = sizeLabel;
  } else if (typeof sizeLabel === 'string') {
    const awgKey = sizeLabel.trim();
    if (AWG_TO_MM2[awgKey] != null) {
      targetMm2 = AWG_TO_MM2[awgKey];
    } else if (/^\d*\.?\d+\s*(mm(2|²)?)?$/i.test(awgKey)) {
      targetMm2 = parseFloat(awgKey);
    } else {
      // '#4 AWG', '#1/0 AWG', '3 AWG', '1000 kcmil': by the table name, else by conductor area
      targetMm2 = AWG_TO_MM2[standardConductorSize(awgKey)] ?? conductorAreaMm2(awgKey);
    }
  }

  if (targetMm2 == null || targetMm2 <= 0) return null;

  const mat = material === 'Al' ? 'Al' : 'Cu';
  const sizes = Object.keys(CABLE_CO2E).map(Number).sort((a, b) => a - b);

  // Above the largest band the metal is counted by its own area.
  if (targetMm2 > sizes[sizes.length - 1]) return { kgPerM: conductorKgPerM(targetMm2, mat), mm2Used: targetMm2 };

  // Find nearest size (round up to be conservative)
  let mm2Used = sizes[sizes.length - 1];
  for (const s of sizes) {
    if (s >= targetMm2) { mm2Used = s; break; }
  }

  const entry = CABLE_CO2E[mm2Used];
  if (!entry || entry[mat] == null) return null;

  return { kgPerM: entry[mat], mm2Used };
}

/**
 * Look up tray CO₂e factor in kg/m for a given width and material.
 *
 * @param {number} widthIn - nominal tray width in inches
 * @param {'steel'|'aluminum'|'frp'} material
 * @returns {{ kgPerM: number, widthUsed: number } | null}
 */
export function trayCO2eFactor(widthIn, material = 'steel') {
  const widths = Object.keys(TRAY_CO2E).map(Number).sort((a, b) => a - b);
  let widthUsed = widths[widths.length - 1];
  for (const w of widths) {
    if (w >= widthIn) { widthUsed = w; break; }
  }
  const entry = TRAY_CO2E[widthUsed];
  const mat = ['steel', 'aluminum', 'frp'].includes(material) ? material : 'steel';
  if (!entry || entry[mat] == null) return null;
  return { kgPerM: entry[mat], widthUsed };
}

/**
 * Look up conduit CO₂e factor in kg/m for a given trade size and type.
 *
 * @param {number} tradeSizeIn - NEC trade size in inches (0.5 = 1/2")
 * @param {'emt'|'imc'|'rgs'|'pvc'} conduitType
 * @returns {{ kgPerM: number, sizeUsed: number } | null}
 */
export function conduitCO2eFactor(tradeSizeIn, conduitType = 'emt') {
  const sizes = Object.keys(CONDUIT_CO2E).map(Number).sort((a, b) => a - b);
  let sizeUsed = sizes[sizes.length - 1];
  for (const s of sizes) {
    if (s >= tradeSizeIn) { sizeUsed = s; break; }
  }
  const entry = CONDUIT_CO2E[sizeUsed];
  const ct = ['emt', 'imc', 'rgs', 'pvc'].includes(conduitType) ? conduitType : 'emt';
  if (!entry || entry[ct] == null) return null;
  return { kgPerM: entry[ct], sizeUsed };
}

// ---------------------------------------------------------------------------
// Embodied CO₂e — BOM roll-up
// ---------------------------------------------------------------------------

/**
 * @typedef {{
 *   id?: string,
 *   type: 'cable'|'tray'|'conduit'|'equipment',
 *   quantity: number,         // metres for cable/tray/conduit; units for equipment
 *   conductors?: number,      // number of conductors in cable (default 1 per BOM entry)
 *   size?: string|number,     // AWG string or mm² number (for cable)
 *   material?: string,        // conductor material (cable) or tray/conduit material
 *   widthIn?: number,         // tray width in inches
 *   tradeSizeIn?: number,     // conduit trade size
 *   category?: string,        // equipment CO₂e category key
 *   co2eKgPerUnit?: number,   // EPD override — kg CO₂e per metre or per unit
 *   epdSource?: string,
 * }} BomItem
 */

/**
 * @typedef {{
 *   id?: string,
 *   type: string,
 *   quantity: number,
 *   co2eKgPerUnit: number,
 *   subtotalKg: number,
 *   source: 'override'|'library',
 *   factorNote: string,
 * }} CO2eLine
 */

/**
 * Calculate embodied CO₂e for a BOM array.
 *
 * Items with a `co2eKgPerUnit` field use that as the factor (EPD override).
 * Otherwise the built-in library is used.  Items whose size/material/category
 * cannot be resolved are added to `skippedItems[]`.
 *
 * For cable, `quantity` is the cable length in metres and `conductors` is the
 * number of current-carrying conductors.  The factor from CABLE_CO2E already
 * represents a single-conductor metre; multiply by conductors when relevant.
 *
 * @param {BomItem[]} bom
 * @returns {{ lines: CO2eLine[], totalKg: number, skippedItems: Array<{id?:string,reason:string}> }}
 */
export function embodiedCO2e(bom = []) {
  const lines = [];
  const skippedItems = [];

  for (const item of bom) {
    const id = item.id || undefined;
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) {
      skippedItems.push({ id, reason: 'Zero or missing quantity' });
      continue;
    }

    // --- EPD override ---
    if (item.co2eKgPerUnit != null) {
      const factor = Number(item.co2eKgPerUnit);
      if (!isFinite(factor) || factor < 0) {
        skippedItems.push({ id, reason: 'Invalid co2eKgPerUnit override value' });
        continue;
      }
      lines.push({
        id,
        type: item.type || 'unknown',
        quantity: qty,
        co2eKgPerUnit: factor,
        subtotalKg: qty * factor,
        source: 'override',
        sourceQuality: item.epdSource ? 'documented-epd' : 'undocumented-override',
        factorNote: item.epdSource ? `EPD: ${item.epdSource}` : 'EPD override',
      });
      continue;
    }

    // --- Library lookup by type ---
    const type = String(item.type || '').toLowerCase();

    if (type === 'cable') {
      const f = cableCO2eFactor(item.size, item.material);
      if (!f) {
        skippedItems.push({ id, reason: `Cable size/material not found in library: size=${item.size} material=${item.material}` });
        continue;
      }
      const conductors = Math.max(1, Number(item.conductors) || 1);
      const factor = f.kgPerM * conductors;
      lines.push({
        id,
        type: 'cable',
        quantity: qty,
        co2eKgPerUnit: factor,
        subtotalKg: qty * factor,
        source: 'library',
        sourceQuality: 'screening-library',
        factorNote: `${item.material || 'Cu'} ${f.mm2Used} mm² × ${conductors}c, conductor metal only — CABLE_CO2E`,
      });
      continue;
    }

    if (type === 'tray') {
      const f = Number(item.widthIn) > 0 ? trayCO2eFactor(item.widthIn, item.material) : null;
      if (!f) {
        skippedItems.push({ id, reason: `Tray width/material not found: widthIn=${item.widthIn} material=${item.material}` });
        continue;
      }
      lines.push({
        id,
        type: 'tray',
        quantity: qty,
        co2eKgPerUnit: f.kgPerM,
        subtotalKg: qty * f.kgPerM,
        source: 'library',
        sourceQuality: 'screening-library',
        factorNote: `${f.widthUsed}" ${item.material || 'steel'} tray — TRAY_CO2E`,
      });
      continue;
    }

    if (type === 'conduit') {
      const f = Number(item.tradeSizeIn) > 0 ? conduitCO2eFactor(item.tradeSizeIn, item.material) : null;
      if (!f) {
        skippedItems.push({ id, reason: `Conduit size/type not found: tradeSizeIn=${item.tradeSizeIn} material=${item.material}` });
        continue;
      }
      lines.push({
        id,
        type: 'conduit',
        quantity: qty,
        co2eKgPerUnit: f.kgPerM,
        subtotalKg: qty * f.kgPerM,
        source: 'library',
        sourceQuality: 'screening-library',
        factorNote: `${f.sizeUsed}" ${item.material || 'emt'} conduit — CONDUIT_CO2E`,
      });
      continue;
    }

    if (type === 'equipment') {
      const catKey = item.category || 'general';
      const cat = EQUIPMENT_CO2E[catKey];
      if (!cat) {
        skippedItems.push({ id, reason: `Equipment category not found: category=${catKey}` });
        continue;
      }
      lines.push({
        id,
        type: 'equipment',
        quantity: qty,
        co2eKgPerUnit: cat.kgPerUnit,
        subtotalKg: qty * cat.kgPerUnit,
        source: 'library',
        sourceQuality: 'screening-library',
        factorNote: `${cat.label} — EQUIPMENT_CO2E`,
      });
      continue;
    }

    skippedItems.push({ id, reason: `Unknown BOM item type: "${item.type}"` });
  }

  const totalKg = lines.reduce((s, l) => s + l.subtotalKg, 0);
  return { lines, totalKg, skippedItems };
}

// ---------------------------------------------------------------------------
// Operating CO₂e — lifetime energy losses
// ---------------------------------------------------------------------------

/**
 * Calculate operating (Scope 2) CO₂e from annual I²R losses capitalised over
 * the project lifetime.
 *
 * @param {number} lossesKw          - annual average I²R losses in kW
 * @param {number} gridFactorKgPerKwh - grid emission factor (kg CO₂e / kWh)
 * @param {number} projectLifeYears   - project design life (years)
 * @returns {{ annualKwh: number, lifetimeKwh: number, lifetimeKgCO2e: number }}
 */
export function operatingCO2e(lossesKw, gridFactorKgPerKwh, projectLifeYears) {
  const kw   = Math.max(0, Number(lossesKw)             || 0);
  const gf   = Math.max(0, Number(gridFactorKgPerKwh)   || 0);
  const life = Math.max(0, Number(projectLifeYears)      || 0);

  const annualKwh   = kw * 8760;
  const lifetimeKwh = annualKwh * life;
  const lifetimeKgCO2e = lifetimeKwh * gf;

  return { annualKwh, lifetimeKwh, lifetimeKgCO2e };
}

/**
 * Resolve the grid factor and preserve the source basis used for the result.
 *
 * @param {Object} options
 * @returns {{ gridRegion: string, kgPerKwh: number, provenance: Object }}
 */
export function resolveGridFactor(options = {}) {
  const requestedRegion = options.gridRegion || 'us';
  const gridRegion = GRID_EMISSION_FACTORS[requestedRegion] ? requestedRegion : 'us';
  const definition = GRID_EMISSION_FACTORS[gridRegion];
  const hasOverride = options.gridFactorKgPerKwh != null
    && Number.isFinite(Number(options.gridFactorKgPerKwh));
  const kgPerKwh = hasOverride ? Math.max(0, Number(options.gridFactorKgPerKwh)) : definition.kgPerKwh;

  const provenance = hasOverride
    ? {
        label: options.gridFactorLabel || definition.label || 'Custom / project-specific',
        source: options.gridFactorSource || 'User-defined factor',
        sourceDate: options.gridFactorSourceDate || '',
        url: options.gridFactorSourceUrl || '',
        geography: options.gridFactorGeography || definition.geography || 'User-defined',
        methodology: options.gridFactorMethodology || 'User-supplied factor',
        quality: options.gridFactorSource ? 'documented-user-supplied' : 'undocumented-user-supplied',
        release: '',
        sourceYear: null,
        originalValue: null,
        originalUnit: '',
      }
    : { ...definition };

  return { gridRegion, kgPerKwh, provenance };
}

/**
 * Summarize source coverage so screening factors are not mistaken for
 * manufacturer-specific EPD data.
 *
 * @param {BomItem[]} bom
 * @param {{lines: CO2eLine[], totalKg: number, skippedItems: any[]}} embodied
 * @returns {Object}
 */
export function summarizeFactorCoverage(bom = [], embodied = {}) {
  const lines = Array.isArray(embodied.lines) ? embodied.lines : [];
  const skippedItems = Array.isArray(embodied.skippedItems) ? embodied.skippedItems : [];
  const totalKg = Math.max(0, Number(embodied.totalKg) || 0);
  const overrideLines = lines.filter(line => line.source === 'override');
  const epdLines = overrideLines.filter(line => line.sourceQuality === 'documented-epd');
  const undocumentedOverrideLines = overrideLines.filter(line => line.sourceQuality !== 'documented-epd');
  const libraryLines = lines.filter(line => line.source === 'library');
  const epdKg = epdLines.reduce((sum, line) => sum + (Number(line.subtotalKg) || 0), 0);
  const undocumentedOverrideKg = undocumentedOverrideLines.reduce((sum, line) => sum + (Number(line.subtotalKg) || 0), 0);
  const libraryKg = libraryLines.reduce((sum, line) => sum + (Number(line.subtotalKg) || 0), 0);
  const totalInputLines = Array.isArray(bom) ? bom.length : 0;
  const percent = (value, total) => total > 0 ? Number(((value / total) * 100).toFixed(1)) : 0;

  let quality = 'no-data';
  if (lines.length > 0 && epdLines.length === lines.length) quality = 'product-specific';
  else if (epdLines.length > 0 || undocumentedOverrideLines.length > 0) quality = 'mixed';
  else if (libraryLines.length > 0) quality = 'screening-library';

  return {
    totalInputLines,
    includedLines: lines.length,
    skippedLines: skippedItems.length,
    includedLinePercent: percent(lines.length, totalInputLines),
    epdLines: epdLines.length,
    undocumentedOverrideLines: undocumentedOverrideLines.length,
    libraryLines: libraryLines.length,
    epdLinePercent: percent(epdLines.length, lines.length),
    libraryLinePercent: percent(libraryLines.length, lines.length),
    epdKg,
    undocumentedOverrideKg,
    libraryKg,
    epdCarbonPercent: percent(epdKg, totalKg),
    undocumentedOverrideCarbonPercent: percent(undocumentedOverrideKg, totalKg),
    libraryCarbonPercent: percent(libraryKg, totalKg),
    quality,
  };
}

// ---------------------------------------------------------------------------
// Unified report builder
// ---------------------------------------------------------------------------

/**
 * @typedef {{
 *   gridRegion?: string,            // key into GRID_EMISSION_FACTORS (default 'us')
 *   gridFactorKgPerKwh?: number,    // custom override; takes precedence over gridRegion
 *   projectLifeYears?: number,      // default 25
 *   lossesKw?: number,              // annual average conductor losses in kW (optional)
 *   alternative?: BomItem[],        // second BOM for comparison (optional)
 *   alternativeLossesKw?: number,   // annual average losses (kW) of the alternative; defaults to lossesKw
 * }} SustainabilityOptions
 */

/**
 * Assemble a complete sustainability footprint report.
 *
 * @param {BomItem[]} bom
 * @param {SustainabilityOptions} [options]
 * @returns {{
 *   embodied: { lines: CO2eLine[], totalKg: number, skippedItems: any[] },
 *   operating: { annualKwh: number, lifetimeKwh: number, lifetimeKgCO2e: number } | null,
 *   totalKg: number,
 *   totalTonnes: number,
 *   gridRegion: string,
 *   gridFactorKgPerKwh: number,
 *   projectLifeYears: number,
 *   alternativeComparison: object | null,
 * }}
 */
export function buildSustainabilityReport(bom = [], options = {}) {
  const resolvedGrid = resolveGridFactor(options);
  const gridRegion = resolvedGrid.gridRegion;
  const gridFactor = resolvedGrid.kgPerKwh;
  const projectLifeYears = Math.max(1, Number(options.projectLifeYears) || 25);

  const embodied = embodiedCO2e(bom);
  const factorCoverage = summarizeFactorCoverage(bom, embodied);

  let operating = null;
  if (options.lossesKw != null && Number(options.lossesKw) > 0) {
    operating = operatingCO2e(options.lossesKw, gridFactor, projectLifeYears);
  }

  const operatingKg = operating ? operating.lifetimeKgCO2e : 0;
  const totalKg     = embodied.totalKg + operatingKg;
  const totalTonnes = totalKg / 1000;

  let alternativeComparison = null;
  if (Array.isArray(options.alternative) && options.alternative.length > 0) {
    const altEmbodied = embodiedCO2e(options.alternative);
    // An upsized alternative exists to cut I²R losses, so it may carry its own
    // loss figure; without one it is assumed to have the same losses as the base.
    const hasAltLosses = options.alternativeLossesKw != null
      && Number.isFinite(Number(options.alternativeLossesKw))
      && Number(options.alternativeLossesKw) >= 0;
    const altOperating = hasAltLosses
      ? operatingCO2e(options.alternativeLossesKw, gridFactor, projectLifeYears)
      : operating;
    const altOperatingKg = altOperating ? altOperating.lifetimeKgCO2e : 0;
    const altTotal    = altEmbodied.totalKg + altOperatingKg;
    alternativeComparison = {
      embodiedKg:  altEmbodied.totalKg,
      operatingKg: altOperatingKg,
      operating:   altOperating,
      lossesBasis: hasAltLosses ? 'alternative-specific' : 'same-as-primary',
      totalKg:     altTotal,
      totalTonnes: altTotal / 1000,
      deltaKg:     altTotal - totalKg,
      skippedItems: altEmbodied.skippedItems,
    };
  }

  return {
    embodied,
    operating,
    totalKg,
    totalTonnes,
    gridRegion,
    gridFactorKgPerKwh: gridFactor,
    gridFactorProvenance: resolvedGrid.provenance,
    factorCoverage,
    projectLifeYears,
    alternativeComparison,
  };
}
