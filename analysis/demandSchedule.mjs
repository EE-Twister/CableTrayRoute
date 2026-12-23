/**
 * Electrical Demand & Diversity Estimator — Gap #92
 *
 * Applies NEC 220 (US) demand factors or one diversity factor by number of loads (IEC mode) to a
 * load list and produces a coincident demand schedule suitable for service-
 * entrance sizing and utility coordination.
 *
 * NEC references:
 *   220.12  Lighting load (VA/ft²) and general demand factors
 *   220.14  Receptacle demand factors
 *   220.45  General lighting demand factors (dwelling / non-dwelling); Table 220.42 before the 2023 NEC
 *   220.44  Receptacle loads — non-dwelling (first 10 kVA @ 100%, remainder @ 50%)
 *   220.53  Fixed appliances (4+ appliances: 75% demand factor)
 *   220.56  Commercial kitchen / cooking equipment (Table 220.56)
 *   220.60  Non-coincident loads (heating vs. AC — use larger)
 *   430.24  Motors — sum all + 25% of largest FLA
 *   625.42  EV supply equipment
 *
 * IEC mode: see iecDiversityFactor for where its factors stand beside IEC 61439-2.
 */

import { ASSUMED_POWER_FACTOR, enteredPowerFactor, loadPower } from './loadPower.mjs';

// ---------------------------------------------------------------------------
// NEC 220 demand-factor library
// ---------------------------------------------------------------------------

/**
 * Load categories recognised by the NEC 220 engine.
 * Each entry describes how the connected load is derated to coincident demand.
 *
 * @type {Record<string, {label: string, standard: string, description: string}>}
 */
export const NEC_CATEGORIES = {
  lighting:        { label: 'Lighting',                standard: 'NEC 220.45', description: 'General illumination loads (100% unless an occupancy row of Table 220.45 applies)' },
  receptacle:      { label: 'Receptacles',             standard: 'NEC 220.44', description: 'Convenience receptacle circuits' },
  motor:           { label: 'Motors',                  standard: 'NEC 430.24', description: 'Electric motor loads (largest motor +25%)' },
  kitchen:         { label: 'Kitchen / Cooking',       standard: 'NEC 220.56', description: 'Commercial cooking equipment' },
  hvac:            { label: 'HVAC / Heating',          standard: 'NEC 220.60', description: 'Heating and air-conditioning (non-coincident)' },
  ev:              { label: 'EV Charging',             standard: 'NEC 625.42', description: 'Electric vehicle supply equipment (100% continuous load unless an automatic load management system is documented)' },
  appliance:       { label: 'Fixed Appliances',        standard: 'NEC 220.53', description: 'Fixed appliances (100%; the 75% factor of 220.53 applies to dwelling units only)' },
  critical:        { label: 'Critical / UPS',          standard: 'NEC 220',    description: '100% demand — UPS, datacenter, emergency loads' },
  general:         { label: 'General / Other',         standard: 'NEC 220',    description: '100% demand — unclassified loads' },
};

/**
 * Demand classification profiles. Profiles intentionally keep unsupported
 * occupancies conservative instead of applying a demand reduction from a
 * different Article 220 workflow.
 */
export const DEMAND_PROFILES = {
  commercial: {
    label: 'Commercial / Non-Dwelling',
    standard: 'NEC Article 220 selected non-dwelling factors',
    description: 'Default selected NEC Article 220 workflow for commercial/non-dwelling load schedules.',
    conservativeCategories: [],
  },
  industrial: {
    label: 'Industrial / Process',
    standard: 'NEC Article 220 / 430 selected industrial screening',
    description: 'Keeps process, lighting, receptacle, kitchen, and appliance demand conservative unless a project-specific basis is documented.',
    conservativeCategories: ['lighting', 'receptacle', 'kitchen', 'appliance'],
  },
  dwelling: {
    label: 'Dwelling Unit',
    standard: 'NEC Article 220 dwelling unit calculations',
    description: 'Dwelling unit calculations require a dedicated standard/optional dwelling method; this profile keeps load rows at 100% and flags review.',
    conservativeCategories: ['lighting', 'receptacle', 'kitchen', 'hvac', 'ev', 'appliance', 'critical', 'general'],
  },
  healthcare: {
    label: 'Health Care Facility',
    standard: 'NEC Article 220 health care load calculations / Article 517 coordination',
    description: 'Health care occupancies include dedicated Article 220 health care provisions and Article 517 design context; unsupported reductions are held at 100%.',
    conservativeCategories: ['lighting', 'receptacle', 'kitchen', 'appliance', 'ev'],
  },
  marina: {
    label: 'Marina / Shore Power',
    standard: 'NEC Article 220 and Article 555 load calculations',
    description: 'Marina and shore-power calculations require Article 555 demand-factor handling; unsupported reductions are held at 100%.',
    conservativeCategories: ['lighting', 'receptacle', 'kitchen', 'appliance', 'ev'],
  },
};

