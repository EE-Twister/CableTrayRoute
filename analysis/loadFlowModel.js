import componentLibrary from '../componentLibrary.json' with { type: 'json' };
import { normalizeVoltageToVolts, toBaseKV } from '../utils/voltage.js';
import { calculateTransformerImpedance } from '../utils/transformerImpedance.js';
import { computeImpedanceFromPerKm } from '../utils/cableImpedance.js';
import { cableLengthFt, drawnSymbolLengthFt } from '../utils/cableLength.mjs';
import { table9Impedance } from '../src/necTable9.mjs';
import { joinSheetLinks } from './sheetLinkJoin.mjs';
import { isSwitchOpen } from './switchState.mjs';
import { unusedSourceNotes } from './unusedSources.mjs';
import { createCableScheduleResolver, hasImpedance, isConductorSegment, toImpedance } from './drawnCableImpedance.mjs';
import { enteredPowerFactor, loadPower } from './loadPower.mjs';
import { joinSeriesPaths } from './loadFlowSeriesPaths.mjs';
import { assignedPhases, phasePowerShare } from './phaseShares.mjs';
import { MAX_RATING_MISMATCH, RATIO_TOLERANCE } from './shortCircuitNetwork.mjs';

const DEFAULT_COMPONENT_DEFINITIONS = [
  { type: 'bus', subtype: 'Bus' }
];

function compKey(type, subtype) {
  return subtype ? `${type}_${subtype}` : type;
}

function buildComponentTypeMap() {
  const map = new Map();
  const register = definition => {
    if (!definition || typeof definition !== 'object') return;
    const subtype = typeof definition.subtype === 'string' ? definition.subtype.trim() : '';
    if (!subtype) return;
    const baseType = (typeof definition.type === 'string' && definition.type.trim())
      || (typeof definition.category === 'string' && definition.category.trim())
      || subtype;
    const key = compKey(baseType, subtype);
    map.set(key, baseType);
    map.set(subtype, baseType);
    map.set(baseType, baseType);
  };

  const libraryDefs = Array.isArray(componentLibrary?.components)
    ? componentLibrary.components
    : [];
  libraryDefs.forEach(register);
  DEFAULT_COMPONENT_DEFINITIONS.forEach(register);
  return map;
}

const componentTypeBySubtype = buildComponentTypeMap();

function normalizePortIndex(port) {
  const idx = Number(port);
  return Number.isFinite(idx) ? idx : null;
}

function getTransformerPortRole(comp, portIndex) {
  if (!comp || (comp.type !== 'transformer' && !String(comp.subtype || '').includes('transformer'))) {
    return null;
  }
  const idx = normalizePortIndex(portIndex);
  if (idx === null) return null;
  if (comp.subtype === 'three_winding') {
    if (idx === 0) return 'primary';
    if (idx === 1) return 'secondary';
    if (idx === 2) return 'tertiary';
  }
  if (idx === 0) return 'primary';
  if (idx === 1) return 'secondary';
  if (idx === 2) return 'tertiary';
  return null;
}

function getTransformerConnectionSetting(comp, role) {
  if (!comp || !role) return null;
  const key = `${role}_connection`;
  const value = comp[key] ?? comp.props?.[key];
  return typeof value === 'string' ? value : null;
}

const ZERO_IMPEDANCE_TOLERANCE = 1e-9;

function isTransformerComponent(comp) {
  if (!comp) return false;
  if (comp.type === 'transformer') return true;
  const subtype = typeof comp.subtype === 'string' ? comp.subtype.toLowerCase() : '';
  return subtype.includes('transformer');
}

function parseNumeric(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const match = value.replace(/[,\s]+/g, ' ').match(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/);
    if (!match) return null;
    const num = Number.parseFloat(match[0]);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/**
 * Convert a stored voltage to kV. A field whose name says kV (kv_primary, baseKV,
 * prefault_voltage ...) is kV up to 1,500; volts fields are divided by 1,000 except
 * values of 100 or less, which older projects stored in kV. Without a field name, above
 * 100 is taken as volts.
 * @param {unknown} value
 * @param {string} [key]
 */
function toKVValue(value, key) {
  const num = parseNumeric(value);
  if (num === null) return null;
  if (key && (/kv/i.test(key) || key === 'prefault_voltage')) return num > 1500 ? num / 1000 : num;
  return num > 100 ? num / 1000 : num;
}

function pickNestedValue(comp, key) {
  if (!comp || !key) return undefined;
  if (Object.prototype.hasOwnProperty.call(comp, key)) return comp[key];
  if (comp.props && Object.prototype.hasOwnProperty.call(comp.props, key)) return comp.props[key];
  if (comp.parameters && Object.prototype.hasOwnProperty.call(comp.parameters, key)) return comp.parameters[key];
  return undefined;
}

const transformerVoltageKeysByRole = {
  primary: ['volts_primary', 'voltage_primary', 'primary_voltage', 'volts_hv', 'voltage'],
  secondary: ['volts_secondary', 'voltage_secondary', 'secondary_voltage', 'volts_lv', 'voltage'],
  tertiary: ['volts_tv', 'volts_tertiary', 'tertiary_voltage', 'volts_lv', 'voltage']
};

const transformerKvaKeysByRole = {
  primary: ['kva_primary', 'kva_hv', 'kva'],
  secondary: ['kva_secondary', 'kva_lv', 'kva'],
  tertiary: ['kva_tertiary', 'kva_tv', 'kva']
};

const transformerMvaKeysByRole = {
  primary: ['mva_primary', 'mva_hv', 'mva'],
  secondary: ['mva_secondary', 'mva_lv', 'mva'],
  tertiary: ['mva_tertiary', 'mva_tv', 'mva']
};

const transformerPercentKeysByRole = {
  primary: ['percent_primary', 'percent_z', 'z_percent'],
  secondary: ['percent_secondary', 'percent_z', 'z_percent'],
  tertiary: ['percent_tertiary', 'percent_z', 'z_percent']
};

function getTransformerSideVoltage(comp, role) {
  const roleKeys = transformerVoltageKeysByRole[role] || [];
  const candidates = [...roleKeys, 'voltage', 'volts', 'baseKV'];
  for (const key of candidates) {
    const kv = toKVValue(pickNestedValue(comp, key), key);
    if (kv) return kv;
  }
  return null;
}

function getTransformerPercent(comp, role) {
  const roleKeys = transformerPercentKeysByRole[role] || [];
  const candidates = [...roleKeys, 'percent_z'];
  for (const key of candidates) {
    const percent = parseNumeric(pickNestedValue(comp, key));
    if (percent !== null) return percent;
  }
  return null;
}

function getTransformerKva(comp, role) {
  const kvaKeys = transformerKvaKeysByRole[role] || [];
  const kvaCandidates = [...kvaKeys, 'kva'];
  for (const key of kvaCandidates) {
    const kva = parseNumeric(pickNestedValue(comp, key));
    if (kva !== null) return kva;
  }
  const mvaKeys = transformerMvaKeysByRole[role] || [];
  const mvaCandidates = [...mvaKeys, 'mva'];
  for (const key of mvaCandidates) {
    const mva = parseNumeric(pickNestedValue(comp, key));
    if (mva !== null) return mva * 1000;
  }
  return null;
}

function getTransformerXr(comp) {
  return parseNumeric(pickNestedValue(comp, 'xr_ratio')) ?? parseNumeric(pickNestedValue(comp, 'xr'));
}

const threeWindingPairPercentKeys = {
  'primary-secondary': 'z_hv_lv_percent',
  'primary-tertiary': 'z_hv_tv_percent',
  'secondary-tertiary': 'z_lv_tv_percent'
};

/**
 * Nameplate %Z between two windings and the kVA it is on. A three-winding nameplate gives one %Z per
 * winding pair, on the smaller of the two ratings, as the short-circuit study reads it.
 */
function getTransformerPairRating(comp, fromRole, toRole) {
  const roles = [fromRole, toRole].filter(Boolean);
  const pair = ['primary', 'secondary', 'tertiary'].filter(role => roles.includes(role));
  const pairKey = threeWindingPairPercentKeys[(pair.length === 2 ? pair : ['primary', 'secondary']).join('-')];
  const pairPercent = parseNumeric(pickNestedValue(comp, pairKey));
  if (pairPercent !== null) {
    const ratings = (pair.length === 2 ? pair : ['primary', 'secondary'])
      .map(role => getTransformerKva(comp, role))
      .filter(kva => kva !== null && kva > 0);
    if (ratings.length) return { percent: pairPercent, kva: Math.min(...ratings) };
  }
  const rolePriority = [...new Set([...roles, 'primary', 'secondary', 'tertiary'])];
  const first = read => rolePriority.map(role => read(comp, role)).find(value => value !== null) ?? null;
  return { percent: first(getTransformerPercent), kva: first(getTransformerKva) };
}

function isZeroImpedance(impedance) {
  if (!impedance || typeof impedance !== 'object') return true;
  const r = parseNumeric(impedance.r) ?? 0;
  const x = parseNumeric(impedance.x) ?? 0;
  return Math.abs(r) < ZERO_IMPEDANCE_TOLERANCE && Math.abs(x) < ZERO_IMPEDANCE_TOLERANCE;
}

function normalizeImpedance(impedance) {
  if (!impedance || typeof impedance !== 'object') return { r: 0, x: 0 };
  const r = parseNumeric(impedance.r) ?? 0;
  const x = parseNumeric(impedance.x) ?? 0;
  return { r, x };
}

function determineSideKV(comp, role, bus) {
  const kv = role ? getTransformerSideVoltage(comp, role) : null;
  if (kv) return kv;
  if (bus && Number.isFinite(bus.baseKV) && bus.baseKV > 0) return bus.baseKV;
  const fallback = toKVValue(pickNestedValue(comp, 'voltage') ?? pickNestedValue(comp, 'volts'));
  return fallback ?? null;
}

/** Nameplate kVA to load a transformer against: the first rating found on any winding. */
function getTransformerRatedKva(comp) {
  if (!isTransformerComponent(comp)) return undefined;
  for (const role of ['primary', 'secondary', 'tertiary']) {
    const kva = getTransformerKva(comp, role);
    if (kva !== null && kva > 0) return kva;
  }
  return undefined;
}

/** A winding rated within this ratio of the bus it is on counts as that bus's winding. */
const WINDING_VOLTAGE_MATCH = 1.25;

/**
 * Series ohms of a transformer branch from its nameplate %Z, on the from-bus side, which is the side the
 * solver puts branch ohms in per unit on. The winding is picked by voltage, not by field order: the
 * one-line stores its own ohms on the low side, and a 480 V value read as 13.8 kV ohms is 827 times too small.
 * %Z is on the rated voltages. The solver takes the branch ohms past the tap, so where the rated ratio is a tap,
 * the ohms of the from winding are divided by its square, which leaves %Z on the rated voltage of the other winding.
 */
function deriveTransformerImpedance(comp, fromRole, toRole, fromBus, ratedRatio) {
  if (!isTransformerComponent(comp)) return null;
  const { percent, kva } = getTransformerPairRating(comp, fromRole, toRole);
  if (percent === null || !kva) return null;
  if (ratedRatio?.used) {
    const voltageKV = ratedRatio.fromRatedKV / ratedRatio.ratio;
    return calculateTransformerImpedance({ kva, percentZ: percent, voltageKV, xrRatio: getTransformerXr(comp) }) || null;
  }
  const windings = ['primary', 'secondary', 'tertiary']
    .map(role => getTransformerSideVoltage(comp, role))
    .filter(kv => kv > 0);
  const busKV = Number(fromBus?.baseKV);
  let kv = null;
  if (busKV > 0) {
    const mismatch = value => Math.max(value / busKV, busKV / value);
    const nearest = windings.reduce((best, value) => (best === null || mismatch(value) < mismatch(best) ? value : best), null);
    kv = nearest !== null && mismatch(nearest) <= WINDING_VOLTAGE_MATCH ? nearest : busKV;
  } else {
    kv = (fromRole && getTransformerSideVoltage(comp, fromRole)) || Math.max(0, ...windings);
  }
  if (!kv) return null;
  return calculateTransformerImpedance({ kva, percentZ: percent, voltageKV: kv, xrRatio: getTransformerXr(comp) }) || null;
}

const voltageMismatch = (a, b) => Math.max(a / b, b / a);

/** The voltage entered for one winding, or null. `voltage` and `baseKV` don't say which winding they are for. */
function ratedWindingKV(comp, role) {
  const keys = transformerVoltageKeysByRole[role].filter(key => key !== 'voltage' && !(role === 'tertiary' && key === 'volts_lv'));
  return keys.map(key => toKVValue(pickNestedValue(comp, key), key)).find(kv => kv > 0) ?? null;
}

/**
 * The rated voltages of the two windings a branch joins, against the voltages of its buses. A 13.8/0.48 kV unit on
 * a 13.2 kV bus gives 459 V, not 480 V: in per unit it is an ideal ratio of (13.8/13.2) / (0.48/0.48) ahead of its
 * impedance, the off-nominal turns ratio of Stevenson, Elements of Power System Analysis, example 8.3
 * (https://tbc-python.fossee.in/convert-notebook/Elements_of_Power_System_Analysis_by_W.D._Stevenson,_Jr./ChapterNo08_1.ipynb).
 * The windings are the ones the wires are drawn to, or the other way round where only that fits the voltages.
 * A rating more than 20 % from its bus is a wrong entry, as in the short-circuit study, and is not used.
 * @returns {{ ratio: number, used: boolean, fromRatedKV: number, toRatedKV: number, toScale: number } | null}
 */
function transformerRatedRatio(comp, fromRole, toRole, fromBus, toBus) {
  if (!isTransformerComponent(comp)) return null;
  const [fromKV, toKV] = [Number(fromBus?.baseKV), Number(toBus?.baseKV)];
  if (!(fromKV > 0) || !(toKV > 0)) return null;
  const windings = WINDINGS.map(role => ({ role, kv: ratedWindingKV(comp, role) })).filter(winding => winding.kv !== null);
  const pairs = windings.flatMap(from => windings.filter(to => to !== from)
    .map(to => ({ from, to, apart: Math.max(voltageMismatch(from.kv, fromKV), voltageMismatch(to.kv, toKV)) - 1 })));
  const closest = list => list.reduce((best, pair) => (!best || pair.apart < best.apart ? pair : best), null);
  const isAt = (winding, role) => !role || winding.role === role;
  const drawn = closest(pairs.filter(({ from, to }) => isAt(from, fromRole) && isAt(to, toRole)));
  const turned = closest(pairs.filter(({ from, to }) => isAt(to, fromRole) && isAt(from, toRole)));
  const fits = pair => Boolean(pair) && pair.apart <= MAX_RATING_MISMATCH;
  const pair = fits(drawn) || !fits(turned) ? drawn : turned;
  if (!pair) return null;
  const toScale = pair.to.kv / toKV;
  const ratio = pair.from.kv / fromKV / toScale;
  return {
    ratio: Math.abs(ratio - 1) < RATIO_TOLERANCE ? 1 : ratio,
    used: fits(pair),
    fromRatedKV: pair.from.kv,
    toRatedKV: pair.to.kv,
    toScale
  };
}

const kvText = kv => String(Number(Number(kv).toPrecision(5)));

/** What the result says about a transformer rated for other voltages than those of its buses. */
function ratedRatioWarning(comp, rated, fromBus, toBus, explicitTap) {
  if (!rated || (rated.used && rated.ratio === 1)) return null;
  const name = `Transformer ${describeComponent(comp)}`;
  const isRated = `${name} is rated ${kvText(rated.fromRatedKV)}/${kvText(rated.toRatedKV)} kV but joins buses of ${kvText(fromBus.baseKV)} and ${kvText(toBus.baseKV)} kV.`;
  if (!rated.used) return `${isRated} That is more than ${MAX_RATING_MISMATCH * 100}% apart, so the study used the ratio of the buses. Correct the transformer or the bus voltage.`;
  const change = (1 / rated.ratio - 1) * 100;
  const tapped = Number(explicitTap?.ratio ?? explicitTap ?? 1) !== 1 ? ' Its tap setting comes on top of that.' : '';
  return `${isRated} The study used the rated ratio of ${(rated.fromRatedKV / rated.toRatedKV).toFixed(3)} in place of ${(fromBus.baseKV / toBus.baseKV).toFixed(3)}, which ${change > 0 ? 'raises' : 'lowers'} the voltage at ${describeComponent(toBus)} by ${Math.abs(change).toFixed(1)}%.${tapped}`;
}

/** The solver's tap for a branch: the entered tap times the rated ratio. */
function combineTap(tap, ratio) {
  if (ratio === 1) return tap;
  return tap && typeof tap === 'object' ? { ...tap, ratio: tap.ratio * ratio } : (tap ?? 1) * ratio;
}

function toNumber(value, scale = 1) {
  const num = Number(value);
  return Number.isFinite(num) ? num * scale : 0;
}

function parseBooleanFlag(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (!normalized) return null;
    if (['true', 't', 'yes', 'y', '1', 'on'].includes(normalized)) return true;
    if (['false', 'f', 'no', 'n', '0', 'off'].includes(normalized)) return false;
  }
  return null;
}

