// @ts-check
/**
 * The cases of a study in the report package: one table of every case, and
 * each study section again for the cases that are not shown in the app.
 *
 * Pure computation, as analysis/projectReport.mjs is.
 */
import {
  buildAdvancedStudySections, buildArcFlashSection, buildHarmonicsSection, buildLoadFlowSection, buildMotorStartSection,
  buildReliabilitySection, buildShortCircuitSection, buildVoltageDropSection, renderPackageHTML
} from './projectReport.mjs';
import { buildSupplementalStudySections } from './reportSupplementalSections.mjs';
import { buildStructuralSections } from './reportStructuralSections.mjs';
import { SECTION_REGISTRY } from './reportPackage.mjs';
import { checkedReviews } from './studyReview.mjs';
import { hasStudyResult } from './studyCaseView.mjs';
import { ANSWERED_CASE_COLUMNS, limitBarRows } from './answeredCases.mjs';
import { barChartHtml, statusBadgeHtml } from '../src/components/resultViz.mjs';

/** @typedef {{studyKey: string, label: string, cases: any[]}} StudyWithCases */

/** @param {any[]} rows From buildAnsweredCaseRows. Rows of an older package have no verdict and no answer. */
export function buildStudyCasesSection(rows = []) {
  const studies = new Set(rows.map(row => row.studyKey));
  const notCurrent = rows.filter(row => row.state !== 'Current').length;
  return {
    key: 'studyCases',
    title: 'Study Results by Case',
    headers: ANSWERED_CASE_COLUMNS,
    // On paper eleven columns run over each other, so what belongs together shares a cell.
    pageHeaders: [
      { key: 'studyAndCase', label: 'Study and case' }, { key: 'verdict', label: 'Verdict' }, { key: 'answer', label: 'Answer' },
      { key: 'results', label: 'Main results' }, { key: 'stateAndWhy', label: 'State' }, { key: 'runAndReview', label: 'Run and review' }
    ],
    rows: rows.map(row => ({
      ...row,
      studyAndCase: [`${row.study}, ${row.case}`, row.shown ? 'active case' : '', row.note || ''].filter(Boolean).join('. '),
      stateAndWhy: [row.state, row.why].filter(Boolean).join('. '),
      runAndReview: [row.runAt, row.review].filter(Boolean).join('. ')
    })),
    bars: limitBarRows(rows),
    summary: { Studies: studies.size, 'Results in all cases': rows.length, 'Results withheld because they are not current': notCurrent }
  };
}

/** Every study section of the package, each from the one result given for its study. */
export function buildStudySections(studies, savedApprovals, options) {
  const approvals = checkedReviews(savedApprovals, options?.studyProvenance, options?.precomputedAssessments);
  return {
    arcFlash: buildArcFlashSection(studies, approvals, options),
    shortCircuit: buildShortCircuitSection(studies, approvals, options),
    loadFlow: buildLoadFlowSection(studies, approvals, options),
    harmonics: buildHarmonicsSection(studies, approvals, options),
    motorStart: buildMotorStartSection(studies, approvals, options),
    voltageDrop: buildVoltageDropSection(studies, approvals, options),
    reliability: buildReliabilitySection(studies, approvals, options),
    ...buildAdvancedStudySections(studies, approvals, options),
    ...buildSupplementalStudySections(studies, approvals, options),
    ...buildStructuralSections(studies, approvals, options)
  };
}

// The IEC 60909 result is listed in the short-circuit section. Heat Trace lists its branches from the page's own list.
const sectionKeyFor = studyKey => (studyKey === 'iec60909' ? 'shortCircuit'
  : studyKey === 'heatTraceSizing' ? '' : SECTION_REGISTRY.find(section => section.studyKey === studyKey)?.key || '');

/**
 * Add to each study section the name of the case it shows and, under
 * `otherCases`, the same section for every other case that was run.
 * @param {Record<string, any>} sections From buildStudySections for the active cases.
 * @param {StudyWithCases[]} studies Studies with named cases, from getStudiesForReport.
 * @param {Record<string, any>} options The options the sections were built with.
 */
export function addCasesToSections(sections, studies, options) {
  const next = { ...sections };
  studies.filter(({ cases }) => cases.length > 1 || cases[0]?.name !== 'Case 1').forEach(({ studyKey, label, cases }) => {
    const key = sectionKeyFor(studyKey);
    if (!key || !next[key]) return;
    const active = cases.find(entry => entry.active);
    const others = cases.filter(entry => !entry.active && hasStudyResult(entry.result)).map(entry => ({
      name: entry.name,
      note: entry.note || '',
      study: label,
      section: buildStudySections({ [studyKey]: entry.result }, entry.approval ? { [studyKey]: entry.approval } : {}, {
        ...options,
        studyProvenance: { [studyKey]: entry.provenance || {} },
        // A result whose inputs were changed since is not issued, as in the table of cases.
        precomputedAssessments: { [studyKey]: entry.inputsChanged ? { ...entry.assessment, eligible: false, freshness: 'stale' } : entry.assessment },
        currentStudyContext: null
      })[key]
    }));
    next[key] = {
      ...next[key],
      caseNames: [...(next[key].caseNames || []), `${label}: ${active?.name || ''}`],
      caseNotes: [...(next[key].caseNotes || []), active?.note || ''].filter(Boolean),
      otherCases: [...(next[key].otherCases || []), ...others]
    };
  });
  return next;
}