/**
 * NEC Table 220.56 — Commercial Kitchen Equipment demand factors.
 * Index 0 = 1 unit, index 4 = 5 units, ≥ 6 = 0.65.
 */
const KITCHEN_FACTORS = [1.0, 1.0, 0.90, 0.80, 0.70, 0.65];

function kitchenFactor(unitCount) {
  const n = Math.max(1, Math.round(unitCount));
  return n < KITCHEN_FACTORS.length ? KITCHEN_FACTORS[n - 1] : KITCHEN_FACTORS[KITCHEN_FACTORS.length - 1];
}


/**
 * NEC 220.44 — Receptacle loads (non-dwelling):
 *   First 10 kVA of total receptacle load at 100%
 *   Remainder at 50%
 * The tier is in kVA, so the load is compared in kVA, not kW.
 */
function receptacleDemandKva(totalConnectedKva) {
  const threshold = 10; // kVA
  if (totalConnectedKva <= threshold) return totalConnectedKva;
  return threshold + (totalConnectedKva - threshold) * 0.50;
}

/**
 * NEC 2023 Table 220.45 (Table 220.42 before 2023): general lighting demand factors, non-dwelling
 * rows. Each entry is a list of [upper limit kVA, factor] tiers applied to the portion of the load
 * up to that limit. Occupancies not listed ("all others") are 100%.
 *
 * The 2020 NEC deleted the hospital row, so hospital lighting is now 100% ("all others"), and
 * raised the hotel tiers from 50/40/30% to 60/50/35%. Sources:
 *   https://ez-pdh.com/2020-nec-significant-code-changes-part-1-help/ (hospital row deleted)
 *   https://www.toolgrit.com/guides/transformer-sizing-explained (2023 hotel and warehouse tiers)
 *   https://www.jadelearning.com/nec-lighting-requirements/ (2023 warehouse and "all others" rows)
 */
export const LIGHTING_OCCUPANCIES = {
  general:   { label: 'All other occupancies', tiers: [[Infinity, 1.0]] },
  warehouse: { label: 'Warehouses (storage)',  tiers: [[12.5, 1.0], [Infinity, 0.5]] },
  hospital:  { label: 'Hospitals',             tiers: [[Infinity, 1.0]] },
  hotel:     { label: 'Hotels and motels',     tiers: [[20, 0.6], [100, 0.5], [Infinity, 0.35]] },
};

function lightingDemandKva(totalConnectedKva, occupancy = 'general') {
  const tiers = (LIGHTING_OCCUPANCIES[occupancy] || LIGHTING_OCCUPANCIES.general).tiers;
  let remaining = totalConnectedKva;
  let previousLimit = 0;
  let demand = 0;
  for (const [limit, factor] of tiers) {
    const span = Math.min(remaining, limit - previousLimit);
    if (span <= 0) break;
    demand += span * factor;
    remaining -= span;
    previousLimit = limit;
  }
  return demand;
}

// ---------------------------------------------------------------------------
// IEC mode: diversity by number of loads
// ---------------------------------------------------------------------------

/**
 * Screening diversity factor by number of loads, to multiply the running load. It isn't the table of a standard.
 * IEC 61439-2 Table 101 gives 0.9 for 2 and 3 circuits, 0.8 for 4 and 5, 0.7 for 6 to 9 and 0.6 for 10 or more. It is
 * for the outgoing circuits of one board, and counts from the rated current of their breakers where their loads are not
 * known. The loads are known here, so its lower figures would take the diversity off twice.
 *   https://www.beama.org.uk/static/96dda8d4-b006-4878-95a3e1712c8824d9/BEAMA-Guide-Coordination-between-Installation-Design-Current-and-Assembly-Rated-Currents-BS-EN-IEC-61439-2.pdf (section 4.7)
 *   https://www.electrical-installation.org/enwiki/Diversity_factor (Fig. A12)
 *
 * @param {number} count
 * @returns {number}
 */
export function iecDiversityFactor(count) {
  const n = Math.max(1, Math.round(count));
  if (n <= 2)   return 1.0;
  if (n <= 5)   return 0.9;
  if (n <= 10)  return 0.8;
  if (n <= 40)  return 0.7;
  return 0.6;
}

