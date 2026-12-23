// @ts-check
/**
 * Site data: the values every page takes from the place the project is built, entered once.
 *
 * One record per project (`settings.siteData`). Every value may be blank, and a blank one stays blank: a page
 * then uses its own starting value and calls it a default. Values are stored in the units of SITE_FIELDS.
 *
 * Older projects hold elevation and ambient temperatures in the project details (`projectMeta`). They are read
 * from there until someone edits the site data. See deriveSiteData.
 */

export const SITE_DATA_VERSION = 1;
export const SITE_DATA_SOURCE = 'site data';

/**
 * @typedef {{ value: any, from: string, at: string, check?: string }} SiteEntry value: a number or a choice
 * @typedef {{ version: number, values: Record<string, SiteEntry>, editedAt?: string }} SiteData
 */

/** Wind speeds read from these maps are allowable stress level and become strength level when multiplied by sqrt(1.6). */
export const OLD_WIND_MAP = 'asce7-05';
/**
 * Speed on the ASCE 7-10 and later maps = speed on the ASCE 7-05 maps x this. Sources: analysis/asceLoadCombinations.mjs.
 */
export const OLD_WIND_MAP_SPEED_FACTOR = Math.sqrt(1.6);
/** Ground snow loads read from these maps are 50-year loads and become strength level when multiplied by 1.6. */
export const OLD_SNOW_MAP = 'asce7-16';
/** The strength factor of the 50-year ground snow loads of ASCE 7-16 and earlier. It is built into the ASCE 7-22 maps. */
export const OLD_SNOW_MAP_FACTOR = 1.6;

/**
 * What each site value may be: a number in a range, or one of the choices. Names, units and help for the user are in
 * siteDataFields.mjs, so that pages which only store a project don't load them.
 * @type {Readonly<Record<string, { min: number, max: number } | { choices: ReadonlyArray<string | number> }>>}
 */
export const SITE_VALUE_LIMITS = Object.freeze({
  windSpeedMph: { min: 0, max: 300 },
  windSpeedBasis: { choices: ['asce7-10', OLD_WIND_MAP] },
  windExposure: { choices: ['B', 'C', 'D'] },
  windKzt: { min: 1, max: 3 },
  groundSnowPsf: { min: 0, max: 800 },
  groundSnowBasis: { choices: ['asce7-22', OLD_SNOW_MAP] },
  iceThicknessIn: { min: 0, max: 6 },
  seismicSds: { min: 0, max: 4 },
  seismicSd1: { min: 0, max: 4 },
  siteClass: { choices: ['A', 'B', 'BC', 'C', 'CD', 'D', 'DE', 'E', 'F'] },
  riskCategory: { choices: ['I', 'II', 'III', 'IV'] },
  seismicIp: { choices: [1, 1.5] },
  elevationFt: { min: -1500, max: 20000 },
  ambientMinC: { min: -70, max: 60 },
  ambientMaxC: { min: -40, max: 80 },
  soilTempC: { min: -20, max: 60 },
  soilThermalKmW: { min: 0.1, max: 10 },
  soilResistivityOhmM: { min: 0.1, max: 1000000 },
  frequencyHz: { choices: [50, 60] },
  flashDensityPerKm2Yr: { min: 0, max: 100 },
});

/** The site values each study's result depends on, so that an edit marks only those studies. */
export const SITE_KEYS_BY_STUDY = /** @type {Readonly<Record<string, ReadonlyArray<string>>>} */ (Object.freeze({
  windLoad: ['windSpeedMph', 'windSpeedBasis', 'windExposure', 'windKzt'],
  seismicBracing: ['seismicSds', 'seismicSd1', 'riskCategory', 'seismicIp'],
  structuralCombinations: ['windSpeedMph', 'windSpeedBasis', 'windExposure', 'windKzt', 'groundSnowPsf', 'groundSnowBasis', 'seismicSds', 'seismicSd1', 'riskCategory', 'seismicIp'],
  supportSpan: [],
  heatTraceSizing: ['ambientMinC'],
  // The battery room has a temperature of its own (Battery Sizing), so no site value.
  batterySizing: [],
  generatorSizing: ['ambientMaxC', 'elevationFt'],
  busDuctSizing: ['ambientMaxC'],
  bessHazard: ['ambientMaxC'],
  insulationCoordination: ['elevationFt'],
  lightningProtection: ['flashDensityPerKm2Yr'],
  iec60287: ['ambientMaxC', 'soilTempC', 'soilThermalKmW', 'frequencyHz'],
  cableThermalEnvironment: ['ambientMaxC', 'soilTempC', 'soilThermalKmW', 'frequencyHz'],
  cathodicProtection: ['soilResistivityOhmM'],
  groundGrid: ['soilResistivityOhmM'],
  shortCircuit: ['frequencyHz'], arcFlash: ['frequencyHz'], iec60909: ['frequencyHz'], frequencyScan: ['frequencyHz'], harmonics: ['frequencyHz'], harmonicNetwork: ['frequencyHz'], derInterconnect: ['frequencyHz'], transientStability: ['frequencyHz'], contingency: ['frequencyHz'],
}));