function parsePowerFactorValue(raw) {
  if (raw === null || raw === undefined) return null;
  let value = raw;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.endsWith('%')) {
      value = trimmed.slice(0, -1);
    } else {
      value = trimmed;
    }
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric === 0) return null;
  let normalized = numeric;
  if (Math.abs(normalized) > 1) normalized /= 100;
  if (!Number.isFinite(normalized) || normalized === 0) return null;
  const magnitude = Math.abs(normalized);
  if (magnitude <= 0 || magnitude > 1) return null;
  const sign = normalized < 0 ? -1 : 1;
  return { magnitude, sign };
}

function extractPowerFactor(record) {
  if (!record || typeof record !== 'object') return null;
  const fields = [record.pf, record.power_factor, record.powerFactor];
  for (const raw of fields) {
    const parsed = parsePowerFactorValue(raw);
    if (parsed) return parsed;
  }
  return null;
}

function resolveReactiveSign(record, pfSign = 1) {
  let sign = pfSign < 0 ? -1 : 1;
  if (!record || typeof record !== 'object') return sign;
  const leadLagCandidates = [
    record.pf_lead_lag,
    record.pfLeadLag,
    record.power_factor_lead_lag,
    record.powerFactorLeadLag,
    record.leadLag,
    record.lead_lag,
    record.powerFactorMode,
    record.power_factor_mode,
    record.pf_mode,
    record.pfMode
  ];
  for (const candidate of leadLagCandidates) {
    if (typeof candidate !== 'string') continue;
    const normalized = candidate.trim().toLowerCase();
    if (!normalized) continue;
    if (normalized.includes('lead')) {
      sign = -1;
    } else if (normalized.includes('lag')) {
      sign = 1;
    }
  }
  const leadingFlags = [
    record.leading,
    record.isLeading,
    record.pf_leading,
    record.pfLeading,
    record.power_factor_leading,
    record.powerFactorLeading
  ];
  for (const flag of leadingFlags) {
    const parsed = parseBooleanFlag(flag);
    if (parsed === true) {
      sign = -1;
    }
  }
  const laggingFlags = [
    record.lagging,
    record.isLagging,
    record.pf_lagging,
    record.pfLagging,
    record.power_factor_lagging,
    record.powerFactorLagging
  ];
  for (const flag of laggingFlags) {
    const parsed = parseBooleanFlag(flag);
    if (parsed === true) {
      sign = 1;
    }
  }
  const signFields = [
    record.kvar_sign,
    record.kvarSign,
    record.q_sign,
    record.qSign,
    record.reactive_sign,
    record.reactiveSign
  ];
  for (const raw of signFields) {
    if (raw === null || raw === undefined) continue;
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase();
      if (!normalized) continue;
      if (normalized === 'lead' || normalized === 'leading' || normalized === 'capacitive') {
        sign = -1;
        break;
      }
      if (normalized === 'lag' || normalized === 'lagging' || normalized === 'inductive') {
        sign = 1;
        break;
      }
    }
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric !== 0) {
      sign = numeric > 0 ? 1 : -1;
      break;
    }
  }
  return sign;
}

function isReactiveAuthoritative(record, directProvided) {
  if (!record || typeof record !== 'object') return directProvided;
  const authoritativeFlags = [
    record.kvar_authoritative,
    record.kvarAuthoritative,
    record.reactive_authoritative,
    record.reactiveAuthoritative,
    record.q_authoritative,
    record.qAuthoritative,
    record.kvar_locked,
    record.kvarLocked,
    record.reactive_locked,
    record.reactiveLocked,
    record.kvar_manual,
    record.kvarManual,
    record.q_manual,
    record.qManual
  ];
  for (const flag of authoritativeFlags) {
    const parsed = parseBooleanFlag(flag);
    if (parsed === true) return true;
    if (parsed === false) return false;
  }
  return directProvided;
}

function deriveReactiveFromPF(kw, record) {
  const pf = extractPowerFactor(record);
  if (!pf) return 0;
  const kwAbs = Math.abs(Number(kw) || 0);
  if (!kwAbs) return 0;
  const kva = kwAbs / pf.magnitude;
  if (!Number.isFinite(kva)) return 0;
  const squaredDelta = kva * kva - kwAbs * kwAbs;
  if (!Number.isFinite(squaredDelta) || squaredDelta <= 0) return 0;
  const kvarMag = Math.sqrt(squaredDelta);
  if (!Number.isFinite(kvarMag) || !kvarMag) return 0;
  const sign = resolveReactiveSign(record, pf.sign);
  const kvar = kvarMag * sign;
  return Number.isFinite(kvar) ? kvar : 0;
}

function addPQ(target, addition) {
  if (!addition) return target;
  const out = target && typeof target === 'object' ? { ...target } : {};
  if (addition.kw !== undefined) out.kw = toNumber(out.kw) + addition.kw;
  if (addition.kvar !== undefined) out.kvar = toNumber(out.kvar) + addition.kvar;
  return out;
}

function transformerNamedValue(comp, key) {
  if (comp && Object.prototype.hasOwnProperty.call(comp, key)) return comp[key];
  if (comp?.props && Object.prototype.hasOwnProperty.call(comp.props, key)) return comp.props[key];
  if (comp?.parameters && Object.prototype.hasOwnProperty.call(comp.parameters, key)) return comp.parameters[key];
  return undefined;
}

function parseStrictTransformerNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function finiteNonnegativeTransformerValue(comp, key) {
  const raw = transformerNamedValue(comp, key);
  if (raw === undefined) return null;
  const value = parseStrictTransformerNumber(raw);
  if (value === null || value < 0) throw new TypeError(`Transformer ${key} must be a finite non-negative number.`);
  return value;
}

function normalizeTransformerTap(tap) {
  if (tap === undefined) return undefined;
  if (tap === null) throw new TypeError('Transformer tap must be a positive finite ratio or object.');
  if (typeof tap === 'number' || typeof tap === 'string') {
    const ratio = parseStrictTransformerNumber(tap);
    if (ratio === null || ratio <= 0) throw new TypeError('Transformer tap ratio must be a positive finite number.');
    return ratio;
  }
  if (typeof tap !== 'object' || Array.isArray(tap)) throw new TypeError('Transformer tap must be a positive finite ratio or object.');
  const normalized = { ...tap };
  if (Object.prototype.hasOwnProperty.call(tap, 'ratio')) {
    normalized.ratio = parseStrictTransformerNumber(tap.ratio);
    if (normalized.ratio === null || normalized.ratio <= 0) throw new TypeError('Transformer tap ratio must be a positive finite number.');
  } else normalized.ratio = 1;
  if (Object.prototype.hasOwnProperty.call(tap, 'angle')) {
    normalized.angle = parseStrictTransformerNumber(tap.angle);
    if (normalized.angle === null || normalized.angle < -360 || normalized.angle > 360) throw new TypeError('Transformer tap angle must be finite and within -360 through 360 degrees.');
  }
  return normalized;
}

function transformerTapValue(comp) {
  for (const key of ['tap', 'tap_ratio', 'tapRatio']) {
    if (comp && Object.prototype.hasOwnProperty.call(comp, key)) return comp[key];
    if (comp?.props && Object.prototype.hasOwnProperty.call(comp.props, key)) return comp.props[key];
    if (comp?.parameters && Object.prototype.hasOwnProperty.call(comp.parameters, key)) return comp.parameters[key];
  }
  return undefined;
}

