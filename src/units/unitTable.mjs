// @ts-check
/**
 * Every unit the app converts, with exact factors.
 *
 * Values stay stored and calculated in the unit they have today, the "base unit". A page names that
 * unit ("ft"); this table says what to show instead in the other system ("m") and how to convert.
 *
 * Factors: NIST Special Publication 811 (2008), Appendix B, and the exact definitions it lists:
 * 1 in = 25.4 mm, 1 lb = 0.45359237 kg, 1 lbf = 4.4482216152605 N, 1 cal(th) = 4.184 J,
 * 1 BTU(IT) = 1055.05585262 J, 1 US gal = 3.785411784 L.
 *
 * Conductor sizes (AWG, kcmil, mm²), trade sizes and motor hp are names, not measurements. They are
 * not in this table, so nothing can convert them by accident.
 */

const FT = 0.3048;
const IN = 0.0254;
const MI = 1609.344;
const LB = 0.45359237;
const LBF = 4.4482216152605;

/**
 * @typedef {object} Unit
 * @property {string} quantity  what it measures, in words a person reads
 * @property {'imperial'|'metric'} system
 * @property {string} label     how it is written
 * @property {string} other     the key shown in the other system
 * @property {number} si        multiply by this for the SI value
 * @property {number} [offset]  added before multiplying (temperatures)
 * @property {string[]} aliases other ways pages write it
 */

/** @type {Record<string, Unit>} */
const table = {};

/** Quantities that are the same kind of thing, so one can be converted to the other. */
const KIND = {
  sizes: 'length', lengths: 'length', distances: 'length',
  areas: 'area', 'section areas': 'area', 'wind speeds': 'speed', speeds: 'speed'
};

/**
 * One imperial and one metric unit that stand for each other.
 * @param {string} quantity
 * @param {[string, number, string, string[], number?]} imperial key, SI factor, label, aliases, offset
 * @param {[string, number, string, string[], number?]} metric
 */
function pair(quantity, imperial, metric) {
  /** @type {[any, any, 'imperial'|'metric'][]} */
  const sides = [[imperial, metric, 'imperial'], [metric, imperial, 'metric']];
  for (const [[key, si, label, aliases, offset], [other], system] of sides) {
    // The first pair a unit appears in is the usual one; later pairs only add a choice.
    if (!table[key]) table[key] = { quantity, system, label, other, si, aliases: [...new Set([label, ...aliases])], ...(offset ? { offset } : {}) };
  }
}

