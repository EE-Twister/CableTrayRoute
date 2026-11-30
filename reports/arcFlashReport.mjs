// @ts-check
import { downloadCSV, downloadPDF } from './reporting.mjs';
import { generateArcFlashLabel } from './labels.mjs';
import { isArcFlashLabelEligible } from '../studies/arcFlashReadiness.mjs';
import { assessArcFlashResultPlausibility } from '../analysis/arcFlashResultUnits.mjs';
import { studyExportMetadata } from '../analysis/studyExportMetadata.mjs';

export { isArcFlashLabelEligible as isArcFlashLabelReady } from '../studies/arcFlashReadiness.mjs';

const LABEL_SHEET_STYLE = `
  body { margin: 0; padding: 16px; font-family: Helvetica, Arial, sans-serif; background: #f5f5f5; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .meta { font-size: 13px; color: #555; margin: 0 0 12px; }
  .no-print { display: inline-block; margin-bottom: 16px; padding: 8px 20px; font-size: 14px; background: #1565c0; color: #fff; border: none; border-radius: 4px; cursor: pointer; }
  .label-grid { display: grid; grid-template-columns: repeat(2, 6in); gap: 0.25in; }
  .label-cell { break-inside: avoid; background: #fff; }
  .label-cell svg { display: block; width: 6in; height: 4in; }
  @media print {
    body { background: #fff; padding: 0; }
    h1, .meta, .no-print { display: none; }
    .label-grid { grid-template-columns: repeat(2, 6in); gap: 0; }
    @page { margin: 0.5in; size: landscape; }
  }
`;

const MM_PER_INCH = 25.4;

function round(value, decimals = 0) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function formatVoltage(voltage) {
  if (!Number.isFinite(voltage) || voltage <= 0) return 'Not Specified';
  if (voltage >= 1000) {
    // Exact system voltage: 12,470 V is "12.47 kV", not a rounded "12.5 kV".
    return `${round(voltage / 1000, 3)} kV`;
  }
  return `${round(voltage, 0)} V`;
}

/**
 * Split a distance into whole feet and inches after rounding the total to
 * 0.1 in, so a value just under a whole foot reads "3 ft", never "2 ft 12 in".
 */
function feetAndInches(mm) {
  const inchesTotal = round(mm / MM_PER_INCH, 1);
  const feet = Math.floor(inchesTotal / 12);
  const inches = round(inchesTotal - feet * 12, 1);
  return { inchesTotal, feet, inches };
}

function formatInches(inches) {
  return inches.toFixed(inches % 1 ? 1 : 0);
}

function formatDistanceVerbose(mm) {
  if (!Number.isFinite(mm) || mm <= 0) return 'Not Applicable';
  const { inchesTotal, feet, inches } = feetAndInches(mm);
  if (feet > 0) {
    const inchesText = inches === 0 ? '' : ` ${formatInches(inches)} in`;
    return `${feet} ft${inchesText} (${round(mm, 0)} mm)`;
  }
  return `${formatInches(inchesTotal)} in (${round(mm, 0)} mm)`;
}

function formatDistanceShort(mm) {
  if (!Number.isFinite(mm) || mm <= 0) return 'N/A';
  const { inchesTotal, feet, inches } = feetAndInches(mm);
  if (feet > 0) {
    if (!inches) return `${feet} ft`;
    return `${feet} ft ${formatInches(inches)} in`;
  }
  return `${formatInches(inchesTotal)} in`;
}

function formatApproach(mm) {
  if (!Number.isFinite(mm) || mm <= 0) return 'Not Applicable';
  return formatDistanceVerbose(mm);
}

function formatIncidentEnergy(energy, workingDistance) {
  if (!Number.isFinite(energy)) return 'Not Calculated';
  const distance = formatDistanceShort(workingDistance);
  return `${round(energy, 2).toFixed(2)} cal/cm² @ ${distance}`;
}

function resolveStudyDate(info) {
  if (info?.studyDate) return info.studyDate;
  return new Date().toISOString().split('T')[0];
}

