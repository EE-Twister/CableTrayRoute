// @ts-check
/**
 * What the structural pages take from the project besides its site data: the weight and width of a tray, and the
 * height, roof, span and tray choices already entered on Wind Load, Seismic Bracing and Support Span.
 */
import { estimateTraySelfWeight, trayCableLoad } from './supportSpan.mjs';
import { cablesAssignedToTray, trayInsideWidthIn } from './trayFill.mjs';

/**
 * @typedef {{ value: any, unit: string, state: 'project' | 'study', source: string, detail: string, href: string, studyKey?: string }} SourcedValue
 */

const PAGES = /** @type {Record<string, { name: string, href: string }>} */ ({
  windLoad: { name: 'Wind Load', href: 'windload.html' },
  seismicBracing: { name: 'Seismic Bracing', href: 'seismicBracing.html' },
  supportSpan: { name: 'Support Span', href: 'supportspan.html' },
});

const round = (/** @type {number} */ value, digits = 2) => Number(value.toFixed(digits));

/**
 * Weight and width of each tray, from the Raceway Schedule and the cables assigned to it.
 * @param {any[]} trays @param {any[]} cables
 */
export function projectTrayLoads(trays = [], cables = []) {
  return (Array.isArray(trays) ? trays : []).map(tray => {
    const load = trayCableLoad(cablesAssignedToTray(tray, cables));
    const width = Number(trayInsideWidthIn(tray));
    return {
      tray,
      tray_id: `${tray.tray_id ?? tray.id ?? '?'}`,
      trayWeight_lbs_ft: estimateTraySelfWeight(tray),
      cableWeight_lbs_ft: load.loadPerFt,
      trayWidth_in: Number.isFinite(width) && width > 0 ? width : null,
      load,
    };
  });
}

/** How many trays have cables, in words: a tray without any may only be missing its Raceway(s) entry. @param {ReturnType<typeof projectTrayLoads>} rows */
export function trayCountSentence(rows) {
  const empty = rows.filter(row => !row.load.cableCount && !row.load.missing.length);
  if (!empty.length) return '';
  const names = empty.slice(0, 5).map(row => row.tray_id).join(', ');
  return `${empty.length} of ${rows.length} trays ${empty.length === 1 ? 'has' : 'have'} no cables in the Cable Schedule: ${names}${empty.length > 5 ? ` and ${empty.length - 5} more` : ''}. `
    + 'Only the tray\'s own weight is counted there.';
}

/**
 * The first saved study of the list that holds a value for a field.
 * @param {any} studies @param {any} assessments @param {Array<[string, string, string?]>} places [study key, field of its inputs, note]
 * @param {string} unit @returns {SourcedValue | null}
 */
function fromStudies(studies, assessments, places, unit) {
  for (const [studyKey, field, note = ''] of places) {
    const value = studies?.[studyKey]?.inputs?.[field];
    if (value === undefined || value === null || value === '') continue;
    const stale = assessments?.[studyKey]?.freshness === 'stale';
    return {
      value, unit, state: 'study', source: PAGES[studyKey].name, href: PAGES[studyKey].href, studyKey,
      detail: [note, stale ? `The saved ${PAGES[studyKey].name} result is out of date.` : ''].filter(Boolean).join(' '),
    };
  }
  return null;
}

/**
 * The inputs of the Load Combinations page that the project already holds, by the name of the engine's parameter.
 * A value nobody entered is absent.
 * @param {{ studies?: any, assessments?: any, trays?: any[], cables?: any[], trayId?: string }} project
 * @returns {Record<string, SourcedValue>}
 */