pair('lengths', ['ft', FT, 'ft', ['feet', 'foot', 'FT']], ['m', 1, 'm', ['metres', 'meters', 'metre', 'meter']]);
pair('sizes', ['in', IN, 'in', ['inches', 'inch', 'in.', '"', '″']], ['mm', 0.001, 'mm', ['millimetres', 'millimeters']]);
pair('sizes', ['in', IN, 'in', []], ['cm', 0.01, 'cm', []]);
pair('distances', ['mi', MI, 'mi', ['miles', 'mile']], ['km', 1000, 'km', ['kilometres', 'kilometers']]);
pair('areas', ['ft2', FT * FT, 'ft²', ['sq ft', 'ft^2', 'ft2', 'square feet']], ['m2', 1, 'm²', ['m^2', 'm2', 'square metres']]);
pair('section areas', ['in2', IN * IN, 'in²', ['sq in', 'in^2', 'in2', 'square inches']], ['mm2', 1e-6, 'mm²', ['mm^2', 'mm2']]);
pair('section areas', ['in2', IN * IN, 'in²', ['sq in', 'in^2', 'in2', 'square inches']], ['cm2', 1e-4, 'cm²', ['cm^2', 'cm2']]);
pair('volumes', ['ft3', FT ** 3, 'ft³', ['cu ft', 'ft^3', 'ft3']], ['m3', 1, 'm³', ['m^3', 'm3']]);
pair('volumes', ['yd3', 0.9144 ** 3, 'yd³', ['cu yd', 'yd^3', 'yd3', 'CY']], ['m3', 1, 'm³', []]);
pair('volumes', ['in3', IN ** 3, 'in³', ['cu in', 'in^3', 'in3']], ['cm3', 1e-6, 'cm³', ['cm^3', 'cm3']]);
pair('volumes', ['gal', 0.003785411784, 'gal', ['gallons']], ['L', 0.001, 'L', ['litres', 'liters']]);
pair('weights', ['lb', LB, 'lb', ['lbs', 'pounds']], ['kg', 1, 'kg', []]);
pair('forces', ['lbf', LBF, 'lbf', ['lb', 'lbs', 'pounds']], ['N', 1, 'N', ['newtons']]);
pair('forces', ['kip', 1000 * LBF, 'kip', ['kips']], ['kN', 1000, 'kN', []]);
pair('weights per length', ['lb/ft', LB / FT, 'lb/ft', ['lbs/ft', 'plf', 'lb/linear ft', 'lbs per foot']], ['kg/m', 1, 'kg/m', []]);
pair('forces per length', ['lbf/ft', LBF / FT, 'lbf/ft', ['lb/ft', 'lbs/ft', 'plf']], ['N/m', 1, 'N/m', []]);
pair('pressures', ['psf', LBF / (FT * FT), 'psf', ['lbs/ft²', 'lb/ft²', 'lbf/ft²', 'lb/ft^2', 'lbs/ft^2']], ['Pa', 1, 'Pa', []]);
pair('pressures', ['psi', LBF / (IN * IN), 'psi', ['lbf/in²', 'lb/in²']], ['kPa', 1000, 'kPa', []]);
pair('densities', ['lb/ft3', LB / FT ** 3, 'lb/ft³', ['lbs/ft³', 'pcf', 'lb/ft^3']], ['kg/m3', 1, 'kg/m³', ['kg/m^3']]);
pair('moments', ['lbf-ft', LBF * FT, 'lbf·ft', ['ft-lb', 'lb-ft', 'ft·lb', 'lb·ft', 'ft-lbf']], ['N-m', 1, 'N·m', ['N-m', 'Nm']]);
pair('moments of inertia', ['lb-ft2', LB * FT * FT, 'lb·ft²', ['lb-ft²', 'lb-ft2', 'WK²']], ['kg-m2', 1, 'kg·m²', ['kg-m²', 'kg-m2']]);
pair('wind speeds', ['mph', MI / 3600, 'mph', []], ['m/s', 1, 'm/s', []]);
pair('wind speeds', ['mph', MI / 3600, 'mph', []], ['km/h', 1000 / 3600, 'km/h', ['kph']]);
pair('speeds', ['ft/s', FT, 'ft/s', ['fps']], ['m/s', 1, 'm/s', []]);
pair('speeds', ['ft/min', FT / 60, 'ft/min', ['fpm']], ['m/min', 1 / 60, 'm/min', []]);
pair('air flows', ['cfm', FT ** 3 / 60, 'cfm', ['CFM', 'ft³/min']], ['m3/h', 1 / 3600, 'm³/h', []]);
pair('temperatures', ['degF', 5 / 9, '°F', ['ºF', 'deg F'], -32], ['degC', 1, '°C', ['ºC', 'deg C']]);
pair('temperature differences', ['degF-diff', 5 / 9, '°F', ['ºF', 'deg F', 'F°']], ['degC-diff', 1, '°C', ['ºC', 'deg C']]);
pair('power per length', ['W/ft', 1 / FT, 'W/ft', ['watts/ft']], ['W/m', 1, 'W/m', []]);
pair('power densities', ['W/ft2', 1 / (FT * FT), 'W/ft²', ['W/sq ft', 'W/ft^2']], ['W/m2', 1, 'W/m²', ['W/m^2']]);
pair('heat flows', ['BTU/h', 1055.05585262 / 3600, 'BTU/h', ['BTU/hr', 'Btu/h', 'BTUH']], ['W', 1, 'W', []]);
pair('incident energies', ['cal/cm2', 41840, 'cal/cm²', ['cal/cm^2']], ['J/cm2', 10000, 'J/cm²', ['J/cm^2']]);
pair('light levels', ['fc', 1 / (FT * FT), 'fc', ['foot-candles', 'footcandles']], ['lx', 1, 'lx', ['lux']]);
pair('soil resistivities', ['ohm-cm', 0.01, 'Ω·cm', ['ohm-cm', 'ohm·cm', 'Ω-cm']], ['ohm-m', 1, 'Ω·m', ['ohm-m', 'ohm·m', 'Ω-m']]);
pair('thermal resistivities', ['C-cm/W', 0.01, '°C·cm/W', ['°C-cm/W', 'K·cm/W', 'C-cm/W']], ['K-m/W', 1, 'K·m/W', ['°C·m/W', 'K-m/W', '°C-m/W']]);
pair('resistances per length', ['ohm/kft', 1 / FT, 'Ω/kft', ['ohm/kft', 'Ω/1000 ft', 'ohm/1000 ft', 'Ω/1000ft']], ['ohm/km', 1, 'Ω/km', ['ohm/km']]);
pair('current densities', ['mA/ft2', 1 / (FT * FT), 'mA/ft²', ['mA/ft^2', 'mA/sq ft']], ['mA/m2', 1, 'mA/m²', ['mA/m^2']]);
pair('magnetic fields', ['mG', 0.1, 'mG', []], ['uT', 1, 'µT', ['uT', 'μT']]);
pair('costs per length', ['$/ft', 1 / FT, '$/ft', ['per ft']], ['$/m', 1, '$/m', ['per m']]);
pair('densities per area', ['/mi2', 1 / (MI / 1000) ** 2, '/mi²', []], ['/km2', 1, '/km²', []]);