// ---------------------------------------------------------------------------
// Category assignment heuristic
// ---------------------------------------------------------------------------

/**
 * Map a free-text loadType string to a recognised NEC category key.
 * Case-insensitive keyword search.
 *
 * @param {string} loadType
 * @returns {keyof typeof NEC_CATEGORIES}
 */
export function categorise(loadType) {
  const t = (loadType || '').toLowerCase();
  const driven = /motor|pump|fan|compressor|drive|vfd|elevator|escalator|\blifts?\b|conveyor|hoist|\bcranes?\b/.test(t);
  // Heating before lighting and receptacles, whose tiers would halve it: a strip heater or a heat lamp is at 100% (NEC 220.51).
  if (/\bheat(?:er|ers|ing)?\b/.test(t) && !driven && !/kitchen|food/.test(t)) return 'hvac';
  if (/light|luminaire|illum|lamp/.test(t))            return 'lighting';
  if (/recept|outlet|plug|power.?strip/.test(t))        return 'receptacle';
  if (driven)                                           return 'motor';
  if (/kitchen|cook|oven|range|fryer|dishwash/.test(t)) return 'kitchen';
  if (/hvac|\bheat\b|cool|\bac\b|air.cond|chiller|furnace|boiler/.test(t)) return 'hvac';
  if (/\bevs?\b|electric.?vehicle|charger|evse/.test(t)) return 'ev';
  if (/appliance|washer|dryer|dishwasher/.test(t))      return 'appliance';
  if (/ups|uninterrupt|critical|server|datacen/.test(t)) return 'critical';
  return 'general';
}

export function normalizeDemandProfile(profile) {
  const key = String(profile || 'commercial').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
  if (DEMAND_PROFILES[key]) return key;
  if (key === 'non_dwelling' || key === 'commercial_non_dwelling') return 'commercial';
  if (key === 'health_care' || key === 'healthcare_facility') return 'healthcare';
  if (key === 'shore_power') return 'marina';
  return 'commercial';
}

// ---------------------------------------------------------------------------
// Core demand calculation
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} LoadRow
 * @property {string}  [source]      Panel / source name
 * @property {string}  [tag]
 * @property {string}  [description]
 * @property {string}  [loadType]    Free-text load type
 * @property {string|number} [kw]    Connected kW for this uniquely tagged load
 * @property {string|number} [powerFactor]
 * @property {string|number} [phases]
 * @property {string|number} [voltage]
 * @property {string|number} [efficiency]
 * @property {string|number} [loadFactor]  Load factor % (0-100)
 * @property {string|number} [duty]
 * @property {string}  [necCategory] Override auto-categorisation
 */

/**
 * @typedef {Object} DemandRow
 * @property {string}  tag
 * @property {string}  description
 * @property {string}  source
 * @property {string}  loadType
 * @property {string}  necCategory
 * @property {string}  categoryLabel
 * @property {number}  connectedKw     Connected kW for this uniquely tagged load
 * @property {number}  powerFactor
 * @property {boolean} [powerFactorAssumed]  true where nobody entered one
 * @property {number}  connectedKva
 * @property {number}  demandFactor    Final factor applied (0-1)
 * @property {number}  demandKw
 * @property {number}  demandKva
 * @property {string}  standard        NEC / IEC reference
 * @property {string}  note            Explanation of factor applied
 */

/**
 * @typedef {Object} DemandScheduleResult
 * @property {DemandRow[]}  rows
 * @property {Object}       summary
 * @property {number}       summary.totalConnectedKw
 * @property {number}       summary.totalConnectedKva
 * @property {number}       summary.totalDemandKw
 * @property {number}       summary.totalDemandKva
 * @property {number}       summary.diversityFactor    IEC overall (if IEC mode)
 * @property {string}       mode  'nec' | 'iec'
 * @property {string}       profile
 * @property {string}       profileLabel
 * @property {Object[]}     sourceBreakdown  Demand of each panel, calculated on its own loads.
 *   The demand rules apply to the load on the panel or feeder being sized (NEC 220.40), so these
 *   do not add up to the service total when an allowance or factor covers several panels.
 * @property {Object[]}     reviewNotes  Conservative profile notes and data-quality prompts
 */

/**
 * Compute connected kW for a single load row (gross, before demand factors).
 *
 * @param {LoadRow} load
 * @returns {number}
 */