function transformerElectricalExtras(comp, fromBus, ratedRatio) {
  if (!isTransformerComponent(comp)) return { shunt: cloneData(comp?.shunt), tap: cloneData(comp?.tap ?? comp?.tap_ratio ?? comp?.tapRatio ?? comp?.props?.tap ?? comp?.props?.tap_ratio ?? comp?.props?.tapRatio) };
  const coreLossKw = finiteNonnegativeTransformerValue(comp, 'coreLossKw');
  const magnetizingKvar = finiteNonnegativeTransformerValue(comp, 'magnetizingKvar');
  const phaseShiftRaw = transformerNamedValue(comp, 'phaseShiftDeg');
  const phaseShiftDeg = phaseShiftRaw === undefined ? null : parseStrictTransformerNumber(phaseShiftRaw);
  if (phaseShiftRaw !== undefined && (phaseShiftDeg === null || phaseShiftDeg < -180 || phaseShiftDeg > 180)) throw new TypeError('Transformer phaseShiftDeg must be finite and within -180 through 180 degrees.');
  const explicitShunt = comp.shunt ?? comp.props?.shunt ?? comp.parameters?.shunt;
  if ((coreLossKw !== null || magnetizingKvar !== null) && explicitShunt && typeof explicitShunt === 'object' && Object.keys(explicitShunt).length) throw new TypeError('Transformer named losses cannot be combined with an explicit shunt.');
  const explicitTap = transformerTapValue(comp);
  if (phaseShiftDeg !== null && explicitTap && typeof explicitTap === 'object' && explicitTap.angle !== undefined) throw new TypeError('Transformer phaseShiftDeg cannot be combined with an explicit tap angle.');
  let shunt = cloneData(explicitShunt);
  if (coreLossKw !== null || magnetizingKvar !== null) {
    const baseKV = Number(fromBus?.baseKV);
    if (!Number.isFinite(baseKV) || baseKV <= 0) throw new TypeError('Transformer named losses require a positive primary bus baseKV.');
    const baseV2 = (baseKV * (ratedRatio?.used ? ratedRatio.toScale : 1)) ** 2;
    // Named no-load losses are represented on the transformer's internal
    // post-tap side; the branch solver applies the 1/|tap|² conversion.
    shunt = {
      from: {
        ...(coreLossKw !== null ? { g: coreLossKw / (1000 * baseV2) } : {}),
        ...(magnetizingKvar !== null ? { b: -magnetizingKvar / (1000 * baseV2) } : {})
      }
    };
  }
  let tap = normalizeTransformerTap(explicitTap);
  if (phaseShiftDeg !== null) {
    if (tap === undefined || tap === null) tap = { ratio: 1 };
    else if (typeof tap !== 'object' || Array.isArray(tap)) throw new TypeError('Transformer tap must be a number or object when phaseShiftDeg is supplied.');
    tap = { ...tap, angle: -phaseShiftDeg };
  }
  return { shunt, tap, coreLossKw, magnetizingKvar, phaseShiftDeg };
}

function phaseAssignmentForComponent(comp) {
  const props = comp?.props && typeof comp.props === 'object' ? comp.props : {};
  const value = comp?.phase
    ?? comp?.phase_assignment
    ?? comp?.phaseAssignment
    ?? props.phase
    ?? props.phase_assignment
    ?? props.phaseAssignment;
  if (Array.isArray(value)) return value;
  return typeof value === 'string' ? value : '';
}

function attachPhaseAssignment(pq, comp) {
  const phase = phaseAssignmentForComponent(comp);
  if (!phase || (Array.isArray(phase) && !phase.length)) return pq;
  return { ...pq, phase };
}

function addPhaseAwarePQ(target, addition) {
  if (!addition) return target;
  if (!target) return addition;
  const phaseAware = Boolean(
    addition.phase
    || addition.phase_assignment
    || addition.phaseAssignment
    || (addition.phases && typeof addition.phases === 'object')
  );
  if (Array.isArray(target)) return [...target, addition];
  return phaseAware ? [target, addition] : addPQ(target, addition);
}

const MAX_PQ_TRAVERSAL_NODES = 20000;

function extractPQ(source) {
  if (source === null || source === undefined) return null;
  const stack = [source];
  const visited = new WeakSet();
  let visitedNodes = 0;
  let total = null;

  while (stack.length) {
    const current = stack.pop();
    if (current === null || current === undefined) continue;
    if (typeof current === 'number') {
      const kw = toNumber(current);
      if (kw) total = addPQ(total, { kw, kvar: 0 });
      continue;
    }
    if (typeof current !== 'object') continue;
    if (visited.has(current)) continue;
    visited.add(current);
    visitedNodes += 1;
    if (visitedNodes > MAX_PQ_TRAVERSAL_NODES) {
      throw new RangeError(`Load-flow PQ data exceeds maximum supported nesting depth (${MAX_PQ_TRAVERSAL_NODES} object nodes).`);
    }

    if (Array.isArray(current)) {
      current.forEach(item => stack.push(item));
      continue;
    }

    let kw = toNumber(current.kw ?? current.kW ?? current.P ?? current.p);
    if (!kw) kw = toNumber(current.watts, 0.001) || toNumber(current.hp, 0.746);
    const directKvar = current.kvar ?? current.kVAr ?? current.Q ?? current.q;
    const kvarProvided = directKvar !== undefined;
    const kvarAuthoritative = isReactiveAuthoritative(current, kvarProvided);
    let kvar = 0;
    if (kvarProvided && kvarAuthoritative) {
      kvar += toNumber(directKvar);
    }
    if ((!kvarAuthoritative || !kvarProvided) && kw) {
      const derived = deriveReactiveFromPF(kw, current);
      if (derived) kvar += derived;
    }
    if (kw || kvar) {
      total = addPQ(total, { kw, kvar });
      continue;
    }

    Object.keys(current).forEach(key => {
      const child = current[key];
      if (!child || typeof child !== 'object') return;
      stack.push(child);
    });
  }

  return total;
}

function extractExplicitPhasePQ(sources) {
  const phases = {};
  let hasPhaseData = false;
  sources.forEach(source => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return;
    const phaseSource = source.phases && typeof source.phases === 'object'
      ? source.phases
      : source;
    ['A', 'B', 'C'].forEach(phase => {
      const value = phaseSource[phase] ?? phaseSource[phase.toLowerCase()];
      if (value === null || value === undefined) return;
      const pq = extractPQ(value);
      if (!pq) return;
      phases[phase] = addPQ(phases[phase], pq);
      hasPhaseData = true;
    });
  });
  return hasPhaseData ? { phases } : null;
}

function isLoadDevice(comp) {
  const type = String(comp?.type || '').toLowerCase();
  const subtype = String(comp?.subtype || '').toLowerCase();
  return type.includes('load') || subtype.includes('load');
}

/** The One-Line's "Motor" symbol, which keeps its nameplate in rated_hp, rated_kw, full_load_pf and so on. */
function isMotorSymbol(comp) {
  return [comp?.type, comp?.subtype].some(kind => String(kind || '').trim().toLowerCase() === 'motor');
}

/** A "Motor" symbol as a load record. Its rated kW is the same rating as its hp, so it counts only without one. */
function motorSymbolRecord(comp) {
  const record = { ...(comp.props || {}), ...comp, props: undefined };
  if (!(Number(record.rated_hp ?? record.hp) > 0) && !(Number(record.kw ?? record.kW) > 0)) record.kw = record.rated_kw;
  const pf = enteredPowerFactor(record);
  return pf === null ? record : { ...record, pf };
}

/** 1 for a capacitor symbol, -1 for a reactor symbol, 0 for anything else. */
function shuntVarSign(comp) {
  const kinds = [comp?.type, comp?.subtype].map(kind => String(kind || '').trim().toLowerCase());
  if (kinds.some(kind => kind.includes('capacitor'))) return 1;
  return kinds.includes('reactor') || kinds.some(kind => kind.includes('shunt_reactor')) ? -1 : 0;
}

const SHUNT_KVAR_KEYS = ['rated_kvar', 'kvar', 'kVAr', 'reactive_power_kvar', 'kvar_absorb'];
/** A capacitor may run up to 110 % of its rated voltage (IEEE Std 18), and one rated for 480 V is also used on 208 V. */
const SHUNT_VOLTAGE_RANGE = { min: 0.4, max: 1.2 };

/** Rated kvar of a capacitor or reactor symbol, all steps in, without its sign. */
function shuntRatedKvar(comp) {
  const entered = SHUNT_KVAR_KEYS.map(key => pickNestedValue(comp, key)).find(value => parseNumeric(value) !== null);
  return Math.abs(parseNumeric(entered ?? pickNestedValue(comp, 'shunt')?.kvar) ?? 0);
}

/**
 * A capacitor or reactor symbol as a shunt on its bus, in siemens: B = Q / V² at its rated voltage, so its kvar
 * follow the square of the voltage it sees.
 */
function shuntDeviceAdmittance(comp, bus, warnings) {
  const kvar = shuntRatedKvar(comp);
  const busKV = Number(bus.baseKV);
  if (!kvar || !(busKV > 0)) return null;
  const rated = ['rated_kv', 'rated_voltage_kv'].map(key => toKVValue(pickNestedValue(comp, key), key)).find(kv => kv > 0) ?? busKV;
  const ratio = busKV / rated;
  const believable = ratio >= SHUNT_VOLTAGE_RANGE.min && ratio <= SHUNT_VOLTAGE_RANGE.max;
  const name = describeComponent(comp);
  if (!believable) warnings.push(`${name} is rated ${kvText(rated)} kV but is on a ${kvText(busKV)} kV bus. The study took its ${kvText(kvar)} kvar at the bus voltage. Correct its rated voltage.`);
  else if (Math.abs(ratio - 1) > 0.05) warnings.push(`${name} is rated ${kvText(kvar)} kvar at ${kvText(rated)} kV, which is ${kvText(kvar * ratio ** 2)} kvar at ${kvText(busKV)} kV.`);
  return { g: 0, b: (shuntVarSign(comp) * kvar) / 1000 / (believable ? rated : busKV) ** 2 };
}

const addAdmittance = (a, b) => ({ g: (Number(a?.g) || 0) + b.g, b: (Number(a?.b) || 0) + b.b });

/**
 * Add a shunt to a bus. `g` and `b` are what the balanced study uses. Where a shunt is assigned to phases, `phases`
 * holds the siemens each phase of an A/B/C study sees.
 */
function addBusShunt(shunt, admittance, phases) {
  const total = { ...(shunt || {}), ...addAdmittance(shunt, admittance) };
  if (!phases.length && !shunt?.phases) return total;
  total.phases = Object.fromEntries(['A', 'B', 'C'].map(phase => {
    // Siemens of one phase are three times its share: B = Q_phase / V_LN². The share acts on S = V²Y*, so on Y it is conjugated.
    const share = phasePowerShare(phases, phase);
    const own = {
      g: 3 * (admittance.g * share.re + admittance.b * share.im),
      b: 3 * (admittance.b * share.re - admittance.g * share.im)
    };
    return [phase, addAdmittance(shunt?.phases ? shunt.phases[phase] : shunt, own)];
  }));
  return total;
}

const RATING_KEYS = ['kw', 'kW', 'load_kw', 'power_kw', 'kva', 'kVA', 'hp', 'horsepower', 'watts', 'rated_hp', 'rated_kw', 'kvar', 'kVAr'];

/** Whether a number is entered in any of a load's power fields. */
function hasPowerEntry(comp) {
  return RATING_KEYS.some(key => parseNumeric(pickNestedValue(comp, key)) !== null)
    || [comp.load, comp.props?.load, comp.parameters?.load].some(load => (typeof load === 'object' ? parseNumeric(load?.kw ?? load?.kva) !== null : parseNumeric(load) !== null));
}

/** kW entered on a panel, MCC, switchboard or bus. Load flow counts the loads drawn on it, not this number. */
function uncountedPanelKw(comp) {
  if (!/panel|mcc|switchboard|switchgear|equipment|bus$/.test(typeText(comp).trim()) || isSeriesDevice(comp) || extractLoadPQ(comp)) return 0;
  return ['kw', 'kW', 'load_kw', 'power_kw'].map(key => parseNumeric(pickNestedValue(comp, key))).find(kw => kw > 0) || 0;
}

function isGeneratorDevice(comp) {
  const type = String(comp?.type || '').toLowerCase();
  const subtype = String(comp?.subtype || '').toLowerCase();
  return (
    type.includes('generator') || subtype.includes('generator') ||
    type.includes('source') ||
    isIBRDevice(comp)
  );
}

