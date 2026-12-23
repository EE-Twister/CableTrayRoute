import { getOneLine, getSiteData } from '../dataStore.mjs';
import { resolveCtForComponent } from './ctMetadata.mjs';
import { loadPower } from './loadPower.mjs';
import { voltageDistortionLimits } from './harmonicLimits.mjs';
import { parseSpectrum, spectrumProblem, spectrumWarnings, unreadSpectrumParts } from './harmonicSpectrum.mjs';
import { DRIVE_ORDERS, judgeResonance, orderName } from './resonanceRisk.mjs';
import { banksBeside, readCapacitorBank } from './drawnCapacitors.mjs';
import { joinSheetLinks } from './sheetLinkJoin.mjs';
import { siteValue } from './siteData.mjs';
import { resolveSystemFrequencyHz } from './systemFrequency.mjs';

export { parseSpectrum, spectrumWarnings, unreadSpectrumParts };

const limitForVoltage = kv => voltageDistortionLimits(kv).thd;

function pickValue(comp, key) {
  if (!comp || !key) return undefined;
  if (Object.prototype.hasOwnProperty.call(comp, key)) {
    return comp[key];
  }
  if (comp.props && typeof comp.props === 'object' && Object.prototype.hasOwnProperty.call(comp.props, key)) {
    return comp.props[key];
  }
  return undefined;
}

