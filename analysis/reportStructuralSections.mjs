// @ts-check
/**
 * Report sections for the site data and the saved results of Wind Load, Seismic Bracing, Support Span and Load
 * Combinations. Same section shape as analysis/reportSupplementalSections.mjs. A result that is out of date is
 * withheld there, as for every other study. Pure computation: no DOM and no dataStore import.
 */
import { studySection } from './reportSupplementalSections.mjs';
import { ASCE_7_22, BRACED_CAR, BRACED_RPO, editionOf, sdcName } from './seismicBracing.mjs';
import { SITE_FIELDS } from './siteDataFields.mjs';
import { OLD_WIND_NOTE, SCHEDULE_SIDE_NOTE, SIDE_HEIGHT_NOTE, windOnWidth } from './windLoad.mjs';
import {
  anchorsNotChecked, describeSeismicBracing, describeStructuralCombinations, describeSupportSpan, describeWindLoad,
} from './structuralAnswers.mjs';

/** Report section key -> study key, title and what puts the answer into words. */
export const STRUCTURAL_SECTIONS = Object.freeze([
  { key: 'windLoad', title: 'Wind Load', describe: describeWindLoad },
  { key: 'seismicBracing', title: 'Seismic Bracing', describe: describeSeismicBracing },
  { key: 'supportSpan', title: 'Support Span', describe: describeSupportSpan },
  { key: 'structuralCombinations', title: 'Load Combinations', describe: describeStructuralCombinations },
]);

const ONE_TRAY = 'Tray entered on the page';
const number = (/** @type {any} */ value, digits = 2) => (Number.isFinite(value) ? Number(Number(value).toFixed(digits)) : null);
const percent = (/** @type {any} */ ratio) => (Number.isFinite(ratio) ? `${(ratio * 100).toFixed(1)}%` : null);
const passFail = (/** @type {any} */ row) => (row.status === 'pass' ? 'PASS' : row.status === 'fail' ? 'FAIL' : row.status === 'warn' ? 'Ask the maker' : 'Not checked');
const head = (/** @type {Record<string, string>} */ labels) => Object.entries(labels).map(([key, label]) => ({ key, label }));

