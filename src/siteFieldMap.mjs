// @ts-check
/**
 * Which field of which page shows a site value (analysis/siteData.mjs). The shared page header fills these fields from
 * the project's site data. A page that shows the site data strip (src/components/siteDataStrip.js) takes its part of
 * this map with siteFieldsFor(page) and is listed in STRIP_PAGES, so that only the strip fills it.
 */
import { siteValue, strengthWindSpeed } from '../analysis/siteData.mjs';

/**
 * `fieldUnit` is the unit of a field that is not in the unit of the site data, so that the strip can say both.
 * @typedef {{ id: string, fieldUnit?: string, read?: (record: any) => { value: any, note: string }, save?: (value: string) => Record<string, any> }} SiteFieldSpec
 * @typedef {Record<string, string | string[] | SiteFieldSpec>} SitePageFields
 */

/** @type {SiteFieldSpec} */
const altitudeInMetres = {
  id: 'altitude-m', fieldUnit: 'm',
  read: record => { const feet = siteValue(record, 'elevationFt'); return { value: feet === null ? null : Number((feet * 0.3048).toFixed(1)), note: '' }; },
  save: value => ({ elevationFt: Number((Number(value) / 0.3048).toFixed(0)) }),
};

/** A temperature field in °F for a site value in °C. @param {string} id @param {string} key @returns {SiteFieldSpec} */
const inFahrenheit = (id, key) => ({
  id, fieldUnit: '°F',
  read: record => { const value = siteValue(record, key); return { value: value === null ? null : Math.round((value * 1.8 + 32) * 10) / 10, note: '' }; },
  save: value => ({ [key]: Math.round(((Number(value) - 32) / 1.8) * 10) / 10 }),
});

/** A field that takes the wind speed at strength level, whichever map the project's speed is from. @type {SiteFieldSpec} */
const strengthWind = { id: 'wind-speed', read: strengthWindSpeed, save: value => ({ windSpeedMph: value, windSpeedBasis: 'asce7-10' }) };

/** @type {Readonly<Record<string, SitePageFields>>} */
export const PAGE_SITE_FIELDS = Object.freeze({
  'windload.html': { windSpeedMph: strengthWind, windExposure: 'exposure', windKzt: 'k-zt' },
  'seismicbracing.html': { seismicSds: 'sds', seismicSd1: 'sd1', riskCategory: 'riskCategory', seismicIp: 'ip' },
  'structuralcombinations.html': {
    windSpeedMph: strengthWind, windExposure: 'wind-exposure', windKzt: 'wind-kzt',
    seismicSds: 'sds', seismicSd1: 'sd1', riskCategory: 'risk-category', seismicIp: 'ip', groundSnowPsf: '',
  },
  'supportspan.html': { groundSnowPsf: '', iceThicknessIn: '' },
  'autosize.html': { ambientMaxC: ['feeder-ambient', 'motor-ambient'] },
  'intlcablesize.html': { ambientMaxC: 'ambientTemp' },
  'heattracesizing.html': { ambientMinC: 'ambient-temp-c' },
  'cablethermalenv.html': { ambientMaxC: 'ct-ambient-air', soilTempC: 'ct-ambient-soil', soilThermalKmW: 'ct-soil-rho', frequencyHz: 'ct-frequency' },
  'directburial.html': { soilTempC: 'db-soil-temp', soilThermalKmW: 'db-rho', frequencyHz: 'db-frequency' },
  'busdust.html': { ambientMaxC: 'ambient-c' },
  'besshazard.html': { ambientMaxC: 'ambient-c' },
  'insulationcoordination.html': { elevationFt: altitudeInMetres },
  'groundgrid.html': { soilResistivityOhmM: 'soil-rho' },
  'cathodicprotection.html': { soilResistivityOhmM: 'soil-resistivity' },
  'transientstability.html': { frequencyHz: 'frequency' },
  'frequencyscan.html': { frequencyHz: 'base-freq' },
  'derinterconnect.html': { frequencyHz: 'system-freq' },
  'emf.html': { frequencyHz: 'frequency' },
  // Filled by the page itself, from analysis/projectIntegration.mjs or its own saved options.
  'generatorsizing.html': { ambientMaxC: 'ambient-c', elevationFt: 'altitude-ft' },
  'iec60287.html': { soilThermalKmW: 'soil-resistivity', frequencyHz: 'frequency-hz' },
  'iec60909.html': { frequencyHz: 'freq-hz' },
  'lightningprotection.html': { flashDensityPerKm2Yr: 'ng' },
  'ductbankroute.html': {
    soilTempC: inFahrenheit('earthTemp', 'soilTempC'), ambientMaxC: inFahrenheit('airTemp', 'ambientMaxC'),
    soilThermalKmW: {
      id: 'soilResistivity', fieldUnit: '°C·cm/W',
      read: record => { const value = siteValue(record, 'soilThermalKmW'); return { value: value === null ? null : Math.round(value * 100), note: '' }; },
      save: value => ({ soilThermalKmW: Number(value) / 100 }),
    },
  },
});

/** Pages whose own strip fills their fields. */
export const STRIP_PAGES = new Set([
  'windload.html', 'seismicbracing.html', 'structuralcombinations.html', 'supportspan.html',
  'generatorsizing.html', 'busdust.html', 'autosize.html', 'cablethermalenv.html', 'directburial.html', 'intlcablesize.html', 'ductbankroute.html', 'heattracesizing.html',
  'besshazard.html', 'groundgrid.html', 'cathodicprotection.html', 'lightningprotection.html',
  'emf.html', 'frequencyscan.html', 'insulationcoordination.html', 'derinterconnect.html',
]);
/** Pages that fill these fields themselves, or where the value needs a choice on the page first. */
const SELF_FILLED = new Set(['iec60287.html', 'iec60909.html', 'projectreport.html']);

const LABELS = /** @type {Record<string, string>} */ ({
  ambientMinC: 'Minimum ambient', ambientMaxC: 'Maximum ambient', elevationFt: 'Site altitude', soilTempC: 'Site soil temperature',
  soilThermalKmW: 'Site soil thermal resistivity', soilResistivityOhmM: 'Site soil resistivity', frequencyHz: 'System frequency',
});

/** @param {string} page file name, any case @returns {SitePageFields} */
export const siteFieldsFor = page => PAGE_SITE_FIELDS[`${page || ''}`.toLowerCase()] || {};

/**
 * What the shared header puts in the fields of a page: only values someone entered.
 * @param {string} page @param {any} record
 * @returns {Array<{ ids: string[], value: any, sourcePath: string, label: string }>}
 */
export function pageSiteBindings(page, record) {
  const name = `${page || ''}`.toLowerCase();
  if (STRIP_PAGES.has(name) || SELF_FILLED.has(name)) return [];
  return Object.entries(siteFieldsFor(name)).map(([key, spec]) => {
    const own = typeof spec === 'object' && !Array.isArray(spec) ? spec : null;
    return {
      ids: own ? [own.id] : [spec].flat().map(String),
      value: own?.read ? own.read(record).value : siteValue(record, key),
      sourcePath: `siteData.${key}`,
      label: LABELS[key] || 'Site data',
    };
  }).filter(binding => binding.value !== null);
}