/**
 * A typed or stored value as it is kept: a number in range, one of the choices, or null for blank or unusable.
 * @param {string} key @param {unknown} raw @returns {any} number, string or null
 */
export function cleanSiteValue(key, raw) {
  /** @type {any} */
  const limits = SITE_VALUE_LIMITS[key];
  if (!limits || raw === null || raw === undefined || `${raw}`.trim() === '') return null;
  if (limits.choices) {
    return limits.choices.find((/** @type {string | number} */ choice) => (typeof choice === 'number' ? Number(raw) === choice : `${raw}`.trim() === choice)) ?? null;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value >= limits.min && value <= limits.max ? value : null;
}

/** @param {unknown} source @returns {SiteData} */
export function normalizeSiteData(source) {
  const input = /** @type {any} */ (source && typeof source === 'object' && !Array.isArray(source) ? source : {});
  /** @type {Record<string, SiteEntry>} */
  const values = {};
  for (const key of Object.keys(SITE_VALUE_LIMITS)) {
    const entry = input.values?.[key];
    const value = cleanSiteValue(key, entry && typeof entry === 'object' ? entry.value : entry);
    if (value === null) continue;
    values[key] = { value, from: `${entry?.from || 'Entered'}`, at: `${entry?.at || ''}`, ...(entry?.check ? { check: `${entry.check}` } : {}) };
  }
  return { version: SITE_DATA_VERSION, values, ...(input.editedAt ? { editedAt: `${input.editedAt}` } : {}) };
}

/** @param {any} meta @param {string} field */
const metaNumber = (meta, field) => {
  const raw = meta?.[field];
  return raw === null || raw === undefined || `${raw}`.trim() === '' || !Number.isFinite(Number(raw)) ? null : Number(raw);
};

export const REPORT_DEFAULT_C = 40;
export const PROJECT_DETAILS = 'Project details';

/** The Report page used to store 40 °C in both ambient fields whenever anything on it was edited. @param {any} meta */
export const looksLikeReportDefault = meta => metaNumber(meta, 'minAmbientTempC') === REPORT_DEFAULT_C && metaNumber(meta, 'maxAmbientTempC') === REPORT_DEFAULT_C;

/**
 * The site data an older project already holds, with where each value comes from. Nothing is guessed:
 * - an elevation of 0 is what the Report page stored for a blank one, and it changes no result, so it is left blank;
 * - 40 °C in both ambient fields may be a value nobody entered. The highest one is kept, because hot is the safe side
 *   there, with a note to check it. The lowest one stays blank, because 40 °C there makes heat trace far too small.
 * @param {any} meta the project details (`projectMeta`)
 * @returns {SiteData}
 */
export function deriveSiteData(meta) {
  /** @type {Record<string, any>} */
  const values = {};
  /** @param {string} key @param {number | null} value @param {string} [check] */
  const add = (key, value, check = '') => { if (value !== null) values[key] = { value, from: PROJECT_DETAILS, at: `${meta?.updatedAt || ''}`, check }; };
  const elevation = metaNumber(meta, 'altitudeFt');
  add('elevationFt', elevation === 0 ? null : elevation);
  const doubtful = looksLikeReportDefault(meta);
  if (!doubtful) add('ambientMinC', metaNumber(meta, 'minAmbientTempC'));
  add('ambientMaxC', metaNumber(meta, 'maxAmbientTempC') ?? metaNumber(meta, 'ambientTempC'),
    doubtful ? 'The Report page used to store 40 °C by itself. Check that it is yours.' : '');
  return normalizeSiteData({ values });
}

/**
 * The project's site data: the stored record once someone has edited it, and until then what the project details hold.
 * @param {unknown} stored @param {any} [meta] @returns {SiteData}
 */
export function resolveSiteData(stored, meta) {
  const record = normalizeSiteData(stored);
  return record.editedAt ? record : deriveSiteData(meta);
}

/** For migrateProject: `settings` with a site record when the project holds site values and has no record. @param {any} settings */
export function withMigratedSiteData(settings) {
  if (!settings || typeof settings !== 'object' || settings.siteData !== undefined) return settings;
  const derived = deriveSiteData(settings.projectMeta);
  return Object.keys(derived.values).length ? { ...settings, siteData: derived } : settings;
}

/**
 * The record after an edit. A null or blank value clears a field.
 * @param {SiteData} record @param {Record<string, unknown>} patch @param {{ from?: string, now?: string }} [options] @returns {SiteData}
 */
export function editSiteData(record, patch, { from = 'Entered', now = new Date().toISOString() } = {}) {
  const values = { ...record.values };
  for (const [key, raw] of Object.entries(patch || {})) {
    if (!SITE_VALUE_LIMITS[key]) continue;
    const value = cleanSiteValue(key, raw);
    const blank = raw === null || raw === undefined || `${raw}`.trim() === '';
    if (value === null && !blank) throw new RangeError(`The value for ${key} is out of range.`);
    if (value === null) delete values[key];
    else if (values[key]?.value !== value || values[key]?.check) values[key] = { value, from, at: now };
  }
  return normalizeSiteData({ values, editedAt: now });
}

/** The plain value, or null when it is blank. @param {SiteData | null | undefined} record @param {string} key @returns {any} */
export const siteValue = (record, key) => record?.values?.[key]?.value ?? null;

/**
 * The wind speed to calculate with, at strength level. A speed from the ASCE 7-05 maps or earlier is multiplied by
 * sqrt(1.6). ASCE 7-22 maps are per risk category, so for categories III and IV the later map is the better source.
 * @param {SiteData | null | undefined} record @returns {{ value: number | null, note: string }}
 */
export function strengthWindSpeed(record) {
  const speed = siteValue(record, 'windSpeedMph');
  if (speed === null || siteValue(record, 'windSpeedBasis') !== OLD_WIND_MAP) return { value: speed, note: '' };
  const value = Math.round(speed * OLD_WIND_MAP_SPEED_FACTOR * 10) / 10;
  return { value, note: `${speed} mph on the older map x 1.26 = ${value} mph at strength level.` };
}

/** The ground snow load to calculate with, at strength level. @param {SiteData | null | undefined} record @returns {{ value: number | null, note: string }} */
export function strengthGroundSnow(record) {
  const load = siteValue(record, 'groundSnowPsf');
  if (load === null || siteValue(record, 'groundSnowBasis') !== OLD_SNOW_MAP) return { value: load, note: '' };
  const value = Math.round(load * OLD_SNOW_MAP_FACTOR * 10) / 10;
  return { value, note: `${load} psf on the older map x 1.6 = ${value} psf at strength level.` };
}

/** The site values one study depends on, blank ones as null. @param {string} studyKey @param {SiteData | null | undefined} record */
export function pickStudySiteValues(studyKey, record) {
  return Object.fromEntries((SITE_KEYS_BY_STUDY[studyKey] || []).map(key => [key, siteValue(record, key)]));
}

/**
 * Project details with the site values the older adapters read from them (`altitudeFt`, `minAmbientTempC`,
 * `maxAmbientTempC`). A blank value is left out, never filled in.
 * @param {any} meta @param {SiteData} record
 */
export function projectMetaWithSite(meta, record) {
  const { altitudeFt: _a, ambientTempC: _b, minAmbientTempC: _c, maxAmbientTempC: _d, ...rest } = meta && typeof meta === 'object' ? meta : {};
  const values = { altitudeFt: siteValue(record, 'elevationFt'), minAmbientTempC: siteValue(record, 'ambientMinC'), maxAmbientTempC: siteValue(record, 'ambientMaxC') };
  return { ...rest, ...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)) };
}

/** Whether the record says anything the project details don't, so that a study's fingerprint must hold it. @param {unknown} stored */
export const siteDataForFingerprint = stored => {
  const record = normalizeSiteData(stored);
  return record.editedAt ? Object.fromEntries(Object.entries(record.values).map(([key, entry]) => [key, entry.value])) : undefined;
};