function safeEntries(results = {}) {
  return Object.entries(results).filter(([key, value]) => {
    return key && typeof value === 'object' && value !== null && !key.startsWith('_');
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFileName(value, fallback = 'equipment') {
  if (typeof value !== 'string') {
    if (value && typeof value.toString === 'function') {
      value = value.toString();
    } else {
      value = fallback;
    }
  }
  const normalized = value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const cleaned = normalized.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

export function getArcFlashLabelBaseName(id, info = {}) {
  const tag = info.equipmentTag || info.tag || info.name || info.label || id || 'equipment';
  return sanitizeFileName(tag, id || 'equipment');
}

export function buildArcFlashLabelData(id, info = {}) {
  const requestedSignalWord = String(info.signalWord || '').trim().toUpperCase();
  const signalWord = requestedSignalWord === 'DANGER' ? 'DANGER' : 'WARNING';
  const signalColor = signalWord === 'DANGER' ? '#d32f2f' : '#f57c00';
  const equipmentTag = info.equipmentTag || id || 'Unnamed Equipment';
  const voltage = formatVoltage(info.nominalVoltage);
  const workingDistanceVerbose = formatDistanceVerbose(info.workingDistance);
  const boundary = formatDistanceVerbose(info.boundary);
  const limited = formatApproach(info.limitedApproach);
  const restricted = formatApproach(info.restrictedApproach);
  const incidentEnergyText = formatIncidentEnergy(info.incidentEnergy, info.workingDistance);
  const studyDate = resolveStudyDate(info);
  return {
    signalWord,
    signalColor,
    equipmentTag,
    voltage,
    incidentEnergy: incidentEnergyText,
    arcFlashBoundary: boundary,
    limitedApproach: limited,
    restrictedApproach: restricted,
    upstreamDevice: info.upstreamDevice || 'Not Specified',
    studyDate,
    ppeCategory: 'Incident Energy',
    workingDistance: workingDistanceVerbose
  };
}

/**
 * Build a print-ready HTML document containing all NFPA 70E arc flash labels
 * arranged in a 2-column grid suitable for printing on label stock (6"×4" per label).
 * @param {Object<string, object>} results - Arc flash results keyed by component ID
 * @param {string} [projectName] - Optional project name shown in the page heading
 * @returns {string} Full HTML document string
 */
export function buildLabelSheetHtml(results = {}, projectName = '') {
  const allEntries = safeEntries(results);
  const entries = allEntries.filter(([, info]) => isArcFlashLabelEligible(info));
  const omittedCount = allEntries.length - entries.length;
  const date = new Date().toISOString().split('T')[0];
  const heading = projectName ? `Arc Flash Warning Labels — ${projectName}` : 'Arc Flash Warning Labels';
  const safeHeading = escapeHtml(heading);

  const labelCells = entries.map(([id, info]) => {
    const data = buildArcFlashLabelData(id, info);
    const svg = generateArcFlashLabel(data);
    return `<div class="label-cell">${svg}</div>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Arc Flash Labels</title>
<style>${LABEL_SHEET_STYLE}</style>
</head>
<body>
<h1>Draft — ${safeHeading}</h1>
<p class="meta">Generated: ${date} &nbsp;|&nbsp; ${entries.length} calculation-complete label draft(s)${omittedCount ? ` &nbsp;|&nbsp; ${omittedCount} incomplete result(s) withheld` : ''} &nbsp;|&nbsp; Engineer review required before field use</p>
<button type="button" class="no-print" data-action="print">Print All Labels</button>
<div class="label-grid">
${labelCells}
</div>
</body>
</html>`;
}

/**
 * Open a new browser window containing a print-ready NFPA 70E label sheet.
 * @param {Object<string, object>} results - Arc flash results keyed by component ID
 * @param {string} [projectName] - Optional project name for the page heading
 * @returns {Window|null} The opened window, or null if blocked
 */
export function openLabelPrintWindow(results = {}, projectName = '') {
  const html = buildLabelSheetHtml(results, projectName);
  // Not 'noopener': with it window.open() returns null, so the sheet was never
  // written and the tab stayed blank. Cut the back-reference by hand instead.
  const win = window.open('', '_blank');
  if (!win) return null;
  win.opener = null;
  win.document.open();
  win.document.write(html);
  win.document.close();
  // The sheet carries no script (the CSP forbids inline handlers), so the
  // Print button is wired from this page.
  win.document.querySelector('[data-action="print"]')?.addEventListener('click', () => win.print());
  return win;
}

/**
 * Generate CSV and PDF reports from arc flash analysis results.
 * @param {Object<string, {incidentEnergy:number, minimumArcRatingCalCm2:number, boundary:number, clearingTime:number}>} results
 */
// Units for exported columns whose values are not self-describing. Engine
// values are mm for distances, cal/cm² for energy, s for time, V for voltage.
const EXPORT_COLUMN_UNITS = {
  nominalVoltage: 'V',
  incidentEnergy: 'cal/cm²',
  boundary: 'mm',
  clearingTime: 's',
  workingDistance: 'mm',
  limitedApproach: 'mm',
  restrictedApproach: 'mm',
};

/** Rename unit-bearing columns, e.g. "boundary" -> "boundary (mm)". */
export function withUnitHeaders(headers = [], rows = []) {
  const label = header => (EXPORT_COLUMN_UNITS[header] ? `${header} (${EXPORT_COLUMN_UNITS[header]})` : header);
  return {
    headers: headers.map(label),
    rows: rows.map(row => Object.fromEntries(headers.map(header => [label(header), row[header]]))),
  };
}

export function generateArcFlashReport(results = {}, options = {}) {
  const lifecycle = studyExportMetadata(results, { assessment: options.assessment });
  // Honour the page's scope selector: a single location exports only that location.
  const scope = options.scope && options.scope !== 'project' ? options.scope : null;
  const entries = safeEntries(results).filter(([id]) => !scope || id === scope);
  const labelEntries = entries.filter(([, info]) => isArcFlashLabelEligible(info));
  const headers = [
    'bus',
    'equipmentTag',
    'nominalVoltage',
    'incidentEnergy',
    'ppeSelectionMethod',
    'minimumArcRatingCalCm2',
    'boundary',
    'clearingTime',
    'workingDistance',
    'limitedApproach',
    'restrictedApproach',
    'upstreamDevice',
    'studyDate',
    'calculationStatus',
    'labelEligibility',
    'requiredInputs',
    'notes',
    'calculationModel',
    'boltedFaultCurrentKA',
    'arcingCurrentKA',
    'clearingTimeSource',
    'clearingCurveStatus',
    'clearingCurveDomainA',
    'protectiveDeviceId',
    'protectiveDeviceLibraryStatus',
    'protectiveDeviceSourceFingerprint',
    'governingScenario',
    'electrodeConfiguration',
    'gapMM',
    'enclosureDimensionsMM',
    'withinModelRange',
    'faultCurrentSource',
    'resultValidity', 'freshness', 'eligibility', 'calculationVersion', 'calculatedAt',
    'assumptions', 'warnings', 'provenance'
  ];
  const rows = entries.map(([id, data]) => {
    const plausibility = assessArcFlashResultPlausibility(data);
    return {
      bus: id,
      equipmentTag: data.equipmentTag || id,
      nominalVoltage: data.nominalVoltage ?? '',
      incidentEnergy: data.incidentEnergy,
      ppeSelectionMethod: data.ppeSelectionMethod || 'incident-energy',
      minimumArcRatingCalCm2: data.minimumArcRatingCalCm2 ?? '',
      boundary: data.boundary,
      clearingTime: data.clearingTime,
      workingDistance: data.workingDistance ?? '',
      limitedApproach: data.limitedApproach ?? '',
      restrictedApproach: data.restrictedApproach ?? '',
      upstreamDevice: data.upstreamDevice || '',
      studyDate: resolveStudyDate(data),
      calculationStatus: data.calculationStatus || 'not-recorded',
      labelEligibility: isArcFlashLabelEligible(data) ? 'eligible-draft' : 'withheld',
      requiredInputs: Array.isArray(data.requiredInputs) ? data.requiredInputs.join(' | ') : '',
      notes: [
        ...(Array.isArray(data.notes) ? data.notes : []),
        ...(plausibility.plausible ? [] : [plausibility.reason]),
      ].join(' | '),
      calculationModel: data.calculationInputs?.model || '',
      boltedFaultCurrentKA: data.calculationInputs?.boltedFaultCurrentKA ?? '',
      arcingCurrentKA: data.calculationInputs?.arcingCurrentKA ?? '',
      clearingTimeSource: data.calculationInputs?.clearingTimeSource || '',
      clearingCurveStatus: data.calculationInputs?.clearingCurveStatus || '',
      clearingCurveDomainA: data.calculationInputs?.clearingCurveDomainA
        ? JSON.stringify(data.calculationInputs.clearingCurveDomainA)
        : '',
      protectiveDeviceId: data.calculationInputs?.protectiveDeviceId || '',
      protectiveDeviceLibraryStatus: data.calculationInputs?.protectiveDeviceLibraryStatus || '',
      protectiveDeviceSourceFingerprint: data.calculationInputs?.protectiveDeviceSourceFingerprint || '',
      governingScenario: data.calculationInputs?.governingScenario || '',
      electrodeConfiguration: data.calculationInputs?.electrodeConfiguration || '',
      gapMM: data.calculationInputs?.gapMM ?? '',
      enclosureDimensionsMM: [
        data.calculationInputs?.boxHeightMM,
        data.calculationInputs?.boxWidthMM,
        data.calculationInputs?.boxDepthMM,
      ].every(Number.isFinite)
        ? `${data.calculationInputs.boxHeightMM} x ${data.calculationInputs.boxWidthMM} x ${data.calculationInputs.boxDepthMM}`
        : '',
      withinModelRange: data.calculationInputs?.withinModelRange ?? '',
      faultCurrentSource: data.calculationInputs?.faultCurrentSource || '',
      resultValidity: lifecycle.resultValidity,
      freshness: lifecycle.freshness,
      eligibility: lifecycle.resultEligibility,
      calculationVersion: lifecycle.calculationVersion,
      calculatedAt: lifecycle.calculatedAt,
      assumptions: lifecycle.assumptions,
      warnings: lifecycle.warnings,
      provenance: lifecycle.provenance,
    };
  });
  if (!rows.length) return { reportCount: 0, labelCount: 0, omittedLabelCount: 0 };
  const table = withUnitHeaders(headers, rows);
  downloadCSV(table.headers, table.rows, 'arcflash.csv', { bom: true });
  downloadPDF('Arc Flash Report', table.headers, table.rows, 'arcflash.pdf');
  // export individual labels
  labelEntries.forEach(([id, info]) => {
    const svg = generateArcFlashLabel(buildArcFlashLabelData(id, info));
    const baseName = getArcFlashLabelBaseName(id, info);
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${baseName}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
  });
  return {
    reportCount: entries.length,
    labelCount: labelEntries.length,
    omittedLabelCount: entries.length - labelEntries.length,
  };
}
