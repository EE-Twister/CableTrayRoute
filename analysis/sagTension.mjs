/**
 * Overhead-Line Conductor Sag / Tension (Gap #90)
 *
 * Screening-level sag-tension for overhead spans: catenary and parabolic
 * geometry, ruling-span averaging, NESC ice/wind loading districts, the
 * elastic/thermal change-of-state equation, and a table of the bare conductor
 * after it has carried the design load.
 *
 * Conventions (US customary, the dominant units for IEEE 524 / NESC work):
 *   span / ruling span S    ft
 *   horizontal tension H    lb
 *   conductor weight w      lb/ft
 *   sag D                   ft
 *   diameter d              in
 *   area A                  in²
 *   modulus E               psi
 *   thermal coeff α         1/°F
 *   temperature t           °F
 *
 * References:
 *   IEEE Std 524 — Guide to the Installation of Overhead Transmission Line Conductors.
 *   NESC (IEEE C2) §250 — Loading districts and load factors.
 *   ASCE Manual 74 — Guidelines for Electrical Transmission Line Structural Loading.
 *   Ehrenburg, D.O. (1935), "Transmission-line catenary calculations".
 */

/**
 * The table is worked back from the design load with the final modulus, so it is final sag. New conductor is strung to
 * initial sag, which is smaller: "Sags based on this condition are used as stringing data for unstressed conductors"
 * (USBR transmission line manual, chapter II section 11, https://www.usbr.gov/tsc/techreferences/mands//mands-pdfs/TrnsLine.pdf).
 * Drake on 600 ft with NESC heavy loading at 60 °F: 9.1 ft and 5,400 lb to string to, 10.8 ft and 4,550 lb in the table.
 */
export const NOT_FOR_STRINGING = 'Don\u2019t string new conductor to this table. It shows final sag, which the conductor has after it has carried the design load. New conductor is strung to initial sag, which is smaller. Take that from the maker\u2019s table or a SAG10 run.';

/** Density of ice for radial-ice loading (lb/ft³), per NESC. */
export const ICE_DENSITY_LBFT3 = 57;

/**
 * NESC loading districts (IEEE C2 §250). Radial ice (in), wind pressure
 * (lb/ft²), constant load adder K (lb/ft), and temperature (°F).
 */
export const NESC_DISTRICTS = {
  heavy:  { label: 'Heavy',  iceIn: 0.50, windPsf: 4, kLbFt: 0.30, tempF: 0 },
  medium: { label: 'Medium', iceIn: 0.25, windPsf: 4, kLbFt: 0.20, tempF: 15 },
  light:  { label: 'Light',  iceIn: 0.00, windPsf: 9, kLbFt: 0.05, tempF: 30 },
};

/**
 * Representative bare-conductor library. Values are typical published data;
 * verify against the manufacturer's datasheet before final design.
 * area in², diameter in, weight lb/ft, UTS lb, E psi (final modulus),
 * alpha 1/°F (composite coefficient of thermal expansion).
 *
 * Saved studies hold a conductor's position in this list, so add new ones at the end.
 * AAAC (6201 alloy) sizes, weights and strengths:
 * https://na.prysmian.com/sites/na.prysmian.com/files/media/documents/TransPowr%C2%AE%20AAAC%20Bare%20Overhead%20Conductor%20%28US%29.pdf
 * ACSR 26/7 areas are aluminum and steel together: Drake 0.7264, Linnet 0.3070, Hawk 0.4354 in²,
 * https://cabletechsupport.southwire.com/tile/23/spec/80100/?country=US
 * AAC Cosmos (19 strands): 0.792 in and 8,360 lb,
 * https://na.prysmian.com/sites/na.prysmian.com/files/media/documents/TransPowr%C2%AE%20AAC%20Bare%20Overhead%20Conductor%20%28US%29.pdf
 * `kind` decides the creep. `steelShare` is the steel's part of the area: Drake (0.7264 - 0.6244) / 0.7264 = 0.14.
 */
