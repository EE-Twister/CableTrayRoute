// @ts-check
/**
 * Converts the numbers and unit words inside a piece of shown text: "12.5 lbs/ft" to "18.6 kg/m".
 * Pure text in, text out. Nothing here is ever read back into a calculation.
 *
 * Text that isn't understood is returned as it is, which leaves the base number beside its base unit.
 */
import { withoutThousandsMarks } from '../../utils/numberText.mjs';
import { UNITS, convert, isUnit, kindOf, scaleOf, shownUnit, unitOf } from './unitTable.mjs';

const NUMBER = String.raw`[-−+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+|(?<=\d)\.?)(?:[eE][-+]?\d+)?`;
// Half, quarter and so on. "50/75/100 lb/ft" is three numbers.
const FRACTION = String.raw`(?:\d+[- ])?\d+\/(?:2|4|8|16|32|64)(?![\d/])`;
const VALUE = `(?:${FRACTION}|${NUMBER})`;
// "4 to 40 ft", "2–5 in", "12 × 4 in", "4, 6, 9 in": every number shares the unit at the end.
const JOIN = String.raw`(?:\s*(?:–|—|to|and|or|by|×|x|\/|-)\s*|,\s+(?:(?:and|or)\s+)?)`;
// '2" conduit' is a trade size: a name, not a width.
const NOT_TRADE = String.raw`(?!\s*-?\s*(?:trade|conduit|EMT|RMC|IMC|ENT|PVC|NPS|pipe)\b)`;
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// "in" is also a word. As a unit it follows a number and is followed by an end, a mark or one of these.
const AFTER_IN = String.raw`(?=[^\S\n]*\n|\s*(?:$|[)\],;:.×/–—<]|\([\d\uE000]|[WDHL]\b|(?:x|wide|deep|depth|high|thick|long|tall|diameter|dia|od|id|radius|cover|spacing|clear|clearance|ice|inside|outside|of|and|or|to|by|below|above|from|apart|is|are|at|on|per|under|over|with|minus|plus|max|min|maximum|minimum)\b))`;

/** @param {string} alias */
function aliasPattern(alias) {
  const text = escapeRegExp(alias);
  if (alias === 'in') return `in\\b${NOT_TRADE}${AFTER_IN}`;
  if (alias === '"' || alias === '″') return `${text}${NOT_TRADE}`;
  // Not part of a longer unit: "ft" must not match in "ft²", "ft-lb" or "lb" in "lb/ft".
  return `${text}(?![\\w²³^·/°]|[-·]\\w)`;
}

const patterns = new Map();
/** @param {string} key */
function patternsFor(key) {
  if (!patterns.has(key)) {
    const words = [...unitOf(key).aliases].sort((a, b) => b.length - a.length);
    const any = words.map(aliasPattern).join('|');
    patterns.set(key, {
      // A number, maybe a range, then the unit. A number that ends a tag, such as "CBL-101" in quotes, is no measure.
      withNumber: new RegExp(`(?<![\\w.,/]|[A-Za-z]-)(${VALUE}(?:${JOIN}${VALUE})*)(\\s*-?\\s*)(${any})`, 'g'),
      // The unit alone: the whole text, in brackets, or last after a comma.
      whole: new RegExp(`^(\\s*)(${any})(\\s*)$`),
      bracket: new RegExp(`(\\(\\s*)(${any})(?=\\s*[),;]|\\s+(?:of|per|each|from|at|above|below)\\b)|(\\([^()]*,\\s*)(${any})(?=\\s*\\))`, 'g'),
      last: new RegExp(`([,·:]\\s*)(${any})(\\s*)$`),
      // Words that can't be anything else, for labels read aloud: "Run start X in feet".
      spelled: new RegExp(`(?<![\\w])(${words.filter(word => /^[a-z]{4,}$/i.test(word)).map(escapeRegExp).join('|') || '(?!)'})(?![\\w])`, 'g')
    });
  }
  return patterns.get(key);
}

const decimalsOf = text => (/\.(\d+)/.exec(text)?.[1].length || 0);

/**
 * Decimals for a converted number. No finer than the number it came from, because its last digit was
 * already rounded, but at least three digits that mean something, so 12 ft is 3.66 m and not 3.7 m.
 * @param {number} value the converted value @param {number} decimals of the number it came from
 * @param {string} from @param {string} to
 */
export function decimalsFor(value, decimals, from, to) {
  const sameStep = Math.max(0, Math.floor(decimals - Math.log10(scaleOf(from, to)) + 1e-9));
  if (value === 0) return decimals ? sameStep : 0;
  if (unitOf(from).offset) return Math.max(decimals, 1);
  const threeDigits = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(value))));
  return Math.min(12, Math.max(decimals ? sameStep : 0, threeDigits));
}

/** @param {string} text */
function readNumber(text) {
  const clean = text.replace(/,/g, '').replace('−', '-');
  const fraction = /^(?:(\d+)[- ])?(\d+)\/(\d+)$/.exec(clean);
  return fraction ? Number(fraction[1] || 0) + Number(fraction[2]) / Number(fraction[3]) : Number(clean);
}

/** @param {string} text a number as shown @param {string} from @param {string} to */
function convertNumber(text, from, to) {
  const value = readNumber(text);
  if (!Number.isFinite(value) || text.trim() === '') return text;
  const next = convert(value, from, to);
  const decimals = decimalsOf(text);
  let shown = next.toFixed(decimalsFor(next, decimals, from, to));
  // A whole number that is exact keeps no zeros it doesn't need: 0 ft is 0 m, 50 °F is 10 °C.
  if (!decimals && shown.includes('.') && Math.abs(Number(shown) - next) < 1e-9) shown = shown.replace(/\.?0+$/, '');
  if (text.includes(',')) shown = shown.replace(/^(-?\d+)/, whole => whole.replace(/\B(?=(\d{3})+$)/g, ','));
  return /^-0(\.0+)?$/.test(shown) ? shown.slice(1) : shown;
}

