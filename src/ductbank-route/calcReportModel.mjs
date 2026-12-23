// @ts-check
// What the ductbank calculation report and the analysis export say: input parameters with their units, one
// result row per cable, and the notes and legend. calcReportView.mjs turns it into a Word file.
import { fahrenheitToCelsius } from './thermalPrimitives.js';

/**
 * @typedef {Record<string, any>} ReportRecord
 * @typedef {object} CalcReportInput
 * @property {string} version
 * @property {string} timestamp ISO time
 * @property {ReportRecord} params the page's inputs; temperatures in Fahrenheit
 * @property {ReportRecord[]} conduits
 * @property {ReportRecord[]} cables
 * @property {(cable: ReportRecord, params: ReportRecord, count: number, total: number) => ReportRecord} ampacityDetails
 *   screening ampacity and its terms; takes temperatures in Celsius
 */

/** @type {Record<string, string>} */
const PARAMETER_UNITS = {
  ductbankDepth: 'in',
  earthTemp: '°F',
  airTemp: '°F',
  soilResistivity: '°C·cm/W',
  moistureContent: '%',
  hSpacing: 'in',
  vSpacing: 'in',
  topPad: 'in',
  bottomPad: 'in',
  leftPad: 'in',
  rightPad: 'in',
  conductorRating: '°C'
};

const ANALYSIS_CSV_HEADERS = ['tag', 'Rdc', 'Yc', 'Rcond', 'Rins', 'Rduct', 'Rsoil', 'Rca', 'deltaTd', 'rating', 'conductorFactor', 'ampacity'];

const RESULT_HEADERS = ['Cable', 'Load', 'Tc', 'Cond.', 'Rdc', 'Yc', 'ΔTd', 'Rcond', 'Rins', 'Rduct', 'Rsoil', 'Rca', 'Screening', 'Finite', 'Overload'];

const METHOD_NOTE = 'The page-level ampacity value uses a simplified Neher-McGrath-style steady-state screening relation with cable-specific temperature ratings and current-carrying conductor count. It is not a standards-compliance result:';

const VARIABLE_LEGEND = [
  'load - estimated cable load (A)',
  'Screening - simplified steady-state screening ampacity with the heat of the other cables, all loads changed together (A)',
  'Finite - ampacity from the finite-difference solver, all loads changed together (A)',
  'Rdc - dc conductor resistance at T_c (Ω/m)',
  'Yc - ac resistance factor (dimensionless)',
  'ΔTd - dielectric-loss temperature rise (°C)',
  'Rcond - conductor thermal resistance (°C·m/W)',
  'Rins - insulation thermal resistance (°C·m/W)',
  'Rduct - raceway thermal resistance (°C·m/W)',
  'Rsoil - soil thermal resistance (°C·m/W)',
  'Rca - total external thermal resistance (°C·m/W)'
];

/**
 * A number for a report cell, or N/A when it could not be worked out.
 * @param {any} value
 * @param {number} digits
 */
export function reportNumber(value, digits) {
  return Number.isFinite(value) ? value.toFixed(digits) : 'N/A';
}

/**
 * The screening result of every cable, in the order of `cables`.
 * @param {CalcReportInput} input
 */
function screeningDetails({ params, conduits, cables, ampacityDetails }) {
  const celsius = {
    ...params,
    earthTemp: fahrenheitToCelsius(params.earthTemp),
    airTemp: fahrenheitToCelsius(params.airTemp), bank: { conduits, cables }
  };
  /** @type {Record<string, number>} */
  const countByConduit = {};
  cables.forEach(cable => {
    countByConduit[cable.conduit_id] = (countByConduit[cable.conduit_id] || 0) + 1;
  });
  return cables.map(cable => ampacityDetails(cable, celsius, countByConduit[cable.conduit_id], cables.length));
}

/**
 * The analysis download: a JSON record of inputs and results, and the results as CSV rows.
 * @param {CalcReportInput} input
 */
export function buildCalcExport(input) {
  const { version, timestamp, params, conduits, cables } = input;
  const details = screeningDetails(input);
  const results = cables.map((cable, index) => ({ tag: cable.tag, ...details[index] }));
  return {
    analysis: { version, timestamp, inputs: { params, conduits, cables }, results },
    csv: {
      headers: ANALYSIS_CSV_HEADERS,
      rows: results,
      meta: { version, timestamp, inputs: JSON.stringify(params) }
    }
  };
}

/**
 * The content of the calculation report.
 * @param {CalcReportInput & { finiteAmpacity?: Record<string, any>, unratedMessage?: string }} input
 *   `finiteAmpacity` is the solver's ampacity by cable tag, where it has run
 */
export function buildCalcReport(input) {
  const { version, timestamp, params, conduits, cables, finiteAmpacity, unratedMessage = '' } = input;
  const details = screeningDetails(input);
  return {
    version,
    timestamp,
    parameters: Object.keys(params).map(key => {
      const unit = PARAMETER_UNITS[key];
      return `${key}: ${params[key]}${unit ? ` ${unit}` : ''}`;
    }),
    conduitCount: conduits.length,
    cableCount: cables.length,
    resultHeaders: RESULT_HEADERS,
    resultRows: cables.map((cable, index) => {
      const d = details[index];
      const finite = Number.parseFloat(finiteAmpacity?.[cable.tag]);
      const load = Number.parseFloat(cable.est_load);
      // A limit that isn't known (NaN) can't be exceeded.
      const overloaded = load > d.ampacity || load > finite;
      return [
        cable.tag || '',
        reportNumber(load, 1),
        reportNumber(d.rating, 0),
        reportNumber(d.conductorFactor, 0),
        reportNumber(d.Rdc, 6),
        reportNumber(d.Yc, 3),
        reportNumber(d.deltaTd, 2),
        reportNumber(d.Rcond, 3),
        reportNumber(d.Rins, 3),
        reportNumber(d.Rduct, 3),
        reportNumber(d.Rsoil, 3),
        reportNumber(d.Rca, 3),
        reportNumber(d.ampacity, 1),
        reportNumber(finite, 1),
        d.problem || !Number.isFinite(load) ? 'Not checked' : (overloaded ? 'Yes' : 'No')
      ];
    }),
    unratedMessage,
    methodNote: METHOD_NOTE,
    legend: VARIABLE_LEGEND
  };
}