function isUpsDevice(comp) {
  const type = String(comp?.type || '').toLowerCase();
  const subtype = String(comp?.subtype || '').toLowerCase();
  return type === 'ups' || subtype === 'ups';
}

function isBessDevice(comp) {
  return [comp?.type, comp?.subtype].some(kind => ['bess', 'bess_inverter'].includes(String(kind || '').toLowerCase()));
}

/**
 * What a battery inverter does in the study: it discharges at its rated kW unless `bess_mode` says charge or
 * standby, or an output kW is entered.
 */
function bessOperatingPoint(comp) {
  const read = key => comp?.[key] ?? comp?.props?.[key];
  const entered = String(read('bess_mode') ?? '').trim().toLowerCase();
  const mode = ['charge', 'standby'].includes(entered) ? entered : 'discharge';
  const kw = toNumber(read('kw') ?? read('output_kw')) || toNumber(read('rated_kw')) || toNumber(read('rated_kva'));
  return { mode, assumed: !entered, kw: mode === 'standby' ? 0 : kw };
}

export function isIBRDevice(comp) {
  const type = String(comp?.type || '').toLowerCase();
  const subtype = String(comp?.subtype || '').toLowerCase();
  return (
    type === 'pv_inverter' || subtype === 'pv_inverter' ||
    type === 'solar' || subtype === 'solar' ||
    isBessDevice(comp) ||
    type === 'pv' || subtype === 'pv' ||
    type === 'ibr' || subtype === 'ibr'
  );
}

/**
 * Extract IBR operating parameters from a component for use in load flow.
 * Returns null if the component is not an IBR device.
 */
export function deriveIBRProfile(comp) {
  if (!isIBRDevice(comp)) return null;
  const props = comp?.props && typeof comp.props === 'object' ? comp.props : {};
  const get = (...keys) => {
    for (const k of keys) {
      const v = toNumber(comp?.[k] ?? props[k]);
      if (v > 0) return v;
    }
    return 0;
  };
  const sRated_kVA = get('rated_kva', 'kva', 'kVA', 's_rated_kva', 'sRated_kva');
  const pGen_kW = get('pstc_kw', 'rated_kw', 'kw', 'kW', 'p_gen_kw', 'output_kw');
  const vBus_pu = toNumber(comp?.v_pu ?? comp?.v_setpoint ?? props.v_pu ?? 1.0) || 1.0;
  const voltVarEnabled = comp?.volt_var_enabled ?? props.volt_var_enabled ?? true;
  const voltVarCategory = comp?.volt_var_category ?? props.volt_var_category ?? 'B';
  const limitFactor = get('fault_limit_factor') || get('fault_current_multiple') || 1.1;
  return {
    sRated_kVA,
    pGen_kW: pGen_kW || sRated_kVA,
    vBus_pu,
    voltVarEnabled: Boolean(voltVarEnabled),
    voltVarCategory: String(voltVarCategory),
    limitFactor,
    busType: vBus_pu > 0 ? 'PQ' : 'PQ',
  };
}

/** A generator with a rotating machine, not an inverter. Its `kw` is its rating. */
function isRotatingGenerator(comp) {
  return !isIBRDevice(comp) && [comp?.type, comp?.subtype].some(kind => String(kind || '').toLowerCase().includes('generator'));
}

/** What a generator is running at, or null where no operating kW is entered. A rating says nothing about that. */
function generatorOperatingPoint(comp) {
  const kw = parseNumeric(pickNestedValue(comp, 'operating_kw'));
  return kw === null ? null : { kw, kvar: parseNumeric(pickNestedValue(comp, 'operating_kvar')) ?? 0 };
}

/**
 * The impedance of a utility behind its fault level, as megavolt-amperes and X/R, or null where no level is entered. A generator
 * holds its own voltage with its regulator, so it has none here.
 */
function gridFaultLevel(comp) {
  if (slackSourceRank(comp) !== 0) return null;
  const mva = parseNumeric(pickNestedValue(comp, 'thevenin_mva'));
  if (!(mva > 0)) return null;
  const xr = parseNumeric(pickNestedValue(comp, 'xr_ratio'));
  return { mva, xr: xr > 0.01 ? xr : DEFAULT_GRID_XR };
}

function deriveUpsOperatingProfile(comp) {
  if (!isUpsDevice(comp)) return null;
  const props = comp?.props && typeof comp.props === 'object' ? comp.props : {};
  const mode = String(
    comp?.operating_mode
    ?? props.operating_mode
    ?? 'normal'
  ).trim().toLowerCase();
  const ratedKva = toNumber(comp?.rated_kva ?? props.rated_kva ?? comp?.kva ?? props.kva);
  const pfRaw = toNumber(comp?.pf ?? props.pf ?? comp?.power_factor ?? props.power_factor);
  const pf = pfRaw > 0 ? Math.min(Math.abs(pfRaw), 1) : 0.9;
  const efficiencyPct = toNumber(comp?.efficiency_pct ?? props.efficiency_pct, 1);
  const efficiency = Math.max(0.01, efficiencyPct > 1 ? efficiencyPct / 100 : efficiencyPct);
  const ratedKw = ratedKva > 0 ? ratedKva * pf : 0;
  const ratedKvar = ratedKva > 0 ? Math.sqrt(Math.max(0, ratedKva * ratedKva - ratedKw * ratedKw)) : 0;
  if (!ratedKw && !ratedKvar) return null;
  if (mode === 'battery') {
    return {
      load: null,
      generation: { kw: ratedKw, kvar: ratedKvar },
      mode
    };
  }
  const inputKw = ratedKw > 0 ? ratedKw / efficiency : 0;
  return {
    load: { kw: inputKw, kvar: ratedKvar },
    generation: null,
    mode
  };
}

function extractLoadPQ(comp) {
  const upsProfile = deriveUpsOperatingProfile(comp);
  if (upsProfile?.load) return upsProfile.load;
  if (isBessDevice(comp)) {
    const bess = bessOperatingPoint(comp);
    if (bess.mode === 'charge' && bess.kw > 0) return { kw: bess.kw, kvar: 0 };
  }
  const rawSources = [comp?.load, comp?.props?.load, comp?.parameters?.load];
  const seenRefs = new Set();
  const seenValues = new Set();
  const sources = [];
  rawSources.forEach(src => {
    if (src === null || src === undefined) return;
    if (typeof src === 'object') {
      if (seenRefs.has(src)) return;
      seenRefs.add(src);
      let signature = null;
      try {
        signature = JSON.stringify(src);
      } catch (err) {
        signature = null;
      }
      if (signature && seenValues.has(signature)) return;
      if (signature) seenValues.add(signature);
      sources.push(src);
      return;
    }
    const signature = `${typeof src}:${src}`;
    if (seenValues.has(signature)) return;
    seenValues.add(signature);
    sources.push(src);
  });
  const explicitPhasePQ = extractExplicitPhasePQ(sources);
  if (explicitPhasePQ) return explicitPhasePQ;
  let total = null;
  sources.forEach(src => {
    const pq = extractPQ(src);
    if (pq) total = addPQ(total, pq);
  });
  if (!total && (isLoadDevice(comp) || isMotorSymbol(comp))) {
    // Its kW is what the load delivers, so the network carries that divided by the efficiency. A row that holds
    // both kW and hp names one motor twice.
    const record = isMotorSymbol(comp) ? motorSymbolRecord(comp) : comp;
    const kw = loadPower({ ...record, props: undefined, kva: undefined, kVA: undefined }).inputKw;
    let kvar = 0;
    const directKvar = record?.kvar ?? record?.kVAr;
    const kvarProvided = directKvar !== undefined;
    const kvarAuthoritative = isReactiveAuthoritative(record, kvarProvided);
    if (kvarProvided && kvarAuthoritative) {
      kvar += toNumber(directKvar);
    }
    if ((!kvarAuthoritative || !kvarProvided) && kw) {
      const derived = deriveReactiveFromPF(kw, record);
      if (derived) kvar += derived;
    }
    if (kw || kvar) total = addPQ(total, { kw, kvar });
  }
  return total;
}

function extractGenerationPQ(comp) {
  const upsProfile = deriveUpsOperatingProfile(comp);
  if (upsProfile?.generation) return upsProfile.generation;
  const bess = isBessDevice(comp) ? bessOperatingPoint(comp) : null;
  if (bess && bess.mode !== 'discharge') return null;
  const sources = [comp?.generation, comp?.props?.generation, comp?.parameters?.generation];
  let total = null;
  sources.forEach(src => {
    const pq = extractPQ(src);
    if (pq) total = addPQ(total, pq);
  });
  // The library battery inverter has only a rated output; with no kW of its own it discharges at that.
  if (!total && bess?.kw > 0) return { kw: bess.kw, kvar: toNumber(comp?.kvar) };
  if (!total && isRotatingGenerator(comp)) {
    const running = generatorOperatingPoint(comp);
    return running && (running.kw || running.kvar) ? running : null;
  }
  if (!total && isGeneratorDevice(comp)) {
    let kw = toNumber(comp?.kw ?? comp?.kW ?? comp?.power_kw ?? comp?.output_kw);
    let kvar = toNumber(comp?.kvar ?? comp?.kVAr ?? comp?.reactive_kw);
    if (!kw && isIBRDevice(comp)) kw = toNumber(comp?.rated_kw ?? comp?.props?.rated_kw);
    if (!kw) {
      // The kVA and MVA fields hold the same rating twice, so they are not added.
      const kva = toNumber(comp?.kva ?? comp?.kVA) || toNumber(comp?.mva ?? comp?.MVA, 1000);
      const pf = Number(comp?.pf ?? comp?.power_factor ?? comp?.powerFactor);
      if (kva && Number.isFinite(pf) && pf !== 0) {
        kw = kva * pf;
        if (!kvar) {
          const kvarMag = Math.sqrt(Math.max(0, kva * kva - kw * kw));
          kvar = kvarMag;
        }
      }
    }
    if (kw || kvar) total = addPQ(total, { kw, kvar });
  }
  return total;
}

function findDirectBusId(comp, busMap) {
  const connections = Array.isArray(comp?.connections) ? comp.connections : [];
  for (const conn of connections) {
    const target = typeof conn === 'string' ? conn : conn?.target;
    if (target && busMap.has(target)) return target;
  }
  return null;
}

const DEFAULT_BFS_WARN_THRESHOLD = 2000;
const DEFAULT_BFS_MAX_NODES = 10000;

function mapNearestBusIds(adjacency, busMap) {
  if (!(adjacency instanceof Map) || !(busMap instanceof Map) || !busMap.size) return new Map();
  const nearestByNode = new Map();
  const queue = [];
  let head = 0;

  busMap.forEach((_bus, busId) => {
    nearestByNode.set(busId, busId);
    queue.push(busId);
  });

  while (head < queue.length) {
    const id = queue[head];
    head += 1;
    const nearestBusId = nearestByNode.get(id);
    const neighbors = adjacency.get(id);
    if (!neighbors) continue;
    for (const neighbor of neighbors) {
      if (nearestByNode.has(neighbor)) continue;
      nearestByNode.set(neighbor, nearestBusId);
      queue.push(neighbor);
    }
  }

  return nearestByNode;
}

/**
 * Number each connected part of the drawing, keyed by component id, so a bus and the sources wired
 * to it can be told apart from another service that shares no wire with it.
 */
function mapIslands(adjacency, busMap) {
  const islandByNode = new Map();
  let next = 0;
  busMap.forEach((_bus, busId) => {
    if (islandByNode.has(busId)) return;
    islandByNode.set(busId, next);
    const queue = [busId];
    for (let head = 0; head < queue.length; head += 1) {
      for (const neighbor of adjacency.get(queue[head]) || []) {
        if (islandByNode.has(neighbor)) continue;
        islandByNode.set(neighbor, next);
        queue.push(neighbor);
      }
    }
    next += 1;
  });
  return islandByNode;
}

const INVERTER_RANK = 2;
/** X/R of a utility with none entered, as Short Circuit takes it. */
const DEFAULT_GRID_XR = 10;

/** A utility or other grid source is the reference first, then a generator, and an inverter last. */
function slackSourceRank(comp) {
  if (isIBRDevice(comp)) return INVERTER_RANK;
  const type = String(comp?.type || '').toLowerCase();
  const subtype = String(comp?.subtype || '').toLowerCase();
  return type.includes('generator') || subtype.includes('generator') ? 1 : 0;
}