const numbersIn = new RegExp(`(?<![\\w.])${VALUE}`, 'g');
const mapNumbers = (text, from, to) => text.replace(numbersIn, number => convertNumber(number, from, to));

/** A page's list of units: ["ft", "lbf/ft>kN/m"] or "ft lbf/ft". The part after ">" picks the metric unit. */
export function parseUnitList(list) {
  return (Array.isArray(list) ? list : String(list || '').split(/[\s|]+/)).filter(Boolean).map(entry => {
    const [base, other = ''] = String(entry).split('>');
    unitOf(base);
    return { base, other };
  });
}

/** True when the text holds a number followed by this unit. */
export const hasNumberWithUnit = (text, key) => isUnit(key) && new RegExp(patternsFor(key).withNumber.source).test(text);
export const hasUnitWord = (text, key) => {
  const p = patternsFor(key);
  return [p.withNumber, p.whole, p.bracket, p.last].some(pattern => new RegExp(pattern.source).test(text));
};

/**
 * Replace the unit in a field's label or a column heading: "Span (ft)" to "Span (m)".
 * Returns null when the unit isn't there, so the caller can leave the field alone.
 * @param {string} text @param {string} from @param {string} to
 */
export function convertLabel(text, from, to) {
  const { label } = unitOf(to);
  const p = patternsFor(from);
  let found = false;
  const put = (before, after = '') => { found = true; return `${before}${label}${after}`; };
  if (p.whole.test(text)) return text.replace(p.whole, (_all, before, _unit, after) => put(before, after));
  let next = text.replace(p.bracket, (_all, before, _unit, beforeComma) => put(before ?? beforeComma));
  if (!found) next = text.replace(p.last, (_all, before, _unit, after) => put(before, after));
  return found ? next : null;
}

/** Same, for text read aloud, where the unit may be spelled out. */
export function convertSpokenLabel(text, from, to) {
  const bracketed = convertLabel(text, from, to);
  if (bracketed !== null) return bracketed;
  const { spelled } = patternsFor(from);
  spelled.lastIndex = 0;
  return spelled.test(text) ? text.replace(spelled, unitOf(to).aliases.find(word => /^[a-z]{4,}$/i.test(word)) || unitOf(to).label) : null;
}

/**
 * Convert each number that is followed by one of the units named, and a unit standing alone in
 * brackets. Numbers without a unit are left as they are unless `bare` is set.
 * @param {string} text
 * @param {string|string[]} units base units the text is written in
 * @param {string} system 'imperial' or 'metric': what to show
 * @param {{ bare?: boolean, labels?: boolean }} [options] `labels: false` leaves a unit alone when no number
 *   stands before it, for text whose number may be somewhere else, as in a table heading
 */
export function convertText(text, units, system, { bare = false, labels = true } = {}) {
  let next = String(text);
  // Longer units first, and each converted part is set aside so it can't be converted twice.
  const done = [];
  const keep = shown => `\uE000${done.push(shown) - 1}\uE001`;
  let found = false;
  const list = parseUnitList(units).sort((a, b) => unitOf(b.base).label.length - unitOf(a.base).label.length);
  for (const { base, other } of list) {
    const target = shownUnit(base, system, other);
    if (target === base) continue;
    const p = patternsFor(base);
    next = next.replace(p.withNumber, (whole, numbers, gap) => {
      // "Zone 3, 12 ft" may be a list or not, so it stays as it is. "4, 6, 9 in" is one.
      if (/,\s/.test(numbers) && (numbers.match(numbersIn) || []).length < 3) return keep(whole);
      found = true;
      return keep(`${mapNumbers(numbers, base, target)}${gap.includes('-') ? gap : ' '}${unitOf(target).label}`);
    });
    const labelled = labels ? convertLabel(next, base, target) : null;
    if (labelled !== null) next = labelled;
  }
  if (bare && !found && list.length === 1) {
    const { base, other } = list[0];
    const target = shownUnit(base, system, other);
    if (target !== base) next = mapNumbers(next, base, target);
  }
  return next.replace(/\uE000(\d+)\uE001/g, (_all, index) => done[Number(index)]);
}

/** The unit a spreadsheet heading names, when it is of the same kind as the column's: "Length (m)" for "ft". */
export function headerUnit(header, base) {
  const kind = kindOf(base);
  return [base, ...Object.keys(UNITS).filter(key => key !== base && kindOf(key) === kind)]
    .find(key => convertLabel(String(header), key, key) !== null) || '';
}

/** "Length (m)" is "Length" to a table that keeps lengths in feet, and so is matched to its column. */
export const headerWithoutUnit = header => String(header ?? '').replace(/\s*\([^()]*\)\s*$/, '');

/**
 * A spreadsheet value in the column's base unit. A heading that names another unit of the same kind is
 * believed: 30.48 under "Length (m)" is 100 ft. A heading with no unit means the base unit, as before.
 */
export function importedMeasure(header, value, base) {
  if (!base || value === '' || value === null || value === undefined) return value;
  const from = headerUnit(header, base);
  const number = Number(withoutThousandsMarks(value).trim());
  return !from || from === base || !Number.isFinite(number) ? value : convert(number, from, base);
}