export const CONDUCTOR_LIBRARY = [
  { name: 'ACSR Drake 795 kcmil 26/7',  diameter: 1.108, area: 0.7264, weight: 1.094, uts: 31500, e: 11.2e6, alpha: 10.6e-6, kind: 'acsr', steelShare: 0.14 },
  { name: 'ACSR Linnet 336.4 kcmil 26/7', diameter: 0.720, area: 0.3070, weight: 0.463, uts: 14100, e: 11.2e6, alpha: 10.9e-6, kind: 'acsr', steelShare: 0.14 },
  { name: 'ACSR Hawk 477 kcmil 26/7',   diameter: 0.858, area: 0.4354, weight: 0.657, uts: 19500, e: 11.2e6, alpha: 10.7e-6, kind: 'acsr', steelShare: 0.14 },
  { name: 'AAC 477 kcmil Cosmos',       diameter: 0.792, area: 0.3744, weight: 0.4476, uts: 8360, e: 10.0e6, alpha: 12.8e-6, kind: 'aluminum' },
  { name: 'AAAC 927.2 kcmil Greeley',   diameter: 1.108, area: 0.7282, weight: 0.8651, uts: 30500, e: 10.4e6, alpha: 12.96e-6, kind: 'aluminum' },
  { name: 'AAAC 465.4 kcmil Cairo',     diameter: 0.782, area: 0.3655, weight: 0.4328, uts: 15600, e: 10.4e6, alpha: 12.96e-6, kind: 'aluminum' },
];

// ---------------------------------------------------------------------------
// Geometry — catenary and parabolic
// ---------------------------------------------------------------------------

/**
 * Exact catenary sag for a level span.
 * @param {number} w - Conductor weight (lb/ft)
 * @param {number} S - Span (ft)
 * @param {number} H - Horizontal tension (lb)
 * @returns {number} Sag (ft)
 */
export function catenarySag(w, S, H) {
  const c = H / w;                       // catenary constant
  return c * (Math.cosh(S / (2 * c)) - 1);
}

/**
 * Parabolic (small-sag) approximation of span sag.
 * @returns {number} Sag (ft)
 */
export function parabolicSag(w, S, H) {
  return (w * S * S) / (8 * H);
}

/** Exact catenary conductor length over a level span (ft). */
export function catenaryLength(w, S, H) {
  const c = H / w;
  return 2 * c * Math.sinh(S / (2 * c));
}

/** Parabolic conductor length over a level span (ft). */
export function parabolicLength(w, S, H) {
  return S * (1 + (w * w * S * S) / (24 * H * H));
}

/**
 * Conductor tension at the support (maximum tension) for a level span,
 * H plus the vertical component carried at the attachment.
 * @returns {number} Support tension (lb)
 */
export function supportTension(H, w, sag) {
  return H + w * sag;
}

// ---------------------------------------------------------------------------
// Ruling span
// ---------------------------------------------------------------------------

/**
 * Ruling (equivalent) span for a line section: sqrt(Σ Sᵢ³ / Σ Sᵢ).
 * @param {number[]} spans - Individual span lengths (ft)
 * @returns {number} Ruling span (ft)
 */
export function rulingSpan(spans) {
  const list = (spans || []).filter(s => Number.isFinite(s) && s > 0);
  if (list.length === 0) return NaN;
  const sumCube = list.reduce((s, x) => s + x * x * x, 0);
  const sumLin = list.reduce((s, x) => s + x, 0);
  return Math.sqrt(sumCube / sumLin);
}

// ---------------------------------------------------------------------------
// Ice and wind loading
// ---------------------------------------------------------------------------

/**
 * Weight of radial ice per unit length.
 * @param {number} diameter - Bare conductor diameter (in)
 * @param {number} iceThk - Radial ice thickness (in)
 * @param {number} [density=ICE_DENSITY_LBFT3] - Ice density (lb/ft³)
 * @returns {number} Ice weight (lb/ft)
 */
export function iceWeight(diameter, iceThk, density = ICE_DENSITY_LBFT3) {
  if (iceThk <= 0) return 0;
  const areaIn2 = Math.PI * iceThk * (diameter + iceThk); // annulus area
  return (areaIn2 / 144) * density;                        // in² → ft², × density
}