function findNearestBusId(comp, busMap, adjacency, options) {
  if (!comp || !comp.id) return null;
  const direct = findDirectBusId(comp, busMap);
  if (direct) return direct;
  if (!adjacency) return null;
  const { maxNodes = DEFAULT_BFS_MAX_NODES, warnThreshold = DEFAULT_BFS_WARN_THRESHOLD, onWarn } = options || {};
  const warnFn = typeof onWarn === 'function'
    ? onWarn
    : (typeof console !== 'undefined' && typeof console.warn === 'function' ? (...args) => console.warn(...args) : null);
  const visited = new Set([comp.id]);
  const queue = [comp.id];
  let traversed = 0;
  let warned = false;
  while (queue.length) {
    const id = queue.shift();
    traversed += 1;
    if (!warned && warnThreshold && Number.isFinite(warnThreshold) && traversed >= warnThreshold) {
      if (warnFn) warnFn(`findNearestBusId traversed ${traversed} nodes while resolving bus for component ${comp.id}`);
      warned = true;
    }
    if (maxNodes && Number.isFinite(maxNodes) && traversed > maxNodes) {
      if (!warned && warnFn) {
        warnFn(`findNearestBusId exceeded max traversal of ${maxNodes} nodes while resolving component ${comp.id}`);
      }
      return null;
    }
    const neighbors = adjacency.get(id);
    if (!neighbors) continue;
    for (const neighbor of neighbors) {
      if (visited.has(neighbor)) continue;
      if (busMap.has(neighbor)) return neighbor;
      visited.add(neighbor);
      queue.push(neighbor);
    }
  }
  return null;
}

export function isBusComponent(comp) {
  if (!comp) return false;
  if (typeof comp.busType === 'string' && comp.busType.trim()) return true;
  if (comp.type === 'bus' || comp.subtype === 'Bus') return true;
  const subtype = typeof comp.subtype === 'string' ? comp.subtype : '';
  const type = typeof comp.type === 'string' ? comp.type : '';
  const metaType = componentTypeBySubtype.get(subtype)
    || componentTypeBySubtype.get(compKey(type, subtype))
    || componentTypeBySubtype.get(type);
  return metaType === 'bus';
}

const BRANCH_KEYWORDS = [
  'cable',
  'feeder',
  'conductor',
  'transformer',
  'breaker',
  'fuse',
  'switch',
  'recloser',
  'disconnect',
  'busway',
  'link',
  'line',
  'sectionalizer',
  'tie',
  'reactor',
  'capacitor',
  'impedance'
];

function isBranchDevice(comp) {
  if (!comp || typeof comp !== 'object') return false;
  if (isBusComponent(comp)) return false;
  if (typeof comp.busType === 'string' && comp.busType.trim()) return false;
  const type = String(comp.type || '').toLowerCase();
  const subtype = String(comp.subtype || '').toLowerCase();
  if (type.includes('load') || subtype.includes('load')) return false;
  if (BRANCH_KEYWORDS.some(keyword => type.includes(keyword) || subtype.includes(keyword))) {
    return true;
  }
  if (comp.cable || comp.impedance || comp.seriesImpedance) return true;
  if (Array.isArray(comp.connections) && comp.connections.length > 1) {
    return true;
  }
  return false;
}

const MAX_CLONE_DEPTH = 200;
const MAX_CLONE_NODES = 10000;

export function cloneData(value) {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;

  const root = Array.isArray(value) ? [] : {};
  const seen = new WeakMap([[value, root]]);
  const stack = [{ source: value, target: root, depth: 0 }];
  let nodesVisited = 1;

  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) continue;
    if (frame.depth >= MAX_CLONE_DEPTH) {
      throw new Error('Load-flow input exceeds maximum supported nesting depth.');
    }
    if (nodesVisited > MAX_CLONE_NODES) {
      throw new Error('Load-flow input exceeds maximum supported object size.');
    }

    if (Array.isArray(frame.source)) {
      frame.source.forEach(item => {
        if (item === undefined) return;
        if (item === null || typeof item !== 'object') {
          frame.target.push(item);
          return;
        }
        const existing = seen.get(item);
        if (existing) {
          frame.target.push(existing);
          return;
        }
        const nextTarget = Array.isArray(item) ? [] : {};
        frame.target.push(nextTarget);
        seen.set(item, nextTarget);
        stack.push({ source: item, target: nextTarget, depth: frame.depth + 1 });
        nodesVisited += 1;
      });
      continue;
    }

    Object.keys(frame.source).forEach(key => {
      const item = frame.source[key];
      if (item === undefined) return;
      if (item === null || typeof item !== 'object') {
        frame.target[key] = item;
        return;
      }
      const existing = seen.get(item);
      if (existing) {
        frame.target[key] = existing;
        return;
      }
      const nextTarget = Array.isArray(item) ? [] : {};
      frame.target[key] = nextTarget;
      seen.set(item, nextTarget);
      stack.push({ source: item, target: nextTarget, depth: frame.depth + 1 });
      nodesVisited += 1;
    });
  }

  return root;
}

function firstNumber(containers, keys, accepts) {
  for (const container of containers) {
    for (const key of keys) {
      if (container[key] === null || container[key] === undefined || container[key] === '') continue;
      const value = Number(container[key]);
      if (Number.isFinite(value) && accepts(value)) return value;
    }
  }
  return null;
}

/**
 * Ohms of a cable, busway or feeder from its length and unit impedance, divided over its parallel sets.
 * @param {any} comp
 * @param {(record: any) => number} readLength how to read the length of `comp` itself
 */
function deriveLinearSegmentImpedance(comp, readLength) {
  if (!comp || typeof comp !== 'object') return null;
  const containers = [comp, comp.props, comp.parameters, comp.cable].filter(v => v && typeof v === 'object');
  const positive = value => value > 0;
  const nonNegative = value => value >= 0;
  const sets = firstNumber(containers, ['parallel_sets', 'parallelSets', 'parallel_count', 'parallelCount'], positive) ?? 1;

  const lengthFt = containers.map(container => (container === comp.cable ? cableLengthFt : readLength)(container)).find(positive);
  if (!lengthFt) return null;
  const rPerKft = firstNumber(containers, ['r_ohm_per_kft'], nonNegative);
  const xPerKft = firstNumber(containers, ['x_ohm_per_kft'], nonNegative);
  if (rPerKft !== null && xPerKft !== null) {
    return { r: (rPerKft * lengthFt) / 1000 / sets, x: (xPerKft * lengthFt) / 1000 / sets };
  }

  const resistancePerKm = firstNumber(containers, ['r_ohm_per_km', 'resistance_per_km'], nonNegative);
  const reactancePerKm = firstNumber(containers, ['x_ohm_per_km', 'reactance_per_km'], nonNegative);
  if (resistancePerKm === null || reactancePerKm === null) return null;
  const perKm = computeImpedanceFromPerKm({ resistancePerKm, reactancePerKm, length: lengthFt, unit: 'ft' });
  return perKm ? { r: perKm.r / sets, x: perKm.x / sets } : null;
}

/** R and X stored straight on a record. On a drawn symbol `x` is a position, which `y` gives away. */
function directOhms(comp) {
  if (comp?.y !== undefined || (typeof comp?.r !== 'number' && typeof comp?.x !== 'number')) return null;
  const direct = normalizeImpedance({ r: comp.r, x: comp.x });
  return direct.r !== 0 || direct.x !== 0 ? direct : null;
}

function extractImpedance(comp, readLength = drawnSymbolLengthFt) {
  const candidates = [
    comp?.impedance,
    comp?.seriesImpedance,
    comp?.cable?.impedance,
    comp?.cable,
    comp?.props?.impedance,
    comp?.parameters?.impedance
  ];
  // The one-line gives every new symbol an impedance of 0 + j0, so a zero there means nothing was
  // entered. It stands only when the symbol has no other impedance and no length to work one out from.
  for (const cand of candidates) {
    if (!cand || typeof cand !== 'object') continue;
    const impedance = normalizeImpedance(cand);
    if (impedance.r !== 0 || impedance.x !== 0) return impedance;
  }
  return directOhms(comp) || deriveLinearSegmentImpedance(comp, readLength) || { r: 0, x: 0 };
}

/**
 * A cable's size and its ohms per 1000 ft are separate fields, so changing one leaves the other behind.
 * Ohms someone typed are used as typed; say so when they are far from what NEC Table 9 gives for the size.
 */
function cableSizeMismatchWarning(comp) {
  if (String(comp?.type || '').toLowerCase() !== 'cable') return null;
  const containers = [comp, comp.props].filter(v => v && typeof v === 'object');
  const text = keys => containers.flatMap(container => keys.map(key => container[key])).find(value => typeof value === 'string' && value.trim());
  const size = text(['size_awg_kcmil', 'conductor_size']);
  const entered = firstNumber(containers, ['r_ohm_per_kft'], value => value > 0);
  const table = table9Impedance(size, text(['material', 'conductor_material']), '');
  if (!table || entered === null) return null;
  const expected = table.R * 304.8;
  if (Math.max(expected / entered, entered / expected) <= 1.5) return null;
  return `Cable ${describeComponent(comp)} is ${size.trim()} but carries ${entered} ohm per 1000 ft; NEC Table 9 gives about ${Number(expected.toPrecision(2))}. The study used ${entered}, so check the size and the resistance.`;
}

/**
 * Reads the cables on the drawing by the rules the short-circuit study uses (drawnCableImpedance.mjs): the
 * linked Cable Record, else what is entered on the cable, with NEC Table 9 by size where no ohms are given.
 * @param {any[]} cables Cable Schedule rows
 */
function createCableReader(cables) {
  const resolver = createCableScheduleResolver(cables);
  const notes = new Set();
  const incomplete = new Set();
  const unsupported = new Set();
  const noteUnresolved = (name, method) => (method === 'schedule-unsupported' ? unsupported : incomplete).add(name);

  /** Ohms of a cable, busway or feeder symbol. */
  const symbol = comp => {
    const resolved = resolver.segment(comp);
    if (resolved.missingLink) {
      notes.add(`Cable ${describeComponent(comp)} is linked to ${resolved.missingLink}, which is not in the Cable Schedule. The study used what is entered on the drawing.`);
    }
    if (!resolved.fromSchedule) {
      const direct = resolved.method === 'schedule-explicit' ? null : directOhms(comp);
      const entered = direct || (resolved.method === 'schedule-incomplete' ? extractImpedance(comp) : null);
      if (entered && (entered.r !== 0 || entered.x !== 0)) return entered;
      if (resolved.method === 'ohms-per-length') {
        const mismatch = cableSizeMismatchWarning(comp);
        if (mismatch) notes.add(mismatch);
      }
    }
    if (resolved.impedance) return resolved.impedance;
    if (resolved.requiredInputs.length) noteUnresolved(describeComponent(comp), resolved.method);
    return { r: 0, x: 0 };
  };

  /** Ohms of the cable set on a wire, or null when the wire has none that can be worked out. */
  const wire = (connection, upstream, downstream) => {
    if (!connection || typeof connection !== 'object') return null;
    const { impedance, segment, requiredInputs, method = segment?.method } = resolver.resolve(connection, upstream, downstream);
    if (impedance) return segment?.type === 'cable' ? impedance : null;
    // Ohms typed on the wire itself still count, so nothing is missing.
    if (!requiredInputs.length || !isZeroImpedance(connection.impedance)) return null;
    if (method === 'several-rows') notes.add(requiredInputs[0]);
    else noteUnresolved(segment?.tag || connection.cable?.tag || connection.cableRef || connection.cable_tag
      || `${describeComponent(upstream)} to ${describeComponent(downstream)}`, method);
    return null;
  };

  const warnings = () => [
    ...notes,
    ...(incomplete.size ? [`Counted as having no impedance, with conductor size, material or length missing: ${[...incomplete].join(', ')}. Enter them in the Cable Schedule or on the One-Line.`] : []),
    ...(unsupported.size ? [`Counted as having no impedance, with a conductor size or material that is not in NEC Table 9 as written: ${[...unsupported].join(', ')}. Enter a listed size, such as 4/0 AWG or 500 kcmil, or the ohms of the cable.`] : [])
  ];
  return { symbol, wire, warnings };
}

