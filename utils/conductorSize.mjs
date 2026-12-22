// @ts-check
/**
 * One reading of conductor size text for every calculation.
 *
 * Schedules, drawings and vendor lists write the same conductor many ways: '#1/0 AWG', '1/0', '500 MCM',
 * '3-#1/0 CU', '3/C #2 AWG', '35 mm²'. This module turns the text into one size, or says why it can't.
 *
 * Rules that matter:
 * - A number in front ('3-#1/0', '3/C', '(3) #2') is the number of conductors in one set. It is never the
 *   number of parallel sets; those belong in the Parallel Count field, and text that names sets is refused.
 * - A metric size is a metric size. '2.5 mm²' is never AWG 2 and '16 mm²' is never AWG 16.
 * - Text that is only partly understood is refused, so a wrong size can't slip into a study.
 */

/**
 * @typedef {object} ConductorSize
 * @property {'awg'|'kcmil'|'metric'|''} system   '' when the text can't be read
 * @property {string} key         '12', '1/0', '500' or, for metric, '35 mm²'
 * @property {string} label       '#12 AWG', '1/0 AWG', '500 kcmil', '35 mm²'
 * @property {number} circularMils
 * @property {number} areaMm2
 * @property {number|null} conductors  conductors per set named in the text, null when it names none
 * @property {'copper'|'aluminum'|''} material  material named in the text
 * @property {string} problem     why the text can't be read, '' when it can
 */

/** Circular mils of the AWG sizes, NEC Chapter 9 Table 8 (22 and 20 AWG by formula). */
const AWG_CIRCULAR_MILS = Object.freeze({
  22: 642, 20: 1020, 18: 1624, 16: 2583, 14: 4107, 12: 6530, 10: 10380, 8: 16510, 6: 26240, 4: 41740,
  3: 52620, 2: 66360, 1: 83690, '1/0': 105600, '2/0': 133100, '3/0': 167800, '4/0': 211600,
});

/** kcmil sizes that may be written as a bare number. */
const STANDARD_KCMIL = new Set([250, 300, 350, 400, 500, 600, 700, 750, 800, 900, 1000, 1250, 1500, 1750, 2000]);

export const MM2_PER_CIRCULAR_MIL = 0.000506707479;