/** @type {Record<string, (data: any) => { headers: Array<{ key: string, label: string }>, rows: any[], inputs: Record<string, any> }>} */
const TABLES = {
  windLoad(data) {
    const { inputs } = data;
    const rows = data.mode === 'schedule' ? data.trays || [] : [{ ...data, tray_id: ONE_TRAY, trayWidth_in: inputs.trayWidth_in, sideHeight_in: inputs.sideHeight_in }];
    return {
      headers: head({ id: 'Tray', width: 'Width (in)', side: 'Side height (in)', pressure: 'Wind pressure (psf)', perFoot: 'Sideways load (lb/ft)', perSpan: 'On each span (lb)' }),
      rows: rows.map((/** @type {any} */ row) => ({ id: row.tray_id, width: row.trayWidth_in, side: number(row.sideHeight_in), pressure: number(row.q_z_psf), perFoot: number(row.windForce_per_ft), perSpan: number(row.windForce_lbs, 0) })),
      inputs: { 'Wind speed (mph)': inputs.V, Exposure: inputs.exposure, 'Topographic factor Kzt': inputs.K_zt, 'Tray height (ft)': inputs.z_ft, 'Span (ft)': inputs.spanLength_ft,
        'Side height counts': windOnWidth(data) ? OLD_WIND_NOTE : data.mode === 'schedule' ? SCHEDULE_SIDE_NOTE : SIDE_HEIGHT_NOTE },
    };
  },
  seismicBracing(data) {
    const { inputs } = data;
    const rows = data.mode === 'schedule' ? data.trays || [] : [{ ...data, tray_id: ONE_TRAY, weight_lbs_ft: inputs.wp }];
    return {
      headers: head({ id: 'Tray', weight: 'Weight (lb/ft)', lateral: 'Sideways (lb/ft)', longitudinal: 'Lengthwise (lb/ft)', anchor: 'Anchor in concrete or masonry (lb/ft)', vertical: 'Vertical ± (lb/ft)', note: 'Note' }),
      rows: rows.map((/** @type {any} */ row) => ({
        id: row.tray_id, weight: number(row.weight_lbs_ft), lateral: number(row.lateralForce), longitudinal: number(row.longitudinalForce), anchor: Number.isFinite(row.anchorForce) ? number(row.anchorForce) : 'Not in this result', vertical: number(row.verticalForce),
        note: row.weightMissing ? 'Too low: a cable weight is missing.' : '',
      })),
      inputs: {
        'Edition of the force': editionOf(data), 'Seismic Design Category': data.sdc && sdcName(data.sdc), Bracing: data.bracingRequired ? 'Required' : 'Not required',
        'Most between lateral braces (ft)': data.bracingRequired ? data.maxLateralSpacing : null, 'Most between longitudinal braces (ft)': data.bracingRequired ? data.maxLongSpacing : null,
        'SDS (g)': inputs.sds, 'SD1 (g)': inputs.sd1, 'Risk category': inputs.riskCategory, Ip: inputs.ip, 'Tray height z (ft)': inputs.z, 'Roof height h (ft)': inputs.h,
      },
    };
  },
  supportSpan(data) {
    const { inputs } = data;
    const rows = data.mode === 'schedule' ? data.trays || [] : [{ ...data, tray_id: ONE_TRAY }];
    return {
      headers: head({ id: 'Tray', load: 'Load (lb/ft)', longest: 'Longest span (ft)', used: 'Load against the rating', status: 'Result', note: 'Note' }),
      rows: rows.map((/** @type {any} */ row) => ({ id: row.tray_id, load: number(row.load_lbs_ft), longest: number(row.maxSpan), used: percent(row.utilizationRatio), status: passFail(row), note: row.reason || '' })),
      inputs: { 'NEMA load class': inputs.loadClass, 'Planned span (ft)': inputs.plannedSpan_ft, 'Snow, ice and other load (lb/ft)': inputs.otherLoad_lbs_ft || null },
    };
  },
  structuralCombinations(data) {
    const { inputs } = data;
    const oldWind = windOnWidth(data);
    const edition = inputs.sds > 0 ? editionOf({ edition: inputs.seismicEdition }) : null;
    const shared = {
      Method: data.designMethod === 'ASD' ? 'Allowable stress design (ASD)' : 'Strength design (LRFD)', 'Span (ft)': inputs.spanLength_ft,
      'Capacity down (lb/ft)': inputs.verticalCapacity_lbs_ft, 'Capacity sideways (lb/ft)': inputs.lateralCapacity_lbs_ft,
      'Wind speed (mph)': inputs.windSpeed_mph, 'Side height for the wind (in)': windOnWidth(data) ? 'None, the wind was taken on the width' : data.mode === 'schedule' ? 'Depth of each tray' : inputs.sideHeight_in, 'SDS (g)': inputs.sds, 'Edition of the earthquake force': edition,
      CAR: edition === ASCE_7_22 ? inputs.car ?? BRACED_CAR : null, Rpo: edition === ASCE_7_22 ? inputs.rpo ?? BRACED_RPO : null, 'Snow on the tray (lb/ft)': inputs.snow_lbs_ft || null,
    };
    if (data.mode === 'schedule') {
      return {
        headers: head({ id: 'Tray', weight: 'Weight (lb/ft)', down: 'Down (lb/ft)', downIn: 'Governed by', side: 'Sideways (lb/ft)', sideIn: 'Governed by', anchor: 'Sideways, anchor in concrete or masonry (lb/ft)', used: 'Capacity used', status: 'Result' }),
        rows: (data.trays || []).map((/** @type {any} */ row) => ({
          id: row.tray_id, weight: number(row.weight_lbs_ft), down: number(row.vertical_lbs_ft), downIn: row.governingVertical, side: number(row.lateral_lbs_ft), sideIn: row.governingLateral, anchor: Number.isFinite(row.anchor_lbs_ft) ? number(row.anchor_lbs_ft) : 'Not in this result',
          used: percent(row.utilization), status: row.weightMissing || ((oldWind || anchorsNotChecked(data, row)) && row.status === 'pass') ? 'Not checked' : row.anchorAdequate === false && !(row.utilization > 1) ? 'Check the anchors' : passFail(row),
        })),
        inputs: shared,
      };
    }
    return {
      headers: head({ id: 'Combination', formula: 'Formula', down: 'Down (lb/ft)', side: 'Sideways (lb/ft)', governs: 'Governs' }),
      rows: (data.loadCombinations || []).filter((/** @type {any} */ row) => row.applicable).map((/** @type {any} */ row) => ({
        id: row.id, formula: row.formula, down: number(row.verticalDemand_lbs_ft), side: number(row.lateralDemand_lbs_ft),
        governs: [row.id === data.governingVertical?.id && 'Down', row.id === data.governingLateral?.id && data.governingLateral.demand_lbs_ft > 0 && 'Sideways'].filter(Boolean).join(', '),
      })),
      inputs: { 'Sideways on an anchor in concrete or masonry (lb/ft)': data.governingAnchor ? `${number(data.governingAnchor.demand_lbs_ft)}, in ${data.governingAnchor.id}` : null, 'Tray weight (lb/ft)': inputs.trayWeight_lbs_ft, 'Cable load (lb/ft)': inputs.cableWeight_lbs_ft, ...shared },
    };
  },
};