export function structuralInputsFromProject({ studies = {}, assessments = {}, trays = [], cables = [], trayId = '' } = {}) {
  /** @type {Record<string, SourcedValue | null>} */
  const found = {};
  const from = (/** @type {Array<[string, string, string?]>} */ places, unit = '') => fromStudies(studies, assessments, places, unit);
  found.height_ft = from([['seismicBracing', 'z'], ['windLoad', 'z_ft']], 'ft');
  const windHeight = from([['windLoad', 'z_ft']], 'ft');
  if (windHeight && found.height_ft && windHeight.value !== found.height_ft.value) found.windHeight_ft = windHeight;
  found.buildingHeight_ft = from([['seismicBracing', 'h']], 'ft');
  found.spanLength_ft = from([['windLoad', 'spanLength_ft'], ['supportSpan', 'plannedSpan_ft']], 'ft');
  found.fillLevel = from([['windLoad', 'fillLevel']]);
  found.trayConstruction = from([['windLoad', 'trayConstruction']]);
  found.coverCondition = from([['windLoad', 'coverCondition']]);
  found.forceCoefficientOverride = from([['windLoad', 'forceCoefficientOverride']]);
  found.projectedAreaFactor = from([['windLoad', 'projectedAreaFactor']]);
  found.trayWidth_in = from([['windLoad', 'trayWidth_in']], 'in');
  found.cableWeight_lbs_ft = from([['supportSpan', 'cableWeight_lbs_ft']], 'lb/ft');
  const maxSpan = studies?.supportSpan?.maxSpan;
  if (!found.spanLength_ft && Number.isFinite(maxSpan) && assessments?.supportSpan?.eligible) {
    found.spanLength_ft = { value: maxSpan, unit: 'ft', state: 'study', source: PAGES.supportSpan.name, href: PAGES.supportSpan.href, studyKey: 'supportSpan', detail: 'The longest span it allows.' };
  }
  const together = from([['seismicBracing', 'wp', 'Tray and cables together.']], 'lb/ft');
  if (!found.cableWeight_lbs_ft && together) {
    found.cableWeight_lbs_ft = together;
    found.trayWeight_lbs_ft = { ...together, value: 0, detail: 'Counted in the cable load, because Seismic Bracing has one weight for both.' };
  }
  const row = trayId ? projectTrayLoads(trays, cables).find(item => item.tray_id === trayId) : null;
  if (row) {
    const raceway = { unit: 'lb/ft', state: /** @type {'project'} */ ('project'), href: 'racewayschedule.html' };
    found.trayWeight_lbs_ft = { ...raceway, value: round(row.trayWeight_lbs_ft), source: 'Raceway Schedule', detail: `Estimated from the width and material of ${row.tray_id}. Solid bottoms and covers are not included.` };
    found.cableWeight_lbs_ft = {
      ...raceway, value: round(row.cableWeight_lbs_ft), source: 'Cable Schedule', href: 'cableschedule.html',
      detail: row.load.missing.length ? 'Too low: a cable weight is missing.' : `${row.load.cableCount} cable${row.load.cableCount === 1 ? '' : 's'} in ${row.tray_id}.`,
    };
    if (row.trayWidth_in) found.trayWidth_in = { ...raceway, unit: 'in', value: row.trayWidth_in, source: 'Raceway Schedule', detail: `Inside width of ${row.tray_id}.` };
  }
  return /** @type {Record<string, SourcedValue>} */ (Object.fromEntries(Object.entries(found).filter(([, value]) => value)));
}

/**
 * Snow on the tray from the ground snow load, as a starting value: the flat roof snow of ASCE 7-22 Eq. 7.3-1,
 * pf = 0.7 Ce Ct pg, with Ce and Ct 1.0, over the width of the tray. The sheltering of other trays, drift and the
 * minimum load of low roofs are not in it.
 *   https://www.structuremag.org/article/asce-7-22-flat-roof-snow-load-versus-minimum-snow-load/
 * @param {number | null} groundSnowPsf strength level @param {number} trayWidth_in @returns {number | null} lb/ft
 */
export function snowOnTray(groundSnowPsf, trayWidth_in) {
  if (!Number.isFinite(groundSnowPsf) || !Number.isFinite(trayWidth_in) || trayWidth_in <= 0) return null;
  return round(0.7 * Number(groundSnowPsf) * trayWidth_in / 12, 1);
}