function normalizeSheets(sheets = []) {
  if (!Array.isArray(sheets)) {
    return { components: [], connections: [] };
  }
  if (Array.isArray(sheets[0]?.components)) {
    const components = [];
    const connections = [];
    sheets.forEach(sheet => {
      if (Array.isArray(sheet?.components)) components.push(...sheet.components);
      if (Array.isArray(sheet?.connections)) connections.push(...sheet.connections);
    });
    return { components, connections };
  }
  return { components: sheets, connections: [] };
}

function cloneBusComponent(comp) {
  const clone = { ...comp };
  clone.connections = Array.isArray(comp.connections)
    ? comp.connections.map(conn => ({ ...conn }))
    : [];
  const base = resolveBusBaseKV(comp);
  if (Number.isFinite(base) && base > 0) {
    clone.baseKV = base;
  } else if (!Number.isFinite(clone.baseKV) || clone.baseKV <= 0) {
    clone.baseKV = 0.48;
  }
  if (!clone.load) {
    const load = extractLoadPQ(comp);
    if (load) clone.load = load;
  }
  return clone;
}

function resolveBusBaseKV(comp) {
  if (!comp || typeof comp !== 'object') return null;
  const direct = [
    { value: comp.baseKV, asKV: true },
    { value: comp.kV, asKV: true },
    { value: comp.kv, asKV: true },
    { value: comp.nominalVoltage, asKV: true },
    { value: comp.nominal_voltage, asKV: true },
    { value: comp.prefault_voltage, asKV: true },
    { value: comp.voltage, asKV: false },
    { value: comp.volts, asKV: false },
    { value: comp.props?.baseKV, asKV: true },
    { value: comp.props?.voltage, asKV: false },
    { value: comp.parameters?.baseKV, asKV: true },
    { value: comp.parameters?.voltage, asKV: false }
  ];
  for (const candidate of direct) {
    const base = candidate.asKV
      ? toBaseKV({ kV: candidate.value })
      : toBaseKV({ voltage: candidate.value });
    if (Number.isFinite(base) && base > 0) return base;
  }
  const volts = normalizeVoltageToVolts(comp?.props?.operating_voltage ?? comp?.cable?.operating_voltage);
  if (Number.isFinite(volts) && volts > 0) return volts / 1000;
  return null;
}

function registerConnection(map, from, to) {
  if (!from || !to) return;
  if (!map.has(from)) map.set(from, new Set());
  map.get(from).add(to);
}

function connectionEndpointId(endpoint) {
  if (typeof endpoint === 'string') return endpoint;
  if (!endpoint || typeof endpoint !== 'object') return null;
  return endpoint.component || endpoint.componentId || endpoint.id || null;
}

/** What a message calls a component: its label, tag, name or reference before its id. */
function describeComponent(comp) {
  const name = [comp?.label, comp?.tag, comp?.name, comp?.ref].find(value => typeof value === 'string' && value.trim());
  return name ? name.trim() : comp?.id;
}

/** The device types whose open state breaks the circuit, the same ones the short-circuit study opens. */
const OPENABLE_TYPES = new Set(['breaker', 'fuse', 'recloser', 'switch', 'contactor', 'disconnect']);

const isSlackBus = bus => String(bus?.busType || bus?.type || '').toLowerCase() === 'slack';

const typeText = comp => `${comp?.type || ''} ${comp?.subtype || ''}`.toLowerCase();

/** Equipment that belongs in the path of the current: a transformer, a cable or a switching device. */
function isSeriesDevice(comp) {
  if (isTransformerComponent(comp) || isConductorSegment(comp)) return true;
  const text = typeText(comp);
  if (/load|source|motor|switchboard|switchgear|sheet_link/.test(text) || isGeneratorDevice(comp)) return false;
  return OPENABLE_TYPES.has(String(comp?.type || '').toLowerCase()) || BRANCH_KEYWORDS.some(keyword => text.includes(keyword));
}

/** What stands in for a bus on a drawing with none: everything but the series devices with a wire on both sides. */
function standInBuses(components) {
  const neighbors = new Map(components.map(comp => [comp?.id, new Set()]));
  components.forEach(comp => (Array.isArray(comp?.connections) ? comp.connections : []).forEach(conn => {
    const target = typeof conn === 'string' ? conn : conn?.target;
    if (!neighbors.has(target)) return;
    neighbors.get(target).add(comp.id);
    neighbors.get(comp.id).add(target);
  }));
  const standIns = components.filter(comp => !isConductorSegment(comp) && !(isSeriesDevice(comp) && neighbors.get(comp?.id).size > 1));
  return standIns.length ? standIns : components.filter(comp => !isConductorSegment(comp));
}

const WINDINGS = ['primary', 'secondary', 'tertiary'];
const carriesPower = pq => Boolean(pq) && (Boolean(pq.phases) || Math.abs(pq.kw || 0) > 0 || Math.abs(pq.kvar || 0) > 0);

/**
 * The capacitor and reactor symbols that hang on one point of the drawing, and those wired through. A reactor
 * between two devices is a series reactor, whose kvar are not a shunt. One with a load record is counted as that load.
 */
function findShuntDevices(components) {
  const neighbors = new Map();
  components.forEach(comp => (Array.isArray(comp?.connections) ? comp.connections : []).forEach(conn => {
    const target = typeof conn === 'string' ? conn : conn?.target;
    registerConnection(neighbors, comp.id, target);
    registerConnection(neighbors, target, comp.id);
  }));
  const devices = components.filter(comp => shuntVarSign(comp) && shuntRatedKvar(comp) > 0 && !carriesPower(extractLoadPQ(comp)));
  const isWiredThrough = comp => (neighbors.get(comp.id)?.size || 0) > 1;
  return { shuntIds: new Set(devices.filter(comp => !isWiredThrough(comp)).map(comp => comp.id)), wiredThrough: devices.filter(isWiredThrough) };
}

/** How joinSeriesPaths reads the equipment on the drawing. */
function seriesPathReaders(cableReader, shuntIds) {
  return {
    seriesOhms: comp => {
      if (!isSeriesDevice(comp)) return null;
      return isConductorSegment(comp) ? cableReader.symbol(comp) : extractImpedance(comp);
    },
    // A cable or transformer copies its own ohms to its outgoing wire, so those are not a second impedance.
    wireOhms: (conn, upstream, downstream) => cableReader.wire(conn, upstream, downstream)
      || (!isConductorSegment(upstream) && !isTransformerComponent(upstream) && hasImpedance(conn?.impedance) ? toImpedance(conn.impedance) : null),
    isTransformer: isTransformerComponent,
    windingKV: (comp, side) => getTransformerSideVoltage(comp, WINDINGS[side]),
    ownKV: resolveBusBaseKV,
    isSource: isGeneratorDevice,
    hasDuty: comp => shuntIds.has(comp.id) || isGeneratorDevice(comp) || carriesPower(extractLoadPQ(comp)) || carriesPower(extractGenerationPQ(comp)),
    describe: describeComponent
  };
}

/**
 * @param {object} [oneLine]
 * @param {{ operatingState?: string, cables?: any[] }} [options] the operating state whose switch positions
 *   apply, and the Cable Schedule, whose rows give the linked cables their size and length
 */