function pickFirst(comp, keys) {
  for (const key of keys) {
    const value = pickValue(comp, key);
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function truthyStudyFlag(value) {
  if (value === true) return true;
  if (value === false || value === undefined || value === null) return false;
  const text = String(value).trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'on'].includes(text);
}

function readLoadKw(comp) {
  const load = pickValue(comp, 'load');
  // The `load` of a drawn motor is its electrical input; a bare kW or hp is what it delivers.
  const drawn = Number(load?.kw ?? load?.P);
  return drawn > 0 ? drawn : loadPower({ ...comp, kw: pickFirst(comp, ['kw', 'kW', 'load_kw', 'rated_kw', 'output_kw']) }).inputKw;
}

function readVoltage(comp) {
  const volts = Number(pickFirst(comp, ['voltage', 'volts']));
  if (Number.isFinite(volts) && volts > 0) return volts;
  const kv = Number(pickFirst(comp, ['baseKV', 'kV', 'kv', 'rated_voltage_kv', 'ac_voltage_kv']));
  return Number.isFinite(kv) && kv > 0 ? kv * 1000 : 0;
}

function readPowerFactor(comp) {
  const value = Number(pickFirst(comp, ['power_factor', 'powerFactor', 'pf']));
  return Number.isFinite(value) && value > 0 && value <= 1 ? value : 0.9;
}

function readFundamentalCurrent(comp, voltageV, loadKw) {
  const direct = Number(pickFirst(comp, ['amps', 'current_a', 'currentA', 'full_load_amps', 'fla']));
  if (Number.isFinite(direct) && direct > 0) return direct;
  const pf = readPowerFactor(comp);
  return voltageV > 0 ? loadKw * 1000 / (Math.sqrt(3) * voltageV * pf) : 0;
}

function readArray(comp, keys) {
  const value = pickFirst(comp, keys);
  return Array.isArray(value) ? value : [];
}

/** Quality factor of a filter that names none, at its tuning order. */
export const DEFAULT_FILTER_Q = 30;

/**
 * Per-phase admittance of a single-tuned filter (a capacitor in series with a reactor) at harmonic h. Below
 * its tuning order it is still a capacitor, so it can resonate with the source there.
 *
 * XC = 1/b1, XL = XC/order^2 and R = XC/(q x order), so at the tuning order G = order x q x b1.
 *
 * @param {number} h harmonic order
 * @param {{ b1: number, order: number, q: number }} filter capacitor susceptance at the fundamental, tuning
 *   order and quality factor at the tuning order
 */
export function tunedFilterAdmittance(h, { b1, order, q }) {
  const xC1 = 1 / b1;
  const r = xC1 / (q * order);
  const x = h * xC1 / (order * order) - xC1 / h;
  const magnitudeSquared = r * r + x * x;
  return { g: r / magnitudeSquared, b: -x / magnitudeSquared };
}

/**
 * Estimate source-level current THD and screening voltage THD at one bus.
 * Capacitor kVAR and line-line voltage are converted explicitly to siemens:
 * B = Q_var / V_LL². This is not an IEEE 519 PCC compliance calculation; it
 * does not aggregate multiple sources or calculate current TDD.
 */
export function estimateHarmonicDistortion({
  lineVoltageV,
  fundamentalCurrentA,
  spectrum,
  shortCircuitMva,
  xrRatio = 10,
  capacitorBanks = [],
  filters = [],
}) {
  const V = Number(lineVoltageV);
  const I1 = Number(fundamentalCurrentA);
  if (!Number.isFinite(V) || V <= 0) throw new Error('lineVoltageV must be greater than zero');
  if (!Number.isFinite(I1) || I1 < 0) throw new Error('fundamentalCurrentA must be non-negative');

  const parsedSpectrum = spectrum && typeof spectrum === 'object' && !Array.isArray(spectrum)
    ? spectrum
    : parseSpectrum(spectrum);
  let harmonicCurrentSquared = 0;
  Object.entries(parsedSpectrum).forEach(([order, percent]) => {
    if (Number(order) > 1) harmonicCurrentSquared += (I1 * Number(percent) / 100) ** 2;
  });
  const ithd = I1 > 0 ? Math.sqrt(harmonicCurrentSquared) / I1 * 100 : 0;
  const spectrumIssues = spectrumWarnings(parsedSpectrum, spectrum);

  const scMva = Number(shortCircuitMva);
  if (!Number.isFinite(scMva) || scMva <= 0) {
    return {
      ithd: Number(ithd.toFixed(2)),
      vthd: null,
      evaluable: false,
      reason: 'Short-circuit MVA at the evaluation bus is required for voltage-distortion screening.',
      ...(spectrumIssues.length ? { warnings: spectrumIssues } : {}),
    };
  }

  const xr = Number.isFinite(Number(xrRatio)) && Number(xrRatio) > 0 ? Number(xrRatio) : 10;
  const z1Magnitude = (V * V) / (scMva * 1e6);
  const rSource = z1Magnitude / Math.sqrt(1 + xr * xr);
  const xSource = xr * rSource;
  const voltageSquared = V * V;
  const capacitorB1 = capacitorBanks.reduce((sum, cap) => {
    const kvar = Number(cap?.kvar) || 0;
    return sum + (kvar * 1000) / voltageSquared;
  }, 0);
  const tunedFilters = filters
    .map(filter => ({
      b1: (Number(filter?.kvar) || 0) * 1000 / voltageSquared,
      order: Number(filter?.order),
      q: Number(filter?.q) || DEFAULT_FILTER_Q
    }))
    .filter(filter => filter.order > 1 && filter.b1 > 0 && filter.q > 0);

  let harmonicVoltageSquared = 0;
  Object.entries(parsedSpectrum).forEach(([orderText, percent]) => {
    const h = Number(orderText);
    if (h <= 1) return;
    const ih = I1 * Number(percent) / 100;
    const xh = h * xSource;
    const sourceDenominator = rSource * rSource + xh * xh;
    const gSource = rSource / sourceDenominator;
    const bSource = -xh / sourceDenominator;
    let gTotal = gSource;
    let bTotal = bSource + h * capacitorB1;
    tunedFilters.forEach(filter => {
      const admittance = tunedFilterAdmittance(h, filter);
      gTotal += admittance.g;
      bTotal += admittance.b;
    });
    const yMagnitude = Math.hypot(gTotal, bTotal);
    const zMagnitude = yMagnitude > 0 ? 1 / yMagnitude : Number.POSITIVE_INFINITY;
    harmonicVoltageSquared += (ih * zMagnitude) ** 2;
  });

  const phaseVoltage = V / Math.sqrt(3);
  const vthd = Math.sqrt(harmonicVoltageSquared) / phaseVoltage * 100;
  return {
    ithd: Number(ithd.toFixed(2)),
    vthd: Number(vthd.toFixed(2)),
    evaluable: Number.isFinite(vthd),
    z1Ohm: Number(z1Magnitude.toFixed(6)),
    capacitorSusceptanceS: Number(capacitorB1.toFixed(9)),
    ...(spectrumIssues.length ? { warnings: spectrumIssues } : {}),
  };
}

/**
 * The capacitors beside each harmonic source: the ones listed on the source itself, or else the banks drawn on its
 * voltage level. A bank that is incomplete leaves the voltage of the source unchecked.
 * @param {any[]} comps
 * @returns {(comp: any, voltageV: number) => { capacitorBanks: any[], filters: any[], problem: string }}
 */
function capacitorReader(comps) {
  const { components } = joinSheetLinks(comps);
  const beside = banksBeside(components);
  const frequencyHz = resolveSystemFrequencyHz(components, { siteFrequencyHz: siteValue(getSiteData(), 'frequencyHz') });
  return (comp, voltageV) => {
    const capacitorBanks = [...readArray(comp, ['capacitors', 'capacitorBanks'])];
    const filters = [...readArray(comp, ['filters', 'harmonicFilters'])];
    if (capacitorBanks.length || filters.length) return { capacitorBanks, filters, problem: '' };
    const drawn = beside(comp.id).map(bank => readCapacitorBank(bank, { busKv: voltageV / 1000, frequencyHz }));
    const incomplete = drawn.find(bank => bank.problem);
    drawn.filter(bank => !bank.problem).forEach(({ kvar, reactorPct }) => {
      if (reactorPct) filters.push({ kvar, order: Math.sqrt(100 / reactorPct) }); else capacitorBanks.push({ kvar });
    });
    return { capacitorBanks, filters, problem: incomplete ? `The capacitor bank ${incomplete.label} ${incomplete.problem}, and a bank can multiply the distortion.` : '' };
  };
}

/**
 * Frequency‑domain harmonic study. For each component flagged as a harmonic
 * source, a reduced Thevenin model estimates source-level current THD and bus
 * voltage THD. IEEE 519 compliance requires aggregation at the PCC and current
 * TDD, which are outside this function's scope.
 *
 * @returns {Object<string,{ithd:number,vthd:number,limit:number,warning:boolean}>}
 */
export function runHarmonics() {
  const { sheets } = getOneLine();
  const comps = (Array.isArray(sheets[0]?.components)
    ? sheets.flatMap(s => s.components)
    : sheets).filter(c => c && c.type !== 'annotation' && c.type !== 'dimension');
  const results = {};
  const capacitorsBeside = capacitorReader(comps);

  comps.forEach(c => {
    if (!truthyStudyFlag(pickFirst(c, ['harmonicSource', 'harmonic_source']))) return;
    const spectrum = pickFirst(c, ['harmonics', 'harmonic_spectrum', 'spectrum']);
    const V = readVoltage(c);
    const P = readLoadKw(c);
    const I1 = readFundamentalCurrent(c, V, P);
    const scMVA = Number(pickFirst(c, ['scMVA', 'short_circuit_mva', 'thevenin_mva'])) || 0;
    const { capacitorBanks, filters, problem } = capacitorsBeside(c, V);
    const estimate = V > 0
      ? estimateHarmonicDistortion({
          lineVoltageV: V,
          fundamentalCurrentA: I1,
          spectrum,
          shortCircuitMva: scMVA,
          xrRatio: Number(pickFirst(c, ['xrRatio', 'x_r_ratio'])) || 10,
          capacitorBanks,
          filters,
        })
      : {
          ithd: 0,
          vthd: null,
          evaluable: false,
          reason: 'Line-line voltage at the evaluation bus is required for harmonic screening.',
        };
    // A spectrum that wasn't read whole is no 0%, and a bank that is incomplete is no missing bank.
    const unread = spectrumProblem(spectrum);
    if ((unread || problem) && estimate.evaluable) Object.assign(estimate, { vthd: null, evaluable: false, reason: unread || problem });
    const limit = limitForVoltage(V / 1000);
    const ct = resolveCtForComponent(c, comps);
    results[c.id] = {
      ithd: estimate.ithd,
      vthd: estimate.vthd,
      limit,
      warning: estimate.vthd === null ? null : estimate.vthd > limit,
      ct,
      calculationStatus: 'screening-only',
      pccAggregated: false,
      currentTddEvaluated: false,
      requiredInputs: [...new Set([...(estimate.evaluable ? [] : [estimate.reason]), ...(estimate.warnings || [])])],
      modelDetails: estimate,
    };
  });

  return results;
}

/**
 * Neutral current of one harmonic order, from the current of that order in each phase.
 *
 * "The sum of the three phase currents returns through the neutral conductor", and "if a system is not balanced,
 * then each harmonic can have positive, negative, and zero sequence components": Grady, Understanding Power System
 * Harmonics, sections 5.2 and 3.8,
 * https://web.ecs.baylor.edu/faculty/grady/understanding_power_system_harmonics_grady_april_2012.pdf
 * The phases of the 3rd, 6th, 9th ... are in step and add up. Those of any other order are 120° apart, so only equal
 * currents cancel. Each phase is taken with the same angle to its own voltage, because no angles are entered.
 * @param {number} order @param {number} a @param {number} b @param {number} c amperes
 */
function neutralOfOrder(order, a, b, c) {
  return order % 3 === 0 ? a + b + c : Math.sqrt(Math.max(0, a * a + b * b + c * c - a * b - b * c - c * a));
}

/**
 * Per-phase unbalanced harmonic study.
 *
 * Each harmonic source component may carry independent per-phase spectra via
 * `harmonicsA`, `harmonicsB`, and `harmonicsC` fields. The caller may also
 * supply a `phaseData` override map keyed by component id:
 *   { [id]: { harmonicsA?, harmonicsB?, harmonicsC? } }
 *
 * The neutral of a 4-wire system carries the sum of the three phase currents. This
 * function computes its harmonic RMS current and flags overload (neutral > 100 % of
 * phase FLA). The fundamental is taken as balanced, because each source has one current.
 *
 * @param {Object} [phaseData={}] Optional per-component per-phase override map.
 * @returns {Object<string,{
 *   phaseA:{ithd:number,vthd:number},
 *   phaseB:{ithd:number,vthd:number},
 *   phaseC:{ithd:number,vthd:number},
 *   neutral:{ithd_pct_of_phase:number,rms_amps:number,dominant_order:number,overload_warning:boolean},
 *   balanced:boolean,
 *   phase_imbalance_flag:boolean,
 *   limit:number,
 *   warning:boolean
 * }>}
 */
export function runHarmonicsUnbalanced(phaseData = {}) {
  const { sheets } = getOneLine();
  const comps = (Array.isArray(sheets[0]?.components)
    ? sheets.flatMap(s => s.components)
    : sheets).filter(c => c && c.type !== 'annotation' && c.type !== 'dimension');
  const results = {};
  const capacitorsBeside = capacitorReader(comps);

  comps.forEach(c => {
    if (!truthyStudyFlag(pickFirst(c, ['harmonicSource', 'harmonic_source']))) return;

    const V = readVoltage(c);
    const P = readLoadKw(c);
    const I1 = readFundamentalCurrent(c, V, P);
    const kv = V / 1000;

    // Per-phase spectra — fall back to balanced single spectrum
    const override = phaseData[c.id] || {};
    const baseSpectrum = pickFirst(c, ['harmonics', 'harmonic_spectrum', 'spectrum']);
    const compHarmonicsA = pickValue(c, 'harmonicsA');
    const compHarmonicsB = pickValue(c, 'harmonicsB');
    const compHarmonicsC = pickValue(c, 'harmonicsC');
    const typed = [override.harmonicsA ?? compHarmonicsA, override.harmonicsB ?? compHarmonicsB, override.harmonicsC ?? compHarmonicsC].map(spectrum => spectrum ?? baseSpectrum);
    const [specA, specB, specC] = typed.map(spectrum => parseSpectrum(spectrum));
    const unread = typed.map(spectrum => spectrumProblem(spectrum)).find(Boolean);
    const balanced = !override.harmonicsA && !override.harmonicsB && !override.harmonicsC
      && !compHarmonicsA && !compHarmonicsB && !compHarmonicsC;

    const scMVA = Number(pickFirst(c, ['scMVA', 'short_circuit_mva', 'thevenin_mva'])) || 0;
    const { capacitorBanks, filters, problem } = capacitorsBeside(c, V);
    const xrRatio = Number(pickFirst(c, ['xrRatio', 'x_r_ratio'])) || 10;

    // Compute ITHD and VTHD for a single phase spectrum
    function phaseResult(spectrum) {
      if (!(V > 0)) {
        return { ithd: 0, vthd: null };
      }
      const estimate = estimateHarmonicDistortion({
        lineVoltageV: V,
        fundamentalCurrentA: I1,
        spectrum,
        shortCircuitMva: scMVA,
        xrRatio,
        capacitorBanks,
        filters,
      });
      return { ithd: estimate.ithd, vthd: unread || problem ? null : estimate.vthd };
    }

    const phaseA = phaseResult(specA);
    const phaseB = phaseResult(specB);
    const phaseC = phaseResult(specC);

    // Neutral current: the sum of the three phase currents, order by order (neutralOfOrder).
    const allOrders = new Set([...Object.keys(specA), ...Object.keys(specB), ...Object.keys(specC)].map(Number).filter(h => h > 1));
    let neutralI2 = 0;
    let dominantOrder = 0;
    let dominantContrib = 0;
    allOrders.forEach(h => {
      const IAh = I1 * ((specA[h] || 0) / 100);
      const IBh = I1 * ((specB[h] || 0) / 100);
      const ICh = I1 * ((specC[h] || 0) / 100);
      const INh = neutralOfOrder(h, IAh, IBh, ICh);
      neutralI2 += INh * INh;
      if (INh > dominantContrib) { dominantContrib = INh; dominantOrder = h; }
    });
    const neutralRms = Math.sqrt(neutralI2);
    const neutralPct = I1 ? neutralRms / I1 * 100 : 0;

    // Phase imbalance: flag if per-phase ITHD range exceeds 10 percentage points
    const ithdValues = [phaseA.ithd, phaseB.ithd, phaseC.ithd];
    const ithdRange = Math.max(...ithdValues) - Math.min(...ithdValues);

    const limit = limitForVoltage(kv);
    const voltageThdValues = [phaseA.vthd, phaseB.vthd, phaseC.vthd].filter(Number.isFinite);
    const worstVthd = voltageThdValues.length ? Math.max(...voltageThdValues) : null;

    const ct = resolveCtForComponent(c, comps);
    results[c.id] = {
      phaseA,
      phaseB,
      phaseC,
      ct,
      neutral: {
        ithd_pct_of_phase: Number(neutralPct.toFixed(2)),
        rms_amps: Number(neutralRms.toFixed(2)),
        dominant_order: dominantOrder,
        overload_warning: neutralPct > 100
      },
      balanced,
      phase_imbalance_flag: ithdRange > 10,
      limit,
      warning: worstVthd === null ? null : worstVthd > limit,
      calculationStatus: 'screening-only',
      pccAggregated: false,
      currentTddEvaluated: false,
      requiredInputs: worstVthd === null
        ? [V > 0
            ? unread || problem || 'Short-circuit MVA at the evaluation bus is required for voltage-distortion screening.'
            : 'Line-line voltage at the evaluation bus is required for harmonic screening.']
        : [],
    };
  });

  return results;
}

/**
 * Frequency sweep — system impedance Z(h) vs harmonic order h.
 *
 * Models the Thevenin source (inductive, from scMVA) in parallel with
 * capacitor banks (untuned) or series-tuned LC filters (with quality factor Q).
 * Identifies parallel resonance peaks (impedance maxima) and series resonance
 * nulls (impedance minima from tuned filters), then classifies each by its
 * distance from the harmonic orders that the loads make (resonanceRisk.mjs).
 *
 * Normalization: Z_pu = Z_abs × ySrc1, so Z_pu = 1 at h=1 with no capacitors
 * (source inductor base). Peak Z_pu ≈ h_res × Q_system at parallel resonance.
 *
 * @param {object}  params
 * @param {number}  params.busVoltageKv    - Bus voltage (kV)
 * @param {number}  params.scMVA           - Short-circuit MVA at bus
 * @param {{mvar:number, kv?:number, tuneOrder?:number, qFactor?:number}[]} [params.capacitorBanks=[]]
 * @param {number}  [params.hMax=25]       - Maximum harmonic order to sweep
 * @param {number}  [params.qSystem=20]    - System quality factor (source damping)
 * @param {readonly number[]} [params.harmonicOrders] - Orders that the loads make; a peak is judged by its distance from them
 * @returns {{ sweep: {h:number,zPu:number}[], resonances: {hOrder:number,zPu:number,type:string,risk:string,nearestHarmonic:number,detuneRecommendation:string|null}[] }}
 */
export function frequencyScan({
  busVoltageKv = 13.8,
  scMVA = 100,
  capacitorBanks = [],
  hMax = 25,
  qSystem = 20,
  harmonicOrders = DRIVE_ORDERS
} = {}) {
  const kv    = Number(busVoltageKv) || 1;
  const sc    = Number(scMVA)        || 1;
  const Qsys  = Number(qSystem)      || 20;

  // Source short-circuit admittance at fundamental (MVAR/kV²)
  const ySrc1 = sc / (kv * kv);

  const banks = (capacitorBanks || []).map(b => {
    const bKv = Number(b.kv) || kv;
    return {
      b1: Number(b.mvar) / (bKv * bKv),   // fundamental cap susceptance (MVAR/kV²)
      ht: Number(b.tuneOrder) || 0,         // tuning order (0 = untuned)
      q:  Number(b.qFactor)  || DEFAULT_FILTER_Q          // filter quality factor
    };
  }).filter(b => b.b1 > 0);

  const hasCapacitors = banks.length > 0;

  // Compute complex admittance at harmonic order h; return { gTotal, bTotal }
  function admittance(h) {
    // Inductive source: Y_src = G_src - j·B_src
    const gSrc = ySrc1 / (h * Qsys);  // conductance (system losses)
    const bSrc = ySrc1 / h;            // inductive susceptance magnitude

    let gCap = 0;
    let bCap = 0;

    banks.forEach(({ b1, ht, q }) => {
      if (ht > 0) {
        const filter = tunedFilterAdmittance(h, { b1, order: ht, q });
        gCap += filter.g;
        bCap += filter.b;
      } else {
        bCap += b1 * h;       // untuned capacitor: purely capacitive
      }
    });

    // Total admittance: Y = (gSrc + gCap) + j(-bSrc + bCap)
    return { g: gSrc + gCap, b: -bSrc + bCap };
  }

  // Build sweep: Z_pu = ySrc1 / |Y_total|
  const sweep = [];
  const hEnd = Math.round(hMax * 10);
  for (let hi = 10; hi <= hEnd; hi++) {
    const h = hi / 10;
    const { g, b } = admittance(h);
    const yMag = Math.sqrt(g * g + b * b);
    const zPu  = yMag > 0 ? Math.round((ySrc1 / yMag) * 10000) / 10000 : 1e6;
    sweep.push({ h, zPu });
  }

  // Find local extrema → resonances
  const resonances = [];
  for (let i = 1; i < sweep.length - 1; i++) {
    const prev = sweep[i - 1].zPu;
    const curr = sweep[i].zPu;
    const next = sweep[i + 1].zPu;
    const h    = sweep[i].h;

    if (hasCapacitors && curr > prev && curr > next && curr > 1.0) {
      // Parallel resonance (impedance peak)
      const { risk: judged, nearest } = judgeResonance(h, harmonicOrders);
      const risk = judged === 'low' ? 'safe' : judged;
      const nearestHarmonic = nearest ?? Math.round(h);

      let rec = null;
      if (risk === 'danger') {
        rec = `Parallel resonance at order ${h.toFixed(1)} falls on the ${orderName(nearestHarmonic)} harmonic. Add a detuning reactor to move it away from this order.`;
      } else if (risk === 'caution') {
        rec = `Resonance at order ${h.toFixed(1)} is near the ${orderName(nearestHarmonic)} harmonic. Measure the harmonics, and consider detuning when that order is strong.`;
      }

      resonances.push({ hOrder: h, zPu: curr, type: 'parallel', risk, nearestHarmonic, detuneRecommendation: rec });
    }

    if (curr < prev && curr < next && banks.some(b => b.ht > 0)) {
      // Series resonance null (from tuned filter)
      resonances.push({ hOrder: h, zPu: curr, type: 'series', risk: 'safe', nearestHarmonic: Math.round(h), detuneRecommendation: null });
    }
  }

  return { sweep, resonances };
}