// A soil resistivity in ohm-metres is written that way in both systems (IEEE Std 80).
table['ohm-m'].other = 'ohm-m';
// Metric pages give conductor and insulation temperatures in °C in both systems, as the NEC does.
// Declare "degC" only for a weather or room temperature that a person thinks of in °F.

export const UNITS = Object.freeze(table);
export const UNIT_SYSTEMS = Object.freeze(['imperial', 'metric']);

/** @param {string} key @returns {Unit} */
export function unitOf(key) {
  const unit = Object.hasOwn(UNITS, key) ? UNITS[key] : null;
  if (!unit) throw new Error(`Unknown unit "${key}". Add it to src/units/unitTable.mjs.`);
  return unit;
}

export const isUnit = key => Object.hasOwn(UNITS, String(key));

/**
 * The key shown for a base unit in a system. `other` picks another unit of the same kind for the
 * converted side, for example km/h for mph, or kN for lbf.
 * @param {string} base @param {string} system @param {string} [other]
 */
export function shownUnit(base, system, other = '') {
  const unit = unitOf(base);
  if (system !== 'metric' && system !== 'imperial') return base;
  if (unit.system === system) return base;
  if (!other) return unit.other;
  if (unitOf(other).system !== system || kindOf(other) !== kindOf(base)) throw new Error(`"${other}" can't stand for "${base}" in ${system} units.`);
  return other;
}

/** What kind of thing a unit measures. Only units of one kind convert to each other. @param {string} key */
export const kindOf = key => KIND[unitOf(key).quantity] || unitOf(key).quantity;

/** Removes the last few bits of binary rounding, so 3.6576 m is 12 ft and not 12.000000000000002. */
export const tidy = value => (Number.isFinite(value) ? Number(value.toPrecision(12)) : value);

/**
 * Convert a number from one unit to another of the same kind.
 * @param {number} value @param {string} from @param {string} to
 */
export function convert(value, from, to) {
  if (from === to) return value;
  const a = unitOf(from);
  const b = unitOf(to);
  if (kindOf(from) !== kindOf(to)) throw new Error(`${from} (${a.quantity}) can't be converted to ${to} (${b.quantity}).`);
  return tidy(((value + (a.offset || 0)) * a.si) / b.si - (b.offset || 0));
}

/** How many times smaller or larger a step of 1 becomes: 1 ft is 0.3048 m. */
export const scaleOf = (from, to) => unitOf(from).si / unitOf(to).si;
