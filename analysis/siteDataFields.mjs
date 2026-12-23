// @ts-check
/**
 * Site data as the user sees it: the name, unit and help of each value, the reader that says where a value comes
 * from, and the values found elsewhere in the project. The record itself is in siteData.mjs.
 */

import { drawnFrequencyHz } from './systemFrequency.mjs';
import { OLD_SNOW_MAP, OLD_WIND_MAP, PROJECT_DETAILS, REPORT_DEFAULT_C, SITE_DATA_SOURCE, SITE_VALUE_LIMITS, cleanSiteValue, looksLikeReportDefault } from './siteData.mjs';

/** @typedef {import('./siteData.mjs').SiteData} SiteData */
/**
 * @typedef {{
 *   key: string, label: string, short: string, unit: string, group: string, type: 'number' | 'choice',
 *   step?: number, options?: ReadonlyArray<{ value: string, label: string }>, help?: string
 * }} SiteField
 * @typedef {{
 *   key: string, label: string, value: number | string | null, unit: string,
 *   state: 'project' | 'study' | 'typed' | 'default' | 'missing', source: string, detail: string, href: string
 * }} SiteValue
 * @typedef {{ key: string, label: string, value: number | string, from: string, note: string, action: 'use' | 'check' }} SiteSuggestion
 */

/** @param {string} key @param {string} label @param {string} short @param {string} unit @param {string} group @param {Partial<SiteField>} [more] @returns {SiteField} */
const number = (key, label, short, unit, group, more = {}) => Object.freeze({ key, label, short, unit, group, type: /** @type {'number'} */ ('number'), ...more });
/** @param {string} key @param {string} label @param {string} short @param {string} group @param {Array<[string, string]>} options @param {Partial<SiteField>} [more] @returns {SiteField} */
const choice = (key, label, short, group, options, more = {}) => Object.freeze({
  key, label, short, unit: '', group, type: /** @type {'choice'} */ ('choice'), options: options.map(([value, text]) => ({ value, label: text })), ...more,
});

/** @type {ReadonlyArray<SiteField>} */
export const SITE_FIELDS = Object.freeze([
  number('windSpeedMph', 'Basic wind speed V', 'Wind', 'mph', 'Wind', { step: 1, help: '3-second gust at 33 ft, from the wind speed map for your risk category. Use 0 only when nothing on the site is outdoors.' }),
  choice('windSpeedBasis', 'Wind speed map', 'Wind map', 'Wind', [['asce7-10', 'ASCE 7-10, 7-16 or 7-22 (strength level)'], [OLD_WIND_MAP, 'ASCE 7-05 or earlier (allowable stress level)']], { help: 'A speed from the older maps is multiplied by 1.26 before it is used.' }),
  choice('windExposure', 'Exposure category', 'Exposure', 'Wind', [['B', 'B: suburbs, towns, woods'], ['C', 'C: open terrain'], ['D', 'D: open water, flat coast']]),
  number('windKzt', 'Topographic factor Kzt', 'Kzt', '', 'Wind', { step: 0.01, help: '1.0 on flat ground. More near a hilltop, ridge or escarpment.' }),
  number('groundSnowPsf', 'Ground snow load pg', 'Ground snow', 'psf', 'Snow and ice', { step: 1 }),
  choice('groundSnowBasis', 'Ground snow map', 'Snow map', 'Snow and ice', [['asce7-22', 'ASCE 7-22 (strength level)'], [OLD_SNOW_MAP, 'ASCE 7-16 or earlier (50-year load)']], { help: 'A load from the older maps is multiplied by 1.6 before it is used.' }),
  number('iceThicknessIn', 'Radial ice thickness', 'Ice', 'in', 'Snow and ice', { step: 0.05 }),
  number('seismicSds', 'SDS, short period', 'SDS', 'g', 'Seismic', { step: 0.001, help: 'Design spectral acceleration at short periods, from a hazard tool and the site class.' }),
  number('seismicSd1', 'SD1, 1-second period', 'SD1', 'g', 'Seismic', { step: 0.001 }),
  choice('siteClass', 'Site class', 'Site class', 'Seismic', [['A', 'A'], ['B', 'B'], ['BC', 'BC'], ['C', 'C'], ['CD', 'CD'], ['D', 'D'], ['DE', 'DE'], ['E', 'E'], ['F', 'F']], { help: 'For the record. SDS and SD1 must already include it.' }),
  choice('riskCategory', 'Risk category', 'Risk category', 'Seismic', [['I', 'I: low hazard to people'], ['II', 'II: ordinary'], ['III', 'III: substantial hazard'], ['IV', 'IV: essential facility']]),
  choice('seismicIp', 'Component importance factor Ip', 'Ip', 'Seismic', [['1.0', '1.0: standard'], ['1.5', '1.5: life safety, hazardous contents or needed in risk category IV']]),
  number('elevationFt', 'Elevation above sea level', 'Elevation', 'ft', 'Climate', { step: 10 }),
  number('ambientMinC', 'Lowest design ambient', 'Lowest ambient', '°C', 'Climate', { step: 1, help: 'Used where cold is the hard case, such as heat trace. Outdoor air: a battery room has its own temperature on Battery Sizing.' }),
  number('ambientMaxC', 'Highest design ambient', 'Highest ambient', '°C', 'Climate', { step: 1, help: 'Used where heat is the hard case, such as cable ampacity.' }),
  number('soilTempC', 'Soil temperature at burial depth', 'Soil temperature', '°C', 'Soil', { step: 1 }),
  number('soilThermalKmW', 'Soil thermal resistivity', 'Soil thermal resistivity', 'K·m/W', 'Soil', { step: 0.05, help: '1 K·m/W is 100 °C·cm/W.' }),
  number('soilResistivityOhmM', 'Soil electrical resistivity', 'Soil resistivity', 'Ω·m', 'Soil', { step: 1, help: 'From a field test, for ground grids and cathodic protection.' }),
  choice('frequencyHz', 'System frequency', 'Frequency', 'System', [['50', '50 Hz'], ['60', '60 Hz']], { unit: 'Hz' }),
  number('flashDensityPerKm2Yr', 'Ground flash density Ng', 'Flash density', 'flashes/km²/yr', 'Climate', { step: 0.1 }),
]);