function connectedKw(load) {
  return loadPower({ ...load, kva: '' }).runningKw;
}

/**
 * Run the NEC 220 demand schedule over a load list.
 *
 * The function groups loads by category, applies per-category demand factors
 * (including the NEC 430.24 largest-motor adder), then re-emits per-row
 * demand kW values consistent with the aggregate category factors.
 *
 * @param {LoadRow[]} loads
 * @param {{mode?: 'nec'|'iec', standard?: 'nec'|'iec'}} [options]
 * @returns {DemandScheduleResult}
 */
export function buildDemandSchedule(loads, options = {}) {
  const mode = options.mode || options.standard || 'nec';
  const profile = normalizeDemandProfile(options.profile || options.demandProfile);
  const profileInfo = DEMAND_PROFILES[profile];
  const lightingOccupancy = Object.hasOwn(LIGHTING_OCCUPANCIES, options.lightingOccupancy) ? options.lightingOccupancy : 'general';

  if (!Array.isArray(loads) || loads.length === 0) {
    return _emptyResult(mode, profile);
  }

  // -------------------------------------------------------------------------
  // 1. Enrich each load with category and connected kW
  // -------------------------------------------------------------------------
  const enriched = loads.map(load => {
    const category = (load.necCategory && Object.hasOwn(NEC_CATEGORIES, load.necCategory))
      ? load.necCategory
      : categorise(load.loadType);
    const connKw   = connectedKw(load);
    const entered  = enteredPowerFactor(load);
    const pf       = entered ?? ASSUMED_POWER_FACTOR;
    const connKva  = pf ? connKw / pf : connKw;
    return { load, category, connKw, connKva, pf, pfAssumed: entered === null };
  });

  // -------------------------------------------------------------------------
  // 2. IEC mode — apply uniform diversity factor to all loads
  // -------------------------------------------------------------------------
  if (mode === 'iec') {
    const rowsFor = entries => {
      const factor = iecDiversityFactor(entries.length);
      return entries.map(e => _makeRow(e, factor,
        `Screening diversity factor for ${entries.length} load${entries.length === 1 ? '' : 's'}, not from a table of a standard`, 'Screening factor'));
    };
    const df           = iecDiversityFactor(enriched.length);
    let totalConnKw    = 0;
    let totalConnKva   = 0;
    let totalDemandKw  = 0;
    let totalDemandKva = 0;

    enriched.forEach(({ connKw, connKva }) => {
      totalConnKw   += connKw;
      totalConnKva  += connKva;
      totalDemandKw  += connKw * df;
      totalDemandKva += connKva * df;
    });

    return {
      rows: rowsFor(enriched),
      mode,
      profile,
      profileLabel: profileInfo.label,
      summary: {
        totalConnectedKw:  round2(totalConnKw),
        totalConnectedKva: round2(totalConnKva),
        totalDemandKw:     round2(totalDemandKw),
        totalDemandKva:    round2(totalDemandKva),
        diversityFactor:   df,
      },
      sourceBreakdown: _buildSourceBreakdown(enriched, rowsFor),
      reviewNotes: _buildProfileReviewNotes(enriched, profile),
    };
  }

  // -------------------------------------------------------------------------
  // 3. NEC 220 mode — category-specific demand factors
  // -------------------------------------------------------------------------

  const rowsFor = entries => _necDemandRows(entries, profileInfo, lightingOccupancy);
  const rows = rowsFor(enriched);

  let totalConnKw   = 0;
  let totalConnKva  = 0;
  let totalDemandKw = 0;
  let totalDemandKva = 0;
  enriched.forEach(({ connKw, connKva }, index) => {
    const df = rows[index].demandFactor;
    totalConnKw    += connKw;
    totalConnKva   += connKva;
    totalDemandKw  += connKw * df;
    totalDemandKva += connKva * df;
  });
  const reviewNotes = _buildProfileReviewNotes(enriched, profile);

  return {
    rows,
    mode,
    profile,
    profileLabel: profileInfo.label,
    summary: {
      totalConnectedKw:  round2(totalConnKw),
      totalConnectedKva: round2(totalConnKva),
      totalDemandKw:     round2(totalDemandKw),
      totalDemandKva:    round2(totalDemandKva),
      diversityFactor:   totalConnKw > 0 ? round2(totalDemandKw / totalConnKw) : 1,
    },
    sourceBreakdown: _buildSourceBreakdown(enriched, rowsFor),
    reviewNotes,
  };
}

