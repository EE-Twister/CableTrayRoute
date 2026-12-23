// @ts-check
/** What differs between the ductbank as this page kept it and the project's schedules. */
import { conductorSizeKey } from '../../utils/conductorSize.mjs';

/** @param {any} value */
const plain = value => String(value ?? '').trim().toLowerCase();
/** @param {any} a the page's value @param {any} b the schedule's value, '' when it has none */
const same = (a, b) => plain(b) === '' || plain(a) === plain(b)
  || (plain(a) !== '' && Number.isFinite(Number(a)) && Number(a) === Number(b)) || (conductorSizeKey(a) !== '' && conductorSizeKey(a) === conductorSizeKey(b));
const CABLE_FIELDS = ['conductors', 'conductor_size', 'conductor_material', 'diameter', 'est_load', 'insulation_type', 'insulation_rating'];
const CONDUIT_FIELDS = ['conduit_type', 'trade_size'];

/** @param {any[]} here @param {any[]} there @param {string} name the field that names a row @param {string[]} fields */
function differing(here, there, name, fields) {
  const byName = new Map((here || []).map(row => [plain(row[name]), row]));
  const names = new Set((there || []).map(row => plain(row[name])));
  return {
    changed: (there || []).filter(row => byName.has(plain(row[name])) && fields.some(field => !same(byName.get(plain(row[name]))[field], row[field]))).map(row => String(row[name])),
    added: (there || []).filter(row => plain(row[name]) && !byName.has(plain(row[name]))).map(row => String(row[name])),
    gone: (here || []).filter(row => plain(row[name]) && !names.has(plain(row[name]))).map(row => String(row[name])),
  };
}

/**
 * @param {{ cables: any[], conduits: any[] }} page the rows on the page
 * @param {{ cables: any[], conduits: any[] } | null} route from buildProjectDuctbankRoute()
 * @returns {string[]} sentences, none when they agree
 */
export function scheduleDifferences(page, route) {
  if (!route) return [];
  /** @type {Array<[string, { changed: string[], added: string[], gone: string[] }]>} */
  const parts = [['cable', differing(page.cables, route.cables, 'tag', CABLE_FIELDS)], ['conduit', differing(page.conduits, route.conduits, 'conduit_id', CONDUIT_FIELDS)]];
  return parts.flatMap(([word, { changed, added, gone }]) => {
    /** @param {string[]} names @param {string} one @param {string} many */
    const say = (names, one, many) => (names.length ? [`${names.length} ${word}${names.length === 1 ? '' : 's'} ${names.length === 1 ? one : many}: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}.`] : []);
    return [...say(changed, 'differs', 'differ'), ...say(added, 'is new in the schedules', 'are new in the schedules'), ...say(gone, 'is no longer in this ductbank there', 'are no longer in this ductbank there')];
  });
}