const FIELD_BY_KEY = new Map(SITE_FIELDS.map(field => [field.key, field]));
/** @param {string} key */
export const siteField = key => FIELD_BY_KEY.get(key) || null;

/** What is wrong with a typed value, in words, or ''. Blank is fine. @param {string} key @param {unknown} raw */
export function siteValueProblem(key, raw) {
  const field = siteField(key);
  if (!field || raw === null || raw === undefined || `${raw}`.trim() === '' || cleanSiteValue(key, raw) !== null) return '';
  if (field.type === 'choice') return `Choose one of the listed values for ${field.label}.`;
  /** @type {any} */
  const limits = SITE_VALUE_LIMITS[key];
  return `${field.label} must be from ${limits.min} to ${limits.max}${field.unit ? ` ${field.unit}` : ''}.`;
}

/**
 * One site value for a page or a study, in the shape the source tags use.
 * @param {SiteData | null | undefined} record @param {string} key
 * @param {{ fallback?: number | string | null, components?: ReadonlyArray<any> }} [options]
 *   fallback: the page's own starting value, shown as "Default". components: the drawing, for a frequency entered on it.
 * @returns {SiteValue}
 */
export function readSiteValue(record, key, { fallback = null, components = [] } = {}) {
  const field = siteField(key);
  if (!field) throw new Error(`Unknown site value: ${key}`);
  const base = { key, label: field.label, unit: field.unit, href: '' };
  const entry = record?.values?.[key];
  if (entry) return { ...base, value: entry.value, state: 'project', source: SITE_DATA_SOURCE, detail: entry.check || (entry.from === 'Entered' ? '' : `From ${entry.from}.`) };
  const drawn = key === 'frequencyHz' ? drawnFrequencyHz(components) : null;
  if (drawn !== null) return { ...base, value: drawn, state: 'project', source: 'One-Line', detail: 'Entered on the drawing.', href: 'oneline.html' };
  if (fallback !== null && fallback !== '') return { ...base, value: fallback, state: 'default', source: '', detail: 'Not entered in the site data.' };
  return { ...base, value: null, state: 'missing', source: '', detail: 'Not entered in the site data.' };
}

/** @param {any[]} list @param {(item: any) => string} name */
const namesOf = (list, name) => {
  const names = [...new Set(list.map(name).filter(Boolean))];
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ');
};

/**
 * Site values found elsewhere in the project that the site data doesn't hold, for the user to choose from. When the
 * project holds different values for one field, each is listed and none is chosen.
 * @param {SiteData} record
 * @param {{ projectMeta?: any, components?: any[], ductbanks?: any[] }} [project]
 * @returns {SiteSuggestion[]}
 */
export function siteDataSuggestions(record, { projectMeta = null, components = [], ductbanks = [] } = {}) {
  /** @type {SiteSuggestion[]} */
  const found = [];
  /** @param {string} key @param {any[]} items @param {(item: any) => unknown} read @param {(item: any) => string} name @param {(value: number | string) => string} note */
  const collect = (key, items, read, name, note) => {
    if (record.values[key]) return;
    /** @type {Map<number | string, any[]>} */
    const byValue = new Map();
    items.forEach(item => {
      const value = cleanSiteValue(key, read(item));
      if (value !== null) byValue.set(value, [...(byValue.get(value) || []), item]);
    });
    byValue.forEach((list, value) => found.push({ key, label: siteField(key)?.label || key, value, from: namesOf(list, name), note: note(value), action: 'use' }));
  };
  if (!record.editedAt && looksLikeReportDefault(projectMeta)) {
    found.push({ key: 'ambientMinC', label: 'Lowest design ambient', value: REPORT_DEFAULT_C, from: PROJECT_DETAILS, action: 'check',
      note: 'The Report page used to store 40 °C by itself, so it is not used. Enter the lowest ambient of the site.' });
  }
  collect('soilThermalKmW', Array.isArray(ductbanks) ? ductbanks : [],
    bank => { const value = Number(bank?.soilThermalResistivity ?? bank?.soilResistivity); return value > 0 ? (value > 10 ? value / 100 : value) : null; },
    bank => `${bank?.tag || bank?.ductbankTag || bank?.id || 'duct bank'}`, value => `${Math.round(Number(value) * 100)} °C·cm/W on the duct bank.`);
  const drawn = drawnFrequencyHz(components);
  const chosen = record.values.frequencyHz?.value;
  if (chosen && drawn && drawn !== chosen) {
    found.push({ key: 'frequencyHz', label: 'System frequency', value: drawn, from: 'One-Line', action: 'check', note: `The studies use ${chosen} Hz, from the site data.` });
  }
  collect('frequencyHz', (Array.isArray(components) ? components : []).filter(Boolean),
    comp => comp.frequency_hz ?? comp.frequencyHz ?? comp.props?.frequency_hz ?? comp.props?.frequencyHz,
    comp => `${comp.label || comp.tag || comp.ref || comp.id || ''}`, () => 'Entered on the One-Line.');
  return found;
}