export function buildLoadFlowModel(oneLine = {}, { operatingState = 'normal', cables = [] } = {}) {
  const { sheets } = oneLine;
  const drawn = normalizeSheets(sheets);
  // An off-page link pair is one point, so a drawing split across sheets is studied as one network.
  const joined = joinSheetLinks(drawn.components, drawn.connections);
  // An open device is taken out with its wires, so nothing on either side of it is joined through it.
  const openDevices = joined.components.filter(comp =>
    OPENABLE_TYPES.has(String(comp?.type || '').toLowerCase()) && isSwitchOpen(comp, operatingState));
  const openIds = new Set(openDevices.map(comp => comp.id));
  const closed = joined.components.filter(comp => !openIds.has(comp?.id));
  const closedLinks = joined.connections.filter(link =>
    !openIds.has(connectionEndpointId(link?.from)) && !openIds.has(connectionEndpointId(link?.to || link?.target)));
  // With no bus drawn, the equipment at the ends stands in for buses, and what is in series stays a branch.
  const busesDrawn = closed.some(isBusComponent);
  const drawnBusIds = new Set((busesDrawn ? closed.filter(isBusComponent) : standInBuses(closed)).map(comp => comp.id));
  const cableReader = createCableReader(cables);
  const { shuntIds, wiredThrough } = findShuntDevices(closed);
  const { components, links: connections } = joinSeriesPaths({
    components: closed,
    links: closedLinks,
    busIds: drawnBusIds,
    standIns: !busesDrawn,
    read: seriesPathReaders(cableReader, shuntIds)
  });
  const adjacency = new Map();

  components.forEach(comp => {
    const connList = Array.isArray(comp?.connections) ? comp.connections : [];
    connList.forEach(conn => {
      const target = typeof conn === 'string' ? conn : conn?.target;
      if (!target || openIds.has(target)) return;
      registerConnection(adjacency, comp.id, target);
      registerConnection(adjacency, target, comp.id);
    });
  });
  connections.forEach(link => {
    if (!link) return;
    const from = connectionEndpointId(link.from);
    const to = connectionEndpointId(link.to);
    registerConnection(adjacency, from, to);
    registerConnection(adjacency, to, from);
  });

  const buses = components.filter(comp => drawnBusIds.has(comp?.id) || comp?.internalNode).map(cloneBusComponent);
  const busMap = new Map(buses.map(b => [b.id, b]));
  const nearestBusByNode = mapNearestBusIds(adjacency, busMap);
  /** Said with the study result: what the drawing did not give the model. */
  const warnings = [];
  if (openDevices.length) {
    warnings.push(`Open in the one-line, so left out of the network: ${openDevices.map(describeComponent).join(', ')}.`);
  }
  // Each separately fed part of the drawing needs its own reference. A bus set as the slack is the
  // reference of its part. In a part without one, a utility beats a generator and a generator beats an
  // inverter, whatever order the drawing lists them in.
  const islandByNode = mapIslands(adjacency, busMap);
  const fedIslands = new Set(buses.filter(isSlackBus).map(bus => islandByNode.get(bus.id)));
  const drawnSources = components.filter(isGeneratorDevice);
  const sourceDrawn = fedIslands.size > 0 || drawnSources.length > 0;
  const referenceByIsland = new Map();
  const utilitiesByIsland = new Map();
  drawnSources.forEach(source => {
    const sourceBusId = nearestBusByNode.get(source.id) || findNearestBusId(source, busMap, adjacency);
    const sourceBus = sourceBusId ? busMap.get(sourceBusId) : null;
    if (!sourceBus) return;
    const island = islandByNode.has(source.id) ? islandByNode.get(source.id) : islandByNode.get(sourceBusId);
    const rank = slackSourceRank(source);
    if (rank === 0) utilitiesByIsland.set(island, [...(utilitiesByIsland.get(island) || []), source]);
    if (fedIslands.has(island)) return;
    const held = referenceByIsland.get(island);
    if (!held || rank < held.rank) referenceByIsland.set(island, { rank, bus: sourceBus, source });
  });
  // The study holds one reference per network. A second utility on it gives nothing, so say which ones those are.
  // Utilities on the reference bus itself are counted together, by their fault levels.
  const unusedSources = [...utilitiesByIsland].flatMap(([island, utilities]) => {
    const { source: held, bus: heldBus, rank } = referenceByIsland.get(island) ?? {};
    const shares = source => rank === 0 && Boolean(gridFaultLevel(source)) && (nearestBusByNode.get(source.id) || source.id) === heldBus?.id;
    const unused = utilities.filter(source => source !== held && !shares(source));
    return utilities.length > 1 && unused.length ? [{ used: describeComponent(held || buses.find(bus => isSlackBus(bus) && islandByNode.get(bus.id) === island)), unused: unused.map(describeComponent) }] : [];
  });
  warnings.push(...unusedSourceNotes({ unusedSources }));
  referenceByIsland.forEach(({ bus, rank, source }, island) => {
    bus.busType = 'slack';
    fedIslands.add(island);
    if (rank === INVERTER_RANK && String(source.control_mode ?? source.props?.control_mode ?? '').toLowerCase() !== 'grid_forming') {
      warnings.push(`${describeComponent(bus)} has no source but the inverter ${describeComponent(source)}, which is held at 1.0 pu. An inverter that follows the grid shuts down without it, and then this part of the network is de-energized.`);
    }
  });

  // A utility drawn on its reference bus feeds it through the impedance of its fault level. A bus set as the slack by hand is
  // the point whose voltage is known, so it is held there.
  const gridSourceIds = new Set();
  referenceByIsland.forEach(({ bus, rank }) => {
    if (rank !== 0) return;
    const grids = drawnSources.filter(source => (nearestBusByNode.get(source.id) || source.id) === bus.id && gridFaultLevel(source));
    if (!grids.length) return;
    // Admittances add where two services feed one bus.
    const total = grids.map(gridFaultLevel).reduce((sum, { mva, xr }) => {
      const g = mva / Math.sqrt(1 + xr * xr);
      return { g: sum.g + g, b: sum.b - g * xr };
    }, { g: 0, b: 0 });
    grids.forEach(source => gridSourceIds.add(source.id));
    bus.gridSource = { label: grids.map(describeComponent).join(' and '), faultMVA: Math.hypot(total.g, total.b), xr: -total.b / total.g };
  });

  if (wiredThrough.length) {
    warnings.push(`Wired on two sides, so taken as in series and their kvar not counted: ${wiredThrough.map(describeComponent).join(', ')}. Give a shunt capacitor or reactor one wire, to its bus.`);
  }
  const cutOffLoads = [];
  const unsizedLoads = [];
  const idleGenerators = [];
  const referenceSourceIds = new Set([...referenceByIsland.values()].map(({ source }) => source.id));
  components.forEach(comp => {
    const panelKw = comp?.id ? uncountedPanelKw(comp) : 0;
    if (panelKw) warnings.push(`The ${kvText(panelKw)} kW entered on ${describeComponent(comp)} is not in the study. Load flow counts the loads drawn on the One-Line, so draw its load there.`);
  });
  components.forEach(comp => {
    if (!comp || isBusComponent(comp) || typeof comp.busType === 'string' && comp.busType) return;
    const busId = findDirectBusId(comp, busMap)
      || nearestBusByNode.get(comp.id)
      || findNearestBusId(comp, busMap, adjacency);
    const bus = busId ? busMap.get(busId) : null;
    // A device standing in for a bus already holds its own load.
    const load = busMap.has(comp.id) ? null : extractLoadPQ(comp);
    if (!bus) {
      if (load && openIds.size) cutOffLoads.push(describeComponent(comp));
      return;
    }
    if (load) bus.load = addPhaseAwarePQ(bus.load, attachPhaseAssignment(load, comp));
    if (shuntIds.has(comp.id)) {
      // A device standing in for a bus is on itself.
      const at = busMap.get(comp.id) || bus;
      const admittance = shuntDeviceAdmittance(comp, at, warnings);
      if (admittance) at.shunt = addBusShunt(at.shunt, admittance, assignedPhases(phaseAssignmentForComponent(comp)));
    }
    if ((isLoadDevice(comp) || isMotorSymbol(comp)) && !isSeriesDevice(comp) && !hasPowerEntry(comp)) unsizedLoads.push(describeComponent(comp));
    const gen = extractGenerationPQ(comp);
    if (gen) bus.generation = addPhaseAwarePQ(bus.generation, attachPhaseAssignment(gen, comp));
    // What the bus makes for itself doesn't come through the utility's impedance.
    if (gen && bus.gridSource && !gridSourceIds.has(comp.id)) bus.gridSource.beside = addPhaseAwarePQ(bus.gridSource.beside, attachPhaseAssignment({ ...gen }, comp));
    if (!gen && isRotatingGenerator(comp) && !generatorOperatingPoint(comp) && !referenceSourceIds.has(comp.id)) idleGenerators.push(describeComponent(comp));
    const smallerKva = gen && isIBRDevice(comp)
      ? ['kva', 'rated_kva'].map(key => toNumber(comp[key] ?? comp.props?.[key])).find(kva => kva > 0 && gen.kw > kva * 1.001) : null;
    if (smallerKva) {
      warnings.push(`${describeComponent(comp)} is taken as producing ${Number(gen.kw.toFixed(1))} kW, but one of its kVA fields says ${smallerKva} kVA. Correct its rated kW or its kVA.`);
    }
    if (gen && isBessDevice(comp) && bessOperatingPoint(comp).assumed) {
      warnings.push(`${describeComponent(comp)} is taken as discharging at ${Number(gen.kw.toFixed(1))} kW. Set its battery mode to charge or standby to study it another way.`);
    }
  });

  if (unsizedLoads.length) {
    warnings.push(`Counted as 0 kW, with no kW, kVA or hp entered: ${unsizedLoads.join(', ')}.`);
  }
  if (idleGenerators.length) {
    warnings.push(`No operating kW is entered for ${idleGenerators.join(', ')}, so ${idleGenerators.length === 1 ? 'it is taken as not running' : 'each is taken as not running'}. Enter Operating Power (kW) in One-Line Properties, or 0 for a standby unit.`);
  }
  if (cutOffLoads.length) {
    warnings.push(`De-energized, with no bus on their side of an open device: ${cutOffLoads.join(', ')}. Their load is not in the study.`);
  }

  const componentById = new Map(components.map(comp => [comp?.id, comp]));
  // A cable can be set on a wire between two buses, with no cable symbol.
  buses.forEach(bus => (bus.connections || []).forEach(conn => {
    if (!busMap.has(conn?.target)) return;
    const wireOhms = cableReader.wire(conn, bus, busMap.get(conn.target));
    if (wireOhms) conn.impedance = wireOhms;
  }));
  /** The wire between a device and a bus, drawn from either end, as ohms of the cable set on it. */
  const wireOhmsBetween = (comp, bus) => {
    const outgoing = (comp.connections || []).find(conn => conn?.target === bus.id);
    if (outgoing) return cableReader.wire(outgoing, comp, bus);
    const incoming = (componentById.get(bus.id)?.connections || []).find(conn => conn?.target === comp.id);
    return incoming ? cableReader.wire(incoming, bus, comp) : null;
  };

  const branches = [];
  const explicitCableBranchIds = new Set();
  // Design-synthesis one-line connections are already bus-to-bus circuit
  // records. Materialize each exactly once instead of treating multi-terminal
  // source/panel bus components as branch devices.
  connections.forEach(link => {
    const fromId = connectionEndpointId(link?.from);
    const toId = connectionEndpointId(link?.to || link?.target);
    const cable = link?.cable && typeof link.cable === 'object' ? link.cable : null;
    const id = String(link?.cableId || link?.cableRef || cable?.id || '');
    if (!fromId || !toId || !id || !cable || !busMap.has(fromId) || !busMap.has(toId) || explicitCableBranchIds.has(id)) return;
    explicitCableBranchIds.add(id);
    const impedance = directOhms(cable) || cableReader.wire(link, busMap.get(fromId), busMap.get(toId)) || extractImpedance(cable, cableLengthFt);
    branches.push({
      id,
      type: 'cable',
      subtype: cable.conductor_size || cable.conductorSize,
      from: fromId,
      to: toId,
      impedance,
      rating: cable.ampacityA ?? link.rating ?? link.ampacityA,
      phases: cable.phases,
      name: cable.tag || id,
      label: cable.tag || id,
      ref: id,
      idealTie: isZeroImpedance(impedance)
    });
    const fromBus = busMap.get(fromId);
    if (fromBus) {
      if (!Array.isArray(fromBus.connections)) fromBus.connections = [];
      // A drawing can hold the same circuit in this list and on the bus. Without an id on the bus, the cable's tag tells.
      const existing = fromBus.connections.find(conn => conn.target === toId && String(conn.componentId || conn.id || '').toLowerCase() === id.toLowerCase())
        || (cable.tag ? fromBus.connections.find(conn => conn.target === toId && !conn.componentId && !conn.id && conn.cable?.tag === cable.tag) : undefined);
      const rating = cable.ampacityA ?? link.rating ?? link.ampacityA;
      if (existing) Object.assign(existing, { impedance: cloneData(impedance), rating, phases: cable.phases, componentId: id, componentType: 'cable', idealTie: isZeroImpedance(impedance) });
      else fromBus.connections.push({ target: toId, impedance: cloneData(impedance), rating, phases: cable.phases, componentId: id, componentType: 'cable', idealTie: isZeroImpedance(impedance) });
    }
  });
  branches.push(...busToBusWires(buses, busMap, branches));
  components.forEach(comp => {
    // A device standing in for a bus is not also a branch around itself, in parallel with its own cables.
    if (!isBranchDevice(comp) || busMap.has(comp.id)) return;
    const connList = Array.isArray(comp.connections) ? comp.connections : [];
    const detailMap = new Map();
    let nextDetailOrder = 0;
    const registerTargetDetail = (targetId, entry) => {
      if (!targetId || !busMap.has(targetId)) return null;
      if (!detailMap.has(targetId)) {
        detailMap.set(targetId, {
          targetId,
          entry: null,
          portIndex: null,
          role: null,
          order: nextDetailOrder++
        });
      }
      const detail = detailMap.get(targetId);
      if (entry && typeof entry === 'object') {
        if (!detail.entry) detail.entry = entry;
        const portIndex = normalizePortIndex(entry.sourcePort);
        if (portIndex !== null) {
          if (detail.portIndex === null) detail.portIndex = portIndex;
          const role = getTransformerPortRole(comp, portIndex);
          if (!detail.role && role) detail.role = role;
        }
      }
      return detail;
    };
    connList.forEach(conn => {
      const target = typeof conn === 'string' ? conn : conn?.target;
      if (!target) return;
      registerTargetDetail(target, typeof conn === 'object' ? conn : null);
    });
    // A three-winding unit has two wires of its own and still needs the one drawn into it, usually from its supply.
    if (detailMap.size < (String(comp.subtype || '').includes('three_winding') ? 3 : 2)) {
      const neighborSet = adjacency.get(comp.id);
      if (neighborSet) {
        neighborSet.forEach(n => {
          if (detailMap.has(n)) return;
          const detail = registerTargetDetail(n, null);
          // The wire is drawn from the bus, so the winding it lands on is its target port.
          const incoming = (Array.isArray(busMap.get(n)?.connections) ? busMap.get(n).connections : []).find(conn => conn?.target === comp.id);
          const role = getTransformerPortRole(comp, incoming?.targetPort);
          if (detail && role && ![...detailMap.values()].some(other => other.role === role)) detail.role = role;
        });
      }
    }
    if (detailMap.size < 2) return;
    const targetDetails = Array.from(detailMap.values());
    const getDetailBaseKV = detail => {
      if (!detail) return null;
      const bus = busMap.get(detail.targetId);
      if (bus && Number.isFinite(bus.baseKV) && bus.baseKV > 0) return bus.baseKV;
      return null;
    };
    let baseDetail = null;
    if (isTransformerComponent(comp)) {
      baseDetail = targetDetails.find(detail => detail.role === 'primary') || null;
    }
    if (!baseDetail) {
      baseDetail = targetDetails.reduce((best, detail) => {
        if (!best) return detail;
        const bestKV = getDetailBaseKV(best);
        const detailKV = getDetailBaseKV(detail);
        const bestScore = Number.isFinite(bestKV) ? bestKV : -Infinity;
        const detailScore = Number.isFinite(detailKV) ? detailKV : -Infinity;
        if (detailScore > bestScore) return detail;
        if (detailScore === bestScore && best && detail.order < best.order) {
          return detail;
        }
        return best;
      }, null);
    }
    if (!baseDetail) baseDetail = targetDetails[0];
    if (!baseDetail) return;
    const baseOrder = baseDetail ? baseDetail.order : 0;
    const otherDetails = targetDetails.filter(detail => detail !== baseDetail);
    const orientPair = (detailA, detailB) => {
      if (isTransformerComponent(comp)) {
        if (detailA?.role === 'primary' && detailB?.role !== 'primary') {
          return { fromDetail: detailA, toDetail: detailB };
        }
        if (detailB?.role === 'primary' && detailA?.role !== 'primary') {
          return { fromDetail: detailB, toDetail: detailA };
        }
      }
      const kvA = getDetailBaseKV(detailA);
      const kvB = getDetailBaseKV(detailB);
      const scoreA = Number.isFinite(kvA) ? kvA : -Infinity;
      const scoreB = Number.isFinite(kvB) ? kvB : -Infinity;
      if (scoreA > scoreB) return { fromDetail: detailA, toDetail: detailB };
      if (scoreB > scoreA) return { fromDetail: detailB, toDetail: detailA };
      const orderA = detailA ? detailA.order : baseOrder;
      const orderB = detailB ? detailB.order : baseOrder;
      if (orderA <= orderB) return { fromDetail: detailA, toDetail: detailB };
      return { fromDetail: detailB, toDetail: detailA };
    };
    otherDetails.forEach(detail => {
      const { fromDetail, toDetail } = orientPair(baseDetail, detail);
      if (!fromDetail || !toDetail) return;
      const fromId = fromDetail.targetId;
      const toId = toDetail.targetId;
      const fromBus = busMap.get(fromId);
      const toBus = busMap.get(toId);
      if (!fromBus || !toBus) return;
      const fromConnectionEntry = typeof fromDetail.entry === 'object' ? fromDetail.entry : null;
      const toConnectionEntry = typeof toDetail.entry === 'object' ? toDetail.entry : null;
      const fromPortIndex = fromDetail.portIndex;
      const toPortIndex = toDetail.portIndex;
      const fromSide = getTransformerPortRole(comp, fromPortIndex) || fromDetail.role;
      const toSide = getTransformerPortRole(comp, toPortIndex) || toDetail.role;
      // A transformer's stored ohms are on its low side, so its nameplate always comes first. They are
      // read only when there is no nameplate to work from.
      const ratedRatio = transformerRatedRatio(comp, fromSide, toSide, fromBus, toBus);
      const nameplateImpedance = deriveTransformerImpedance(comp, fromSide, toSide, fromBus, ratedRatio);
      const readsAsCable = !isTransformerComponent(comp) && isConductorSegment(comp);
      let impedance = cloneData(nameplateImpedance || comp.seriesOhms || (readsAsCable ? cableReader.symbol(comp) : extractImpedance(comp)));
      let zeroImpedance = isZeroImpedance(impedance);
      if (isTransformerComponent(comp) && !nameplateImpedance && !zeroImpedance) {
        warnings.push(`Transformer ${describeComponent(comp)} has no %Z and kVA, so its entered ohms are used as ${fromBus.baseKV} kV side ohms. Enter %Z and kVA to be sure of the voltage drop.`);
      }
      const electricalExtras = transformerElectricalExtras(comp, fromBus, ratedRatio);
      const tap = combineTap(electricalExtras.tap, ratedRatio?.used ? ratedRatio.ratio : 1);
      const ratioWarning = ratedRatioWarning(comp, ratedRatio, fromBus, toBus, electricalExtras.tap);
      if (ratioWarning) warnings.push(ratioWarning);
      // Cables set on the wires to the two buses are in series with the device. The solver takes branch ohms on
      // the voltage of the from bus but past the tap, so a cable ahead of a transformer is referred through its
      // tap, and one behind it across the ratio of the bus voltages.
      const voltageRatio = fromBus.baseKV > 0 && toBus.baseKV > 0 ? fromBus.baseKV / toBus.baseKV : 1;
      const tapRatio = Number(tap?.ratio ?? tap ?? 1) || 1;
      [[wireOhmsBetween(comp, fromBus), 1 / tapRatio ** 2], [wireOhmsBetween(comp, toBus), voltageRatio ** 2]].forEach(([wireOhms, scale]) => {
        if (!wireOhms) return;
        impedance = { r: impedance.r + wireOhms.r * scale, x: impedance.x + wireOhms.x * scale };
        zeroImpedance = isZeroImpedance(impedance);
      });
      if (zeroImpedance) {
        const connectionImpedanceCandidates = [
          fromConnectionEntry?.impedance,
          fromConnectionEntry?.seriesImpedance,
          fromConnectionEntry?.cable?.impedance,
          fromConnectionEntry?.cable,
          toConnectionEntry?.impedance,
          toConnectionEntry?.seriesImpedance,
          toConnectionEntry?.cable?.impedance,
          toConnectionEntry?.cable
        ];
        for (const candidate of connectionImpedanceCandidates) {
          if (!candidate || typeof candidate !== 'object') continue;
          const wireImpedance = normalizeImpedance(candidate);
          if (isZeroImpedance(wireImpedance)) continue;
          impedance = wireImpedance;
          zeroImpedance = false;
          break;
        }
      }
      const explicitTie = zeroImpedance;
      const shunt = electricalExtras.shunt;
      const rating = comp.rating ?? comp.ampacity ?? comp.currentRating;
      const phases = comp.phases ? cloneData(comp.phases) : undefined;
      const componentName = typeof comp.name === 'string' ? comp.name : undefined;
      const componentLabel = typeof comp.label === 'string' ? comp.label : undefined;
      const componentRef = typeof comp.ref === 'string' ? comp.ref : undefined;
      const branch = {
        id: comp.id,
        type: comp.type,
        subtype: comp.subtype,
        from: fromId,
        to: toId,
        impedance,
        tap,
        shunt,
        rating,
        ratingKva: getTransformerRatedKva(comp),
        phases,
        name: componentName,
        label: componentLabel,
        ref: componentRef,
        idealTie: explicitTie
      };
      if (electricalExtras.coreLossKw !== null && electricalExtras.coreLossKw !== undefined) branch.coreLossKw = electricalExtras.coreLossKw;
      if (electricalExtras.magnetizingKvar !== null && electricalExtras.magnetizingKvar !== undefined) branch.magnetizingKvar = electricalExtras.magnetizingKvar;
      if (electricalExtras.phaseShiftDeg !== null && electricalExtras.phaseShiftDeg !== undefined) branch.phaseShiftDeg = electricalExtras.phaseShiftDeg;
      if (isTransformerComponent(comp)) {
        branch.phaseShiftModel = comp.phaseShiftModel ?? comp.props?.phaseShiftModel ?? null;
        branch.screeningWarnings = [
          branch.phaseShiftModel === 'magnitude-only-zero-angle-assumption'
            ? 'Synthesized transformer uses a balanced positive-sequence magnitude-only model; physical winding phase displacement is not inferred from connection labels or claimed to be zero.'
            : 'Transformer uses a balanced positive-sequence model; winding phase displacement is not inferred from connection labels.',
          electricalExtras.magnetizingKvar === null ? 'Magnetizing current/reactive power is excluded because sourced magnetizing data is unavailable.' : null
        ].filter(Boolean);
      }
      branches.push(branch);
      if (fromBus) {
        if (!Array.isArray(fromBus.connections)) fromBus.connections = [];
        const exists = fromBus.connections.some(conn => conn.target === toId && (conn.componentId || conn.id) === comp.id);
        if (!exists) {
          const connectionEntry = toConnectionEntry;
          const portIndex = toPortIndex;
          const connectionSide = toSide;
          const connectionConfig = connectionSide ? getTransformerConnectionSetting(comp, connectionSide) : null;
          const busConn = {
            target: toId,
            impedance: cloneData(branch.impedance),
            tap: branch.tap ? cloneData(branch.tap) : undefined,
            shunt: branch.shunt ? cloneData(branch.shunt) : undefined,
            rating: branch.rating,
            ratingKva: branch.ratingKva,
            phases,
            componentId: comp.id,
            componentType: comp.type,
            componentSubtype: comp.subtype,
            componentName,
            componentLabel,
            componentRef,
            componentPort: portIndex,
            connectionSide,
            connectionConfig,
            phaseShiftModel: branch.phaseShiftModel,
            magnetizingKvar: branch.magnetizingKvar,
            idealTie: explicitTie
          };
          fromBus.connections.push(busConn);
        }
      }
    });
  });

  warnings.push(...cableReader.warnings());
  markUnsolvedBuses({ buses, branches, busMap, islandByNode, fedIslands, sourceDrawn });
  return { buses, branches, warnings, ...(unusedSources.length ? { unusedSources } : {}) };
}