/**
 * Transverse wind load per unit length on the (possibly iced) conductor.
 * @param {number} diameter - Bare conductor diameter (in)
 * @param {number} iceThk - Radial ice thickness (in)
 * @param {number} pressurePsf - Wind pressure (lb/ft²)
 * @returns {number} Wind load (lb/ft)
 */
export function windLoad(diameter, iceThk, pressurePsf) {
  const projectedFt = (diameter + 2 * iceThk) / 12; // projected width (ft)
  return pressurePsf * projectedFt;
}

/**
 * Resultant transverse + vertical weight including the NESC constant K.
 * @param {number} wBare - Bare conductor weight (lb/ft)
 * @param {number} wIce - Ice weight (lb/ft)
 * @param {number} wWind - Wind load (lb/ft)
 * @param {number} [kConst=0] - NESC constant adder (lb/ft)
 * @returns {number} Resultant unit load (lb/ft)
 */
export function resultantWeight(wBare, wIce, wWind, kConst = 0) {
  const vertical = wBare + wIce;
  return Math.sqrt(vertical * vertical + wWind * wWind) + kConst;
}

/**
 * Effective unit load on a conductor for a given NESC district.
 * @param {{diameter:number, weight:number}} conductor
 * @param {{iceIn:number, windPsf:number, kLbFt:number}} district
 * @returns {{wIce:number, wWind:number, wResultant:number}}
 */
export function districtLoad(conductor, district) {
  const wIce = iceWeight(conductor.diameter, district.iceIn);
  const wWind = windLoad(conductor.diameter, district.iceIn, district.windPsf);
  const wResultant = resultantWeight(conductor.weight, wIce, wWind, district.kLbFt);
  return { wIce, wWind, wResultant };
}

// ---------------------------------------------------------------------------
// Change-of-state (elastic + thermal) equation
// ---------------------------------------------------------------------------

/**
 * Solve the parabolic change-of-state equation for the new horizontal
 * tension H₂ given an initial state (H₁, w₁, t₁) and a new state (w₂, t₂):
 *
 *   H₂²·[H₂ − H₁ + αEA(t₂−t₁) + EA·w₁²S²/(24H₁²)] = EA·w₂²S²/24
 *
 * which rearranges to the cubic  H₂³ − K·H₂² − EA·w₂²S²/24 = 0, where
 *   K = H₁ − αEA(t₂−t₁) − EA·w₁²S²/(24H₁²).
 * There is exactly one positive real root; found by Newton iteration with a
 * bisection fallback.
 *
 * @param {{e:number, area:number, alpha:number}} cond - E (psi), area (in²), α (1/°F)
 * @param {number} S - Ruling span (ft)
 * @param {number} H1 - Initial horizontal tension (lb)
 * @param {number} w1 - Initial unit load (lb/ft)
 * @param {number} t1 - Initial temperature (°F)
 * @param {number} w2 - New unit load (lb/ft)
 * @param {number} t2 - New temperature (°F)
 * @returns {number} New horizontal tension H₂ (lb)
 */