const METRIC = /(\d+(?:[.,]\d+)?)\s*(?:MM\s*(?:\^\s*2|2|²)|SQ\.?\s*MM\.?)(?![A-Z0-9])/;
const INSULATION_WORDS = /\b(?:THHN|THWN|THHW|THW|TW|XHHW|XHH|RHH|RHW|USE|MTW|TFFN|TFN|XLPE|EPR|PVC|LSZH|MC|TC|SOOW|SO|SHIELDED|UNSHIELDED|TWISTED|STRANDED|STR|SOLID|SOL|BARE|TINNED|INSULATED|CABLE|WIRE|CONDUCTORS?|TYPE|CLASS\s+[BC])(?:-2)?\b/g;
const ALUMINUM_WORDS = /\b(?:AL|ALUM|ALUMINUM|ALUMINIUM)\b/;
const COPPER_WORDS = /\b(?:CU|COPPER)\b/;
const SETS_WORDS = /^\(\s*\d+\s*\)\s*\d+\s*(?:\/?\s*C\b|[-–—]\s*[#\d]|#)|\bSETS?\b|\bPER\s+PHASE\b|\bPARALLEL\b|\bRUNS?\b|\d\s*[X×]?\s*\(\s*\d+\s*(?:\/?\s*C\b|[-–—X×]|#)/;
/** A ground conductor named after the phase conductors: ', 1-#6 G', '+ #8 GND', 'W/ GROUND'. */
const GROUND_PART = /\s*(?:,|\+|&|\/\s*W\b|\bW\/|\bWITH\b|\bAND\b|\bPLUS\b)\s*[^,+&]*?(?:\d\s*G|\bG|\bGND|\bGRD|\bGROUND|\bEGC)\b[^,+&]*$/;

/** @type {Map<string, Readonly<ConductorSize>>} */
const cache = new Map();

/** @param {string} problem @param {Partial<ConductorSize>} [extra] @returns {ConductorSize} */
const unreadable = (problem, extra = {}) => ({
  system: '', key: '', label: '', circularMils: 0, areaMm2: 0, conductors: null, material: '', problem, ...extra,
});

/** Circular mils of an AWG gauge: 1 for #1, 0 for 1/0, -1 for 2/0. @param {number} gauge */
const awgFormulaCircularMils = gauge => (5 * 92 ** ((36 - gauge) / 39)) ** 2;

/**
 * Split the leading conductor count off: '3-#2', '3/C 500 KCMIL', '3C #2', '(3) #12', '3#12', '3X35 MM²'.
 * @param {string} text
 * @returns {{ count: number|null, rest: string }}
 */
function leadingCount(text) {
  const match = text.match(/^\(\s*(\d{1,3})\s*\)\s*[-–—]?\s*(?=[#\d])/)
    || text.match(/^(\d{1,3})\s*\/?\s*C(?:ONDUCTORS?|ONDS?|OND)?\b\.?\s*[-–—,X×]?\s*(?=[#\d])/)
    || text.match(/^(\d{1,3})\s*[-–—]\s*(?=[#\d])/)
    || text.match(/^(\d{1,3})\s*[X×]?\s*(?=#)/)
    || text.match(/^(\d{1,3})\s*[X×]\s*(?=\d+(?:[.,]\d+)?\s*(?:AWG|KCMIL|MCM|KCM|MM|SQ|\/\s*0))/);
  if (!match || Number(match[1]) < 1) return { count: null, rest: text };
  return { count: Number(match[1]), rest: text.slice(match[0].length) };
}

/** @param {unknown} value @returns {ConductorSize} */
function parse(value) {
  const original = String(value ?? '').trim();
  if (!original) return unreadable('no conductor size');
  let text = original.toUpperCase().replace(/\u00A0/g, ' ').replace(/\s+/g, ' ');
  if (SETS_WORDS.test(text)) {
    return unreadable(`"${original}" names parallel sets; enter one conductor size, and the sets as the parallel count`);
  }
  const phasePart = text.replace(GROUND_PART, '').replace(/(?:\s(?:G|GND|GRD|GROUND|EGC)|(?<=\d)G)$/, '');
  /** @type {ConductorSize['material']} */
  let material = '';
  if (ALUMINUM_WORDS.test(phasePart)) material = COPPER_WORDS.test(phasePart) ? '' : 'aluminum';
  else if (COPPER_WORDS.test(phasePart)) material = 'copper';
  text = phasePart
    .replace(new RegExp(ALUMINUM_WORDS, 'g'), ' ').replace(new RegExp(COPPER_WORDS, 'g'), ' ')
    .replace(INSULATION_WORDS, ' ').replace(/\s+/g, ' ').trim();
  // '4/0 AWG (107 mm²)' states the same conductor twice; the AWG or kcmil size comes first.
  if (/(?:AWG|KCMIL|MCM|KCM)/.test(text)) text = text.replace(/\(\s*[\d.,]+\s*(?:MM\s*(?:\^?2|²)|SQ\.?\s*MM\.?)\s*\)/, '').trim();
  // '8 PR #16' and '4 TRIAD #18' count groups of two and three conductors.
  const group = text.match(/^(\d{1,3})\s*[-–—]?\s*(PR|PAIRS?|TRIADS?|TR)\b\s*[-–—,X×]?\s*(?=[#\d])/);
  // '12-3' is how a #12 cable with three conductors is sold, and also '12 conductors, #3'. '3-12' has one reading.
  const ambiguous = text.match(/^(\d{1,2})\s*[-–—]\s*([2-5])\s*(AWG)?$/);
  if (ambiguous && ambiguous[1] !== ambiguous[2] && [6, 8, 10, 12, 14, 16, 18, ...(ambiguous[3] ? [] : [4])].includes(Number(ambiguous[1]))) {
    return unreadable(`"${original}" can mean #${ambiguous[1]} with ${ambiguous[2]} conductors or #${ambiguous[2]} with ${ambiguous[1]}; write it as "${ambiguous[2]}-#${ambiguous[1]}" or "${ambiguous[1]}-#${ambiguous[2]}"`);
  }
  const { count, rest } = group
    ? { count: Number(group[1]) * (group[2].startsWith('P') ? 2 : 3), rest: text.slice(group[0].length) }
    : leadingCount(text);
  const size = rest.replace(/[\s,;.]+$/, '').trim();
  /** @type {(fields: Pick<ConductorSize, 'system'|'key'|'label'|'circularMils'|'areaMm2'>) => ConductorSize} */
  const found = fields => ({ ...fields, conductors: count, material, problem: '' });

  const metric = size.match(METRIC);
  if (metric) {
    const areaMm2 = Number(metric[1].replace(',', '.'));
    if (metric[0].length !== size.length || !(areaMm2 > 0)) return unreadable(`"${original}" isn't a size this app can read`);
    const key = `${areaMm2} mm²`;
    return found({ system: 'metric', key, label: key, circularMils: areaMm2 / MM2_PER_CIRCULAR_MIL, areaMm2 });
  }

  // '00' to '0000' are 2/0 to 4/0. A lone 0 is more likely an empty number field than 1/0, so it needs '#' or 'AWG'.
  const aught = size.match(/^#?\s*([1-4])\s*\/\s*0\s*(?:AWG)?$/)
    || size.match(/^#\s*(0{1,4})\s*(?:AWG)?$/)
    || (count ? null : size.match(/^(0{1,4})\s*AWG$/) || size.match(/^(0{2,4})$/));
  if (aught) {
    const zeros = /^0/.test(aught[1]) ? aught[1].length : Number(aught[1]);
    const key = /** @type {'1/0'|'2/0'|'3/0'|'4/0'} */ (`${zeros}/0`);
    const circularMils = AWG_CIRCULAR_MILS[key];
    return found({ system: 'awg', key, label: `${key} AWG`, circularMils, areaMm2: circularMils * MM2_PER_CIRCULAR_MIL });
  }

  const kcmil = size.match(/^(\d{2,4}(?:\.\d+)?)\s*(?:KCMIL|MCM|KCM)$/) || size.match(/^(\d{3,4})$/);
  if (kcmil) {
    const number = Number(kcmil[1]);
    if (/[A-Z]/.test(size) ? number > 0 : STANDARD_KCMIL.has(number)) {
      const key = String(number);
      const circularMils = number * 1000;
      return found({ system: 'kcmil', key, label: `${key} kcmil`, circularMils, areaMm2: circularMils * MM2_PER_CIRCULAR_MIL });
    }
  }

  const awg = size.match(/^(#?)\s*(\d{1,2})\s*(AWG)?$/);
  if (awg) {
    const gauge = Number(awg[2]);
    const standard = /** @type {Record<string, number>} */ (AWG_CIRCULAR_MILS)[String(gauge)];
    // Without '#' or 'AWG', only a gauge that conductors are made in is taken as one: 35 and 70 are metric sizes.
    if (gauge >= 1 && gauge <= 40 && (standard || awg[1] || awg[3])) {
      const circularMils = standard ?? awgFormulaCircularMils(gauge);
      return found({ system: 'awg', key: String(gauge), label: `#${gauge} AWG`, circularMils, areaMm2: circularMils * MM2_PER_CIRCULAR_MIL });
    }
  }
  return unreadable(`"${original}" isn't a size this app can read`);
}

/**
 * Read conductor size text. The result is shared and frozen.
 * @param {unknown} value
 * @returns {Readonly<ConductorSize>}
 */
export function parseConductorSize(value) {
  const text = String(value ?? '');
  const known = cache.get(text);
  if (known) return known;
  const parsed = Object.freeze(parse(text));
  if (cache.size > 2000) cache.clear();
  cache.set(text, parsed);
  return parsed;
}

/** AWG or kcmil table key: '12', '1/0', '500'. '' for metric and unreadable text. @param {unknown} value */
export function conductorSizeKey(value) {
  const size = parseConductorSize(value);
  return size.system === 'awg' || size.system === 'kcmil' ? size.key : '';
}

/** The app's own spelling: '#12 AWG', '1/0 AWG', '500 kcmil'. '' for metric and unreadable text. @param {unknown} value */
export function conductorSizeLabel(value) {
  const size = parseConductorSize(value);
  return size.system === 'awg' || size.system === 'kcmil' ? size.label : '';
}

/** True when the text is a metric cross-section. @param {unknown} value */
export const isMetricSize = value => parseConductorSize(value).system === 'metric';

/**
 * Conductor material: the material entered on the record, else the one named in its size text.
 * @param {unknown} entered
 * @param {unknown} sizeText
 * @returns {string} '' when neither names one
 */
export function conductorMaterialOf(entered, sizeText) {
  return String(entered ?? '').trim() || parseConductorSize(sizeText).material;
}

/**
 * A sentence for a study that only has AWG and kcmil tables, '' when the size can be used there.
 * @param {unknown} value
 */
export function awgSizeProblem(value) {
  const size = parseConductorSize(value);
  if (size.system === 'metric') return `${size.label} is a metric size and this table lists AWG and kcmil sizes; enter the AWG or kcmil size`;
  return size.problem;
}
