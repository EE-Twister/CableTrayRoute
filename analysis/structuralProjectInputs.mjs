// @ts-check
/**
 * What Load Combinations takes from the project besides its site data: the weight, width and side height of a tray, and the
 * height, roof, span and tray choices already entered on Wind Load, Seismic Bracing and Support Span.
 */
import { projectTrayLoads, sideDetail, traySideForWind } from './projectTrayLoads.mjs';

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
  found.seismicEdition = from([['seismicBracing', 'edition']]);
  found.spanLength_ft = from([['windLoad', 'spanLength_ft'], ['supportSpan', 'plannedSpan_ft']], 'ft');
  found.fillLevel = from([['windLoad', 'fillLevel']]);
  found.trayConstruction = from([['windLoad', 'trayConstruction']]);
  found.coverCondition = from([['windLoad', 'coverCondition']]);
  found.forceCoefficientOverride = from([['windLoad', 'forceCoefficientOverride']]);
  found.projectedAreaFactor = from([['windLoad', 'projectedAreaFactor']]);
  found.trayWidth_in = from([['windLoad', 'trayWidth_in']], 'in');
  found.sideHeight_in = from([['windLoad', 'sideHeight_in']], 'in');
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
    const side = traySideForWind(row);
    if (side.height) found.sideHeight_in = { ...raceway, unit: 'in', value: side.height, source: 'Raceway Schedule', detail: sideDetail(side.from, row.tray_id) };
  }
  return /** @type {Record<string, SourcedValue>} */ (Object.fromEntries(Object.entries(found).filter(([, value]) => value)));
}