export function changeOfStateTension(cond, S, H1, w1, t1, w2, t2) {
  const EA = cond.e * cond.area;
  const K = H1 - cond.alpha * EA * (t2 - t1) - (EA * w1 * w1 * S * S) / (24 * H1 * H1);
  const rhs = (EA * w2 * w2 * S * S) / 24;
  const f = H => H * H * H - K * H * H - rhs;
  const fp = H => 3 * H * H - 2 * K * H;

  // Newton from H1; clamp to positive.
  let H = H1 > 0 ? H1 : 1;
  for (let i = 0; i < 60; i++) {
    const d = fp(H);
    if (Math.abs(d) < 1e-9) break;
    const step = f(H) / d;
    let next = H - step;
    if (!(next > 0)) next = H / 2;
    if (Math.abs(next - H) < 1e-7) { H = next; break; }
    H = next;
  }
  if (H > 0 && Math.abs(f(H)) < 1e-3) return H;

  // Bisection fallback over a generous bracket.
  let lo = 1e-3, hi = Math.max(H1, rhs ** (1 / 3)) * 10 + 1e3;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------------------
// The bare conductor after the design load
// ---------------------------------------------------------------------------

/**
 * The bare conductor across a temperature range, after it has carried a known
 * design (limiting) condition: final sag, not the sag to string to.
 *
 * @param {Object} conductor - Library entry (weight, area, e, alpha, ...).
 * @param {number} S - Ruling span (ft).
 * @param {number} designH - Horizontal tension at the design condition (lb).
 * @param {number} designW - Unit load at the design condition (lb/ft).
 * @param {number} designTemp - Temperature of the design condition (°F).
 * @param {number[]} temps - Conductor temperatures (°F), no ice or wind.
 * @returns {Array<{tempF:number, tensionLb:number, sagFt:number, supportTensionLb:number}>}
 */
export function stringingTable(conductor, S, designH, designW, designTemp, temps) {
  const cond = { e: conductor.e, area: conductor.area, alpha: conductor.alpha };
  return temps.map(t => {
    const H = changeOfStateTension(cond, S, designH, designW, designTemp, conductor.weight, t);
    const sag = parabolicSag(conductor.weight, S, H);
    return {
      tempF: t,
      tensionLb: H,
      sagFt: sag,
      supportTensionLb: supportTension(H, conductor.weight, sag),
    };
  });
}

// ---------------------------------------------------------------------------
// Creep: the length a conductor gains for good over the years
// ---------------------------------------------------------------------------

/** Ten years, "a typical industry accepted value for how long a wire takes to achieve its full natural creep elongation". */
const CREEP_HOURS = 87600;
/**
 * From this temperature on, conductors with little or no steel creep more than the allowance covers. It is the lowest one
 * that the Power Line Systems note below works out as high-temperature operation (100 °C).
 */
const HOT_CREEP_F = 212;
/** With less steel than this part of the area, creep at high temperature counts (the same note). */
const STEEL_ENOUGH = 0.075;
/**
 * The smallest maker's sag that is taken without a question, as a part of this page's own largest sag. Published final sags
 * of hot Drake are down to 0.77 of it (300 ft, NESC light, 212 °F: 5.20 against 6.73 ft).
 */
const MAKER_SAG_LOW = 0.75;

/** Added to the strain, so that the allowance isn't below any of the published final sags it was compared with. */
const CREEP_MARGIN = 1.05;
const CREEP_STEPS = 60;

/**
 * Creep in ten years at the everyday tension, as a strain. Null for a conductor whose material isn't known.
 *
 * At a constant tension, with time in hours:
 * Steel-cored (ACSR): 2.4 x (% of rated strength)^1.3 x hours^0.16 millionths, the equation of IEEE 1283 for hot-rolled rod.
 * Continuous cast rod has 1.1. The larger one is used because the kind of rod isn't known.
 *   https://www.powline.com/technotes/Elevated_Temperature_Creep.pdf (equations A.13 and A.14)
 * All aluminum or alloy: 0.150% - 0.062% = 0.088% in ten years at 4,450 psi, for 795 kcmil AAC, with stress^1.3 and
 * hours^0.16 from the same IEEE equations. Their own constant for 7 strands of hot-rolled rod gives less, 0.072%. Alloy
 * creeps less than AAC.
 *   https://www.academia.edu/40229202/Sag_and_Tension_of_Conductor (section 14.3.1.3)
 *
 * The tension drops as the conductor gets longer, so the ten years are taken in steps. Each step goes on from the hours
 * in which the creep so far would have come at the tension of that step, as the first source does.
 *
 * @param {{kind?: string, uts: number, area: number}} conductor
 * @param {(strain: number) => number} tensionAfter everyday tension (lb), bare at 60 °F, once the conductor is longer by that strain
 * @returns {number | null}
 */
export function creepStrain(conductor, tensionAfter) {
  const inOneHour = {
    acsr: (/** @type {number} */ tension) => 2.4e-6 * (100 * tension / conductor.uts) ** 1.3,
    aluminum: (/** @type {number} */ tension) => 880e-6 * (tension / conductor.area / 4450) ** 1.3 / CREEP_HOURS ** 0.16,
  }[conductor.kind];
  if (!inOneHour) return null;
  let strain = 0;
  let hours = 0;
  for (let step = 1; step <= CREEP_STEPS; step++) {
    const end = CREEP_HOURS ** (step / CREEP_STEPS);
    const rate = inOneHour(tensionAfter(strain));
    strain = rate * ((strain / rate) ** (1 / 0.16) + end - hours) ** 0.16;
    hours = end;
  }
  return CREEP_MARGIN * strain;
}

function rangeTemps(min, max, step) {
  const out = [];
  if (!Number.isFinite(min) || !Number.isFinite(max)) throw new Error('The temperature range of the table must be numeric.');
  const s = step > 0 ? step : 10;
  if ((max - min) / s > 500) throw new Error('The table of the bare conductor would have more than 500 rows. Enter a larger step.');
  for (let t = min; t <= max + 1e-9; t += s) out.push(Math.round(t * 100) / 100);
  if (out.length === 0) out.push(min);
  return out;
}

// ---------------------------------------------------------------------------
// Top-level study runner
// ---------------------------------------------------------------------------

/**
 * Run the sag-tension study.
 *
 * @param {Object} config
 * @param {Object} config.conductor - Conductor properties (library entry shape).
 * @param {number[]} [config.spans] - Individual spans (ft); ruling span derived.
 * @param {number} [config.rulingSpan] - Ruling span (ft) if spans not given.
 * @param {string} [config.district='heavy'] - NESC district key.
 * @param {number} [config.designTensionPct=50] - Maximum tension (at the support) as % of UTS at the loaded design condition; NESC limit is 60%.
 * @param {{min:number,max:number,step:number}} [config.stringingTemps] - Temperature range of the bare-conductor table (°F).
 * @param {number|null} [config.maxOperatingTempF] - Highest conductor temperature in service (°F). It decides the hot sag; without it the hottest temperature of the table stands in.
 * @param {number|null} [config.attachmentHeightFt] - Height of the attachments above ground (ft).
 * @param {number|null} [config.requiredClearanceFt] - Clearance the line must keep to ground (ft).
 * @param {number|null} [config.makerFinalSagFt] - Largest final sag of the longest span with creep, from the maker or a SAG10 run (ft). It decides the clearance.
 * @returns {SagTensionResult}
 */
export function runSagTension(config = {}) {
  const conductor = config.conductor;
  if (!conductor || !(conductor.weight > 0) || !(conductor.uts > 0)) {
    throw new Error('Select a conductor with valid weight and rated strength (UTS).');
  }
  for (const [key, label] of [['diameter', 'diameter'], ['area', 'cross-section area'], ['e', 'modulus of elasticity'], ['alpha', 'thermal expansion coefficient']]) {
    if (!(conductor[key] > 0)) throw new Error(`Conductor ${label} must be a positive number.`);
  }
  const RS = Array.isArray(config.spans) && config.spans.length
    ? rulingSpan(config.spans)
    : Number(config.rulingSpan);
  if (!Number.isFinite(RS) || RS <= 0) {
    throw new Error('Provide a ruling span or at least one positive span length.');
  }

  const districtKey = config.district && NESC_DISTRICTS[config.district] ? config.district : 'heavy';
  const district = NESC_DISTRICTS[districtKey];

  const designTensionPct = Number.isFinite(config.designTensionPct) ? config.designTensionPct : 50;
  if (designTensionPct <= 0 || designTensionPct >= 100) {
    throw new Error('Design tension must be between 0 and 100 % of UTS.');
  }

  // Loaded design condition: the maximum tension, which occurs at the support, is set to
  // the design percentage of UTS. For a level span T = H + w·D with D = wS²/(8H), so
  //   H² − T·H + w²S²/8 = 0  →  H = (T + √(T² − w²S²/2)) / 2   (the larger, stable root).
  const load = districtLoad(conductor, district);
  const designMaxTension = (designTensionPct / 100) * conductor.uts;
  const discriminant = designMaxTension * designMaxTension - (load.wResultant * load.wResultant * RS * RS) / 2;
  if (!(discriminant >= 0)) {
    throw new Error(`A ${designTensionPct}% UTS maximum tension cannot be reached for a ${RS.toFixed(0)} ft ruling span under ${district.label} loading: the loaded conductor would need more than that tension at any sag. Shorten the span or choose a stronger conductor.`);
  }
  const designH = (designMaxTension + Math.sqrt(discriminant)) / 2;
  const designSag = parabolicSag(load.wResultant, RS, designH);
  const designSupportTension = supportTension(designH, load.wResultant, designSag);

  // Per-loading-case summary at the design horizontal tension reference.
  const loadingCases = Object.entries(NESC_DISTRICTS).map(([key, d]) => {
    const l = districtLoad(conductor, d);
    const H = changeOfStateTension(
      { e: conductor.e, area: conductor.area, alpha: conductor.alpha },
      RS, designH, load.wResultant, district.tempF, l.wResultant, d.tempF
    );
    const sag = parabolicSag(l.wResultant, RS, H);
    return {
      key,
      label: d.label,
      tempF: d.tempF,
      unitLoad: l.wResultant,
      tensionLb: H,
      tensionPctUts: (supportTension(H, l.wResultant, sag) / conductor.uts) * 100,
      sagFt: sag,
    };
  });

  // The bare conductor after the design load.
  const st = config.stringingTemps || { min: 0, max: 120, step: 20 };
  const temps = rangeTemps(st.min, st.max, st.step);
  const table = stringingTable(conductor, RS, designH, load.wResultant, district.tempF, temps);

  const warnings = [];
  const maxFinalPct = Math.max(...loadingCases.map(c => c.tensionPctUts));
  if (maxFinalPct > 60) {
    warnings.push(`Peak conductor tension reaches ${maxFinalPct.toFixed(1)}% of UTS under loading — review design tension or span.`);
  }
  // Unloaded tension at 60 °F after the design loading: common utility limits are 35% UTS
  // initial / 25% UTS final (final 25% is the usual no-damper limit for aeolian vibration).
  const bare60 = stringingTable(conductor, RS, designH, load.wResultant, district.tempF, [60])[0];
  const unloaded60Pct = (bare60.tensionLb / conductor.uts) * 100;
  if (unloaded60Pct > 35) {
    warnings.push(`Unloaded tension at 60 °F is ${unloaded60Pct.toFixed(1)}% of UTS — exceeds the common 35% limit.`);
  } else if (unloaded60Pct > 25) {
    warnings.push(`Unloaded tension at 60 °F is ${unloaded60Pct.toFixed(1)}% of UTS — above the usual 25% final limit; add vibration dampers or lower the design tension.`);
  }
  if (designSag > RS * 0.08) {
    warnings.push(`Design sag (${designSag.toFixed(1)} ft) exceeds 8% of the ruling span — confirm ground clearance.`);
  }
  if (catenarySag(load.wResultant, RS, designH) - designSag > 0.05 * designSag) {
    warnings.push('Parabolic and catenary sag differ by more than 5% — span is in the large-sag regime; treat results as approximate.');
  }

  // The sag to hold against the ground: the longest span, bare and hot, bare and cold, and under the district's ice and wind.
  const optionalNumber = value => (Number.isFinite(value) ? value : null);
  const maxOperatingTempF = optionalNumber(config.maxOperatingTempF);
  const attachmentHeightFt = optionalNumber(config.attachmentHeightFt);
  const requiredClearanceFt = optionalNumber(config.requiredClearanceFt);
  // Any line clears 0 ft or less, so that would always pass.
  if (requiredClearanceFt !== null && requiredClearanceFt <= 0) throw Object.assign(new Error('The clearance needed must be more than 0 ft, or blank.'), { field: 'required-clearance' });
  const longestSpan = Array.isArray(config.spans) && config.spans.length ? Math.max(...config.spans) : RS;
  const hotF = maxOperatingTempF ?? Math.max(...temps);
  const coldF = Math.min(...temps);
  // Every span of the section has the tension of the ruling span, so its sag grows with the square of its own length.
  const inLongest = sag => sag * (longestSpan / RS) ** 2;
  const bareAt = tempF => stringingTable(conductor, RS, designH, load.wResultant, district.tempF, [tempF])[0];
  const sagStates = [
    { key: 'cold', label: `Cold, ${coldF} °F`, tempF: coldF, sagFt: inLongest(bareAt(coldF).sagFt) },
    { key: 'hot', label: `Hot, ${hotF} °F`, tempF: hotF, sagFt: inLongest(bareAt(hotF).sagFt) },
    { key: 'loaded', label: `${district.iceIn > 0 ? 'Ice and wind' : 'Wind'}, ${district.label} district`, tempF: district.tempF, sagFt: inLongest(designSag) },
  ];
  const largest = sagStates.reduce((most, state) => (state.sagFt > most.sagFt ? state : most));
  const groundClearanceFt = attachmentHeightFt === null ? null : attachmentHeightFt - largest.sagFt;

  // In the long run: creep makes the conductor longer for good, as if it were hotter by the strain over its expansion.
  const makerFinalSagFt = optionalNumber(config.makerFinalSagFt);
  if (makerFinalSagFt !== null && makerFinalSagFt <= 0) throw Object.assign(new Error('The final sag must be more than 0 ft, or blank.'), { field: 'maker-sag' });
  const strain = creepStrain(conductor, longer => bareAt(60 + longer / conductor.alpha).tensionLb);
  if (strain !== null) {
    const shift = strain / conductor.alpha;
    sagStates.forEach(state => {
      const weight = state.key === 'loaded' ? load.wResultant : conductor.weight;
      const H = changeOfStateTension(conductor, RS, designH, load.wResultant, district.tempF, weight, state.tempF + shift);
      state.longTermSagFt = inLongest(parabolicSag(weight, RS, H));
    });
  }
  const worst = strain === null ? null : sagStates.reduce((most, state) => (state.longTermSagFt > most.longTermSagFt ? state : most));
  const unknownSteel = conductor.kind === 'acsr' && !Number.isFinite(conductor.steelShare);
  const littleSteel = conductor.kind === 'aluminum' || (conductor.kind === 'acsr' && conductor.steelShare < STEEL_ENOUGH);
  const longTermSagFt = makerFinalSagFt ?? worst?.longTermSagFt ?? null;
  const longTerm = {
    from: makerFinalSagFt !== null ? 'maker' : worst ? 'allowance' : 'none',
    sagFt: longTermSagFt,
    label: makerFinalSagFt !== null ? '' : worst?.label ?? '',
    clearanceFt: attachmentHeightFt === null || longTermSagFt === null ? null : attachmentHeightFt - longTermSagFt,
    strain,
    // Why the sag can't be relied on yet: '', 'kind', 'steel', 'hot' or 'low'.
    open: makerFinalSagFt !== null ? (makerFinalSagFt < MAKER_SAG_LOW * largest.sagFt ? 'low' : '') : strain === null ? 'kind' : hotF < HOT_CREEP_F ? '' : unknownSteel ? 'steel' : littleSteel ? 'hot' : '',
  };
  const clearanceStatus = () => {
    if (groundClearanceFt === null || requiredClearanceFt === null) return 'info';
    // Without the maker's sag, a line that is too low before any creep is too low.
    if (longTerm.from !== 'maker' && groundClearanceFt < requiredClearanceFt) return 'fail';
    if (longTerm.from === 'maker' && longTerm.clearanceFt < requiredClearanceFt) return 'fail';
    return !longTerm.open && longTerm.clearanceFt >= requiredClearanceFt ? 'pass' : 'incomplete';
  };

  return {
    inputs: { conductor, rulingSpan: RS, district: districtKey, designTensionPct, stringingTemps: st, maxOperatingTempF, attachmentHeightFt, requiredClearanceFt, makerFinalSagFt },
    longestSpanFt: longestSpan,
    sagStates,
    maximumSag: { ...largest, spanFt: longestSpan },
    groundClearanceFt,
    longTerm,
    status: clearanceStatus(),
    rulingSpan: RS,
    district: { key: districtKey, ...district },
    loading: load,
    designTensionLb: designH,
    designMaxTensionLb: designMaxTension,
    unloaded60FPctUts: unloaded60Pct,
    designTensionPctUts: designTensionPct,
    designSagFt: designSag,
    designSupportTensionLb: designSupportTension,
    loadingCases,
    stringingTable: table,
    warnings,
  };
}