/**
 * The rows of a study's other cases in the columns of its own workbook sheet, or null.
 * @param {any} section
 * @param {string[]} headers
 * @param {string} sheetName
 * @param {string} [rowKey]
 */
export function otherCasesSheet(section, headers, sheetName, rowKey = 'rows') {
  const rows = (section?.otherCases || []).flatMap(entry => (entry.section?.[rowKey] || []).map(row => [entry.name, ...headers.map(header => row[header])]));
  // Excel takes 31 characters.
  return rows.length ? { sheetName: `${sheetName.slice(0, 20)}-OtherCases`, aoa: [['case', ...headers], ...rows] } : null;
}

const esc = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Where the section of this key ends in the report, or -1. */
function endOfSection(html, key) {
  const start = html.indexOf(`id="rpt-${key}"`);
  const end = start < 0 ? -1 : html.indexOf('</section>', start);
  return end < 0 ? -1 : end + '</section>'.length;
}

/** How near each study is to its own limit, as bars. @param {ReturnType<typeof limitBarRows>} bars */
export const limitBarsHtml = bars => (bars.some(row => !row.missing) ? `<figure class="viz-figure report-limit-bars">
    <figcaption><strong>How near each study is to its own limit</strong><br>The mark on each bar is the limit. A study with no limit, or with a range in place of one, has no bar here.</figcaption>
    ${barChartHtml(bars, /** @type {any} */ ({ max: 100, ariaLabel: 'Each study as a percentage of its own limit' }))}
  </figure>` : '');

/** The answer of a study above its numbers, in the words of its own page. @param {any} row From buildAnsweredCaseRows. */
const answerLine = row => (row?.answer && row.answer !== 'Withheld' ? `<p class="report-answer">${statusBadgeHtml(row.status, row.verdict)} ${esc(row.answer)}</p>` : '');

/** Add to the sections of the package the answer of each study's active case. @param {Record<string, any>} sections @param {any[]} rows From buildAnsweredCaseRows. */
export function addAnswersToSections(sections, rows) {
  const next = { ...sections };
  rows.forEach(row => {
    const key = sectionKeyFor(row.studyKey);
    if (!key || !next[key]) return;
    if (row.shown) next[key] = { ...next[key], answers: [...(next[key].answers || []), row] };
    else next[key] = { ...next[key], otherCases: next[key].otherCases?.map(entry => (entry.name === row.case && entry.study === row.study ? { ...entry, answer: row } : entry)) };
  });
  return next;
}

/** Put `added` right under the heading of the section of this key. */
function underHeading(html, key, added) {
  const start = added ? html.indexOf(`id="rpt-${key}"`) : -1;
  const titleEnd = start < 0 ? -1 : html.indexOf('</h2>', start);
  return titleEnd < 0 ? html : `${html.slice(0, titleEnd + 5)}${added}${html.slice(titleEnd + 5)}`;
}

/**
 * renderPackageHTML with the other cases of each study right after its section.
 * @param {any} pkg
 * @param {any} [baseReport]
 */
export function renderPackageWithCases(pkg, baseReport = {}) {
  let html = renderPackageHTML(pkg, baseReport);
  if (pkg?.sections?.studyCases?.bars) html = underHeading(html, 'studyCases', limitBarsHtml(pkg.sections.studyCases.bars));
  Object.entries(pkg?.sections || {}).filter(([, section]) => section?.answers).forEach(([key, section]) => {
    html = underHeading(html, key, section.answers.map(answerLine).join(''));
  });
  Object.entries(pkg?.sections || {}).filter(([, section]) => section?.caseNames).forEach(([key, section]) => {
    if (endOfSection(html, key) < 0) return;
    const shown = `<p class="report-note"><strong>${esc(section.caseNames.join('; '))}</strong> (active case)${section.caseNotes.length ? `. ${esc(section.caseNotes.join(' '))}` : ''}</p>`;
    html = underHeading(html, key, shown);
    const others = section.otherCases.map((entry, index) => renderPackageHTML({ ...pkg, studyContextIndex: {}, config: { ...pkg.config, sections: [key] }, sections: { [key]: entry.section } }, {})
      .replace(`id="rpt-${key}"`, () => `id="rpt-${key}-case-${index + 2}"`)
      .replace(/<h2>([\s\S]*?)<\/h2>/, (_match, title) => `<h2>${title}: ${esc(entry.name)}</h2>${entry.note ? `<p class="report-note">${esc(entry.note)}</p>` : ''}${answerLine(entry.answer)}`));
    const end = endOfSection(html, key);
    html = `${html.slice(0, end)}${others.join('')}${html.slice(end)}`;
  });
  return html;
}