const VERDICT = /** @type {Record<string, string>} */ ({ pass: 'PASS', fail: 'FAIL', warn: 'Partly checked', info: 'No limit to check', na: 'Not checked' });

/** The site data as a table, or an empty section. @param {any} siteData */
export function buildSiteDataSection(siteData) {
  const rows = SITE_FIELDS.filter(field => siteData?.values?.[field.key]).map(field => {
    const entry = siteData.values[field.key];
    const option = field.options?.find((/** @type {any} */ item) => `${item.value}` === `${entry.value}`);
    return { label: field.label, value: option ? option.label : entry.value, unit: option ? '' : field.unit || '', source: [entry.from, entry.check].filter(Boolean).join('. ') };
  });
  return {
    key: 'siteData', title: 'Site Data', rows,
    headers: head({ label: 'Value', value: 'Entered', unit: 'Unit', source: 'Where it comes from' }),
    summary: { 'Values not entered': SITE_FIELDS.length - rows.length },
  };
}

/**
 * @param {any} studies @param {any} approvals @param {any} options lifecycle options, plus siteData
 * @returns {Record<string, any>} sections by key
 */
export function buildStructuralSections(studies = {}, approvals = {}, options = {}) {
  const sections = STRUCTURAL_SECTIONS.map(({ key, title, describe }) => {
    const data = studies?.[key];
    if (!data?.inputs) return [key, { key, title, empty: true }];
    const table = TABLES[key](data);
    const answer = describe(data);
    return [key, studySection({
      key, title, studyKey: key, data, approvals, options, headers: table.headers, rows: table.rows, identityKeys: ['formula'],
      summary: { Result: answer?.headline, Check: answer?.status === 'warn' && answer.label ? answer.label : VERDICT[answer?.status || 'na'], ...table.inputs },
      warnings: [
        ...(['windLoad', 'structuralCombinations'].includes(key) && windOnWidth(data) ? [OLD_WIND_NOTE] : []),
        ...(answer?.coverage?.missed || []).map(item => `${item.label}: ${item.reason}`),
      ],
    })];
  });
  return { siteData: buildSiteDataSection(options?.siteData), ...Object.fromEntries(sections) };
}