/**
 * The buses of a model from its supply bus down, for a study that starts at a drawn bus and brings its own
 * source impedance. Nodes the model added between the source and the first drawn bus are left out. The supply
 * bus is null where the reference is not behind a drawn bus.
 * @param {any[]} buses
 * @returns {{ supplyBus: any, buses: any[] }}
 */
export function busesFromSupply(buses) {
  const slack = buses.find(isSlackBus);
  if (!slack?.internalNode) return { supplyBus: slack || null, buses };
  const byId = new Map(buses.map(bus => [bus.id, bus]));
  const neighbors = new Map();
  buses.forEach(bus => (bus.connections || []).forEach(conn => {
    if (!byId.has(conn?.target)) return;
    registerConnection(neighbors, bus.id, conn.target);
    registerConnection(neighbors, conn.target, bus.id);
  }));
  const ahead = new Set([slack.id]);
  let supplyBus = null;
  for (const id of ahead) {
    for (const next of neighbors.get(id) || []) {
      const bus = byId.get(next);
      if (!bus.internalNode) supplyBus = supplyBus || bus;
      else if (!bus.load && !bus.shunt) ahead.add(next);
    }
  }
  return supplyBus ? { supplyBus, buses: buses.filter(bus => !ahead.has(bus.id)) } : { supplyBus: slack, buses };
}

/** Voltages within this ratio are one level: 440 V and 480 V are, 208 V and 240 V, or 480 V and 600 V, are not. */
const SAME_LEVEL = 1.1;

/**
 * The wires that run straight from one bus to another. The solver reads them from the bus. Listed as branches, they
 * also count as connections before the run, and each has its name and its own outage. A wire without ohms is a tie,
 * as the solver has it, unless it joins two voltage levels: there a transformer is missing.
 * @param {any[]} buses
 * @param {Map<string, any>} busMap
 * @param {any[]} known branches already made from the drawing
 */
function busToBusWires(buses, busMap, known) {
  const taken = new Set(known.map(branch => branch.id));
  const found = [];
  buses.forEach(bus => (bus.connections || []).forEach(conn => {
    const far = conn?.target === bus.id ? null : busMap.get(conn?.target);
    if (!far) return;
    const idealTie = !hasImpedance(conn.impedance);
    if (idealTie && Math.max(bus.baseKV / far.baseKV, far.baseKV / bus.baseKV) > SAME_LEVEL) return;
    const own = conn.componentId || conn.id;
    // With its own record it is there already, made from the list of circuits.
    if (own && taken.has(own)) return;
    const tag = conn.cable?.tag || conn.cableRef || conn.cable_tag;
    const id = own || [tag, `${bus.id}->${far.id}`, `${bus.id}->${far.id} ${found.length}`].find(candidate => candidate && !taken.has(candidate));
    taken.add(id);
    const type = conn.componentType || (tag || !idealTie ? 'cable' : 'wire');
    const name = conn.componentName || tag || `${describeComponent(bus)} to ${describeComponent(far)}`;
    Object.assign(conn, { componentId: id, componentName: name }, idealTie ? {} : { componentType: type });
    found.push({
      id, type, from: bus.id, to: far.id, impedance: idealTie ? { r: 0, x: 0 } : cloneData(conn.impedance),
      rating: conn.rating ?? conn.cable?.ampacityA, phases: conn.phases, name, label: name, idealTie
    });
  }));
  return found;
}

/**
 * Tell a bus no closed path reaches from a source (`deEnergized`) from one that is wired to a source
 * by a path this model has no branch for (`feedNotModelled`).
 * A drawing with no source at all is left alone; the solver then takes its first bus as the source.
 */
function markUnsolvedBuses({ buses, branches, busMap, islandByNode, fedIslands, sourceDrawn }) {
  if (!sourceDrawn) return;
  buses.filter(bus => (extractPQ(bus.generation)?.kw || 0) > 0).forEach(bus => fedIslands.add(islandByNode.get(bus.id)));
  const modelled = new Map();
  branches.forEach(branch => {
    registerConnection(modelled, branch.from, branch.to);
    registerConnection(modelled, branch.to, branch.from);
  });
  buses.forEach(bus => (bus.connections || []).forEach(conn => {
    if (!busMap.has(conn?.target)) return;
    registerConnection(modelled, bus.id, conn.target);
    registerConnection(modelled, conn.target, bus.id);
  }));
  const references = buses.filter(bus => isSlackBus(bus) || (extractPQ(bus.generation)?.kw || 0) > 0);
  const reached = new Set(references.map(bus => bus.id));
  const queue = [...reached];
  for (let head = 0; head < queue.length; head += 1) {
    for (const neighbor of modelled.get(queue[head]) || []) {
      if (reached.has(neighbor)) continue;
      reached.add(neighbor);
      queue.push(neighbor);
    }
  }
  buses.forEach(bus => {
    if (!fedIslands.has(islandByNode.get(bus.id))) bus.deEnergized = true;
    else if (!reached.has(bus.id)) bus.feedNotModelled = true;
  });
}