/**
 * Apply the NEC 220 / 430.24 category rules to one set of loads (the whole service, or one panel).
 * The tiers, unit counts and largest motor are those of the set passed in.
 *
 * @returns {DemandRow[]} one row per entry
 */
function _necDemandRows(enriched, profileInfo, lightingOccupancy) {
  // Group connected kW by category
  const byCategory = {};
  for (const cat of Object.keys(NEC_CATEGORIES)) byCategory[cat] = [];
  for (const e of enriched) byCategory[e.category].push(e);

  // Pre-compute category-level demand kW totals & factors
  // Motor: each row is one uniquely tagged load, so use its connected kW.
  // Only ONE motor carries the +25% (NEC 430.24), even when several have the same rating.
  // Compare on the same connected-kW basis used for demand, not the raw nameplate kW.
  const motorEntries = byCategory['motor'];
  let largestMotorEntry = null;
  motorEntries.forEach(entry => {
    if (!largestMotorEntry || entry.connKw > largestMotorEntry.connKw) largestMotorEntry = entry;
  });

  // Receptacle and lighting totals in kVA: the Article 220 tiers are in VA
  const receptacleTotal = byCategory['receptacle'].reduce((s, e) => s + e.connKva, 0);
  const lightingTotal   = byCategory['lighting'].reduce((s, e) => s + e.connKva, 0);
  // Kitchen: count of units, and the Table 220.56 floor of the two largest pieces
  const kitchenEntries = byCategory['kitchen'];
  const kitchenUnitCount = kitchenEntries.length;
  const kitchenTotal = kitchenEntries.reduce((s, e) => s + e.connKw, 0);
  const kitchenTwoLargest = kitchenEntries.map(e => e.connKw).sort((a, b) => b - a).slice(0, 2).reduce((s, v) => s + v, 0);
  const kitchenDemand = Math.max(kitchenTotal * kitchenFactor(kitchenUnitCount), kitchenTwoLargest);
  const kitchenCategoryFactor = kitchenTotal > 0 ? Math.min(1, kitchenDemand / kitchenTotal) : 1;

  return enriched.map(e => {
    const { category, connKw } = e;

    let df   = 1.0;
    let note = '';
    let std  = NEC_CATEGORIES[category].standard;

    if (profileInfo.conservativeCategories.includes(category)) {
      df = 1.0;
      std = profileInfo.standard;
      note = `100% conservative demand for ${profileInfo.label}; verify the applicable NEC Article 220 calculation path.`;
    } else {
      switch (category) {
      case 'lighting': {
        // Compute the proportional factor this row contributes to the category total
        const categoryDemand  = lightingDemandKva(lightingTotal, lightingOccupancy);
        const categoryFactor  = lightingTotal > 0 ? categoryDemand / lightingTotal : 1;
        df   = categoryFactor;
        if (lightingOccupancy === 'general') note = '100% demand (NEC Table 220.45, all other occupancies)';
        else if (lightingOccupancy === 'hospital') note = '100% demand (NEC Table 220.45: the hospital row was deleted in the 2020 NEC)';
        else note = `${LIGHTING_OCCUPANCIES[lightingOccupancy].label} tiers of NEC Table 220.45 (${Math.round(categoryFactor * 1000) / 10}% overall)`;
        break;
      }
      case 'receptacle': {
        const categoryDemand = receptacleDemandKva(receptacleTotal);
        df   = receptacleTotal > 0 ? categoryDemand / receptacleTotal : 1;
        note = receptacleTotal > 10
          ? 'First 10 kVA @ 100%, remainder @ 50% (NEC 220.44)'
          : '100% demand (NEC 220.44, ≤10 kVA)';
        break;
      }
      case 'motor': {
        const isLargest = e === largestMotorEntry && connKw > 0;
        // All motors at 100%, largest gets +25%
        df   = isLargest ? 1.25 : 1.0;
        note = isLargest
          ? 'Largest motor: 125% FLA per NEC 430.24'
          : '100% demand per NEC 430.24';
        break;
      }
      case 'kitchen': {
        df   = kitchenCategoryFactor;
        note = kitchenCategoryFactor > kitchenFactor(kitchenUnitCount) + 1e-9
          ? `${Math.round(df * 1000) / 10}%: Table 220.56 factor ${Math.round(kitchenFactor(kitchenUnitCount) * 100)}% would fall below the two largest pieces, which set the minimum`
          : `${Math.round(df * 100)}% per NEC Table 220.56 (${Math.round(kitchenUnitCount)} unit${kitchenUnitCount !== 1 ? 's' : ''})`;
        break;
      }
      case 'hvac': {
        // NEC 220.60: use the larger of heating or AC; treat all as 100%
        // (full non-coincident selection requires paired loads; default 100%)
        df   = 1.0;
        note = '100% demand — verify non-coincident loads per NEC 220.60';
        break;
      }
      case 'ev': {
        // NEC 625.42 treats EVSE as a continuous load; there is no ordinal demand-factor table.
        // A lower demand needs a documented automatic load management system.
        df   = 1.0;
        note = '100% demand (NEC 625.42 continuous load); reduce only with a documented automatic load management system';
        break;
      }
      case 'appliance': {
        df   = 1.0;
        note = '100% demand: the 75% factor of NEC 220.53 applies to dwelling-unit appliances only';
        break;
      }
      case 'critical':
      default: {
        df   = 1.0;
        note = '100% demand (critical / unclassified load)';
        break;
      }
      }
    }

    return _makeRow(e, df, note, std);
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function round2(n) {
  return Math.round(n * 100) / 100;
}

function _makeRow({ load, category, connKw, connKva, pf, pfAssumed }, df, note, standard) {
  return {
    tag:           String(load.tag || ''),
    description:   String(load.description || ''),
    source:        String(load.source || ''),
    loadType:      String(load.loadType || ''),
    necCategory:   category,
    categoryLabel: NEC_CATEGORIES[category]?.label || category,
    connectedKw:   round2(connKw),
    powerFactor:   round2(pf),
    // Nobody entered it: 0.90, as in every other study.
    ...(pfAssumed ? { powerFactorAssumed: true } : {}),
    connectedKva:  round2(connKva),
    demandFactor:  df,
    demandKw:      round2(connKw  * df),
    demandKva:     round2(connKva * df),
    standard:      standard || '',
    note,
  };
}

/** Demand of each panel, with the demand rules run on that panel's loads alone. */
function _buildSourceBreakdown(enriched, rowsFor) {
  const groups = new Map();
  for (const entry of enriched) {
    const source = String(entry.load.source || '') || '(unassigned)';
    if (!groups.has(source)) groups.set(source, []);
    groups.get(source).push(entry);
  }
  return [...groups].map(([source, entries]) => {
    const total = { connectedKw: 0, connectedKva: 0, demandKw: 0, demandKva: 0 };
    rowsFor(entries).forEach((row, index) => {
      const { connKw, connKva } = entries[index];
      total.connectedKw  += connKw;
      total.connectedKva += connKva;
      total.demandKw     += connKw * row.demandFactor;
      total.demandKva    += connKva * row.demandFactor;
    });
    return {
      source,
      connectedKw:  round2(total.connectedKw),
      connectedKva: round2(total.connectedKva),
      demandKw:     round2(total.demandKw),
      demandKva:    round2(total.demandKva),
    };
  });
}

function _buildProfileReviewNotes(enriched, profile) {
  const profileInfo = DEMAND_PROFILES[profile] || DEMAND_PROFILES.commercial;
  const notes = [];
  const categories = new Set(enriched.map(e => e.category));
  for (const category of categories) {
    if (!profileInfo.conservativeCategories.includes(category)) continue;
    const label = NEC_CATEGORIES[category]?.label || category;
    notes.push({
      severity: 'warning',
      category,
      label,
      profile,
      profileLabel: profileInfo.label,
      message: `${label} loads are held at 100% demand under the ${profileInfo.label} profile.`,
      reference: profileInfo.standard,
      remediation: 'Select the matching NEC Article 220 calculation method, document the project-specific demand factor, or keep the conservative 100% demand basis.',
    });
  }
  if (profile !== 'commercial') {
    notes.unshift({
      severity: 'info',
      category: 'profile',
      label: profileInfo.label,
      profile,
      profileLabel: profileInfo.label,
      message: profileInfo.description,
      reference: profileInfo.standard,
      remediation: 'Use this profile as a screening boundary until the detailed occupancy-specific calculation is documented.',
    });
  }
  return notes;
}

function _emptyResult(mode, profile = 'commercial') {
  const profileInfo = DEMAND_PROFILES[profile] || DEMAND_PROFILES.commercial;
  return {
    rows: [],
    mode,
    profile,
    profileLabel: profileInfo.label,
    summary: {
      totalConnectedKw:  0,
      totalConnectedKva: 0,
      totalDemandKw:     0,
      totalDemandKva:    0,
      diversityFactor:   1,
    },
    sourceBreakdown: [],
    reviewNotes: [],
  };
}
