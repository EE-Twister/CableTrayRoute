// @ts-check
/**
 * What each study and each of its cases answered, for the pages that show all of them side by side: the report, the
 * submittal and a released package. The words are those of the study's own page (analysis/answers/).
 */
import { describeStudyAnswer } from './answers/all.mjs';
import { answerWithLoad } from './studyCoverage.mjs';
import { STUDY_CASE_COLUMNS, buildStudyCaseRows, hasStudyResult } from './studyCaseView.mjs';

/** @typedef {import('./answerModel.mjs').Answer} Answer */
/** @typedef {{ studyKey: string, label: string, cases: any[] }} StudyWithCases */

const NEW_COLUMNS = [{ key: 'verdict', label: 'Verdict' }, { key: 'answer', label: 'Answer' }];

/** The table of cases with the verdict and the answer in words beside the main results. */
export const ANSWERED_CASE_COLUMNS = Object.freeze([...STUDY_CASE_COLUMNS.slice(0, 4), ...NEW_COLUMNS, ...STUDY_CASE_COLUMNS.slice(4)]);

/** @param {string} text */
const sentence = text => (text && !/[.!?]$/.test(text.trim()) ? `${text.trim()}.` : text.trim());

/** The One-Line's symbols from all sheets. @param {any} oneLine @returns {any[]} */
export const symbolsOf = oneLine => (Array.isArray(oneLine?.sheets) ? oneLine.sheets : []).flatMap(sheet => sheet?.components || []);

/** The answer without its verdict, for a table that has a column for that. @param {Answer} answer */
export const answerInWords = answer => [
  answer.headline, answer.worst ? `${answer.worst.label || 'Worst item'}: ${[answer.worst.item, answer.worst.text].filter(Boolean).join(', ')}` : '', answer.coverage?.text || '',
].filter(Boolean).map(sentence).join(' ');

/**
 * The value of a study that is nearest to its limit, as a percentage of that limit. Only an upper limit above zero
 * makes a percentage that means something beside another study.
 * @param {Answer} answer
 */
export function nearestLimit(answer) {
  return answer.measures.reduce((nearest, measure) => {
    if (measure.value === null || !(Number(measure.max) > 0) || typeof measure.min === 'number' || measure.value < 0) return nearest;
    const percent = (measure.value / Number(measure.max)) * 100;
    return !nearest || percent > nearest.percent ? { percent, status: measure.status, label: measure.label, text: [measure.valueText, measure.limitText].filter(Boolean).join(', '), item: measure.item || '' } : nearest;
  }, /** @type {{ percent: number, status: string, label: string, text: string, item: string } | null} */ (null));
}

/**
 * The rows of buildStudyCaseRows with the verdict and the answer of each. A result that isn't current keeps its state
 * and gives no answer, as its values are withheld too.
 * @param {StudyWithCases[]} listed from getStudiesForReport
 * @param {{ components?: any[], loads?: any[] }} [context] the One-Line symbols, for studies that compare with a rating entered there, and the Load List, for how much of it a network study carries
 */
export function buildAnsweredCaseRows(listed, { components = [], loads = [] } = {}) {
  const rows = buildStudyCaseRows(listed);
  const entries = listed.flatMap(study => study.cases.filter(entry => hasStudyResult(entry.result)).map(entry => ({ study, entry })));
  return rows.map((row, index) => {
    if (row.results === 'Withheld') return { ...row, verdict: row.state, answer: 'Withheld', status: 'na', nearest: null };
    const { study, entry } = entries[index];
    const answer = answerWithLoad(study.studyKey, describeStudyAnswer(study.studyKey, entry.result, { components }), entry.result, { loads, components });
    if (!answer) return { ...row, verdict: '', answer: '', status: 'info', nearest: null };
    return { ...row, verdict: answer.label, answer: answerInWords(answer), status: answer.status, nearest: nearestLimit(answer) };
  });
}

/**
 * Bars that compare the studies: each one's nearest value as a share of its own limit, and an empty bar for a result
 * that isn't current. For barChartHtml in src/components/resultViz.mjs.
 * @param {any[]} rows from buildAnsweredCaseRows
 * @returns {any[]}
 */
export function limitBarRows(rows) {
  return rows.flatMap(/** @returns {any[]} */ row => {
    const label = row.shown || row.case !== 'Case 1' ? `${row.study}${row.case === 'Case 1' ? '' : `, ${row.case}`}` : row.study;
    if (row.nearest) {
      return [{ label, value: Math.round(row.nearest.percent * 10) / 10, limit: 100, status: row.nearest.status, valueLabel: `${Math.round(row.nearest.percent)}% of its limit`, note: `${row.nearest.label}${row.nearest.item ? ` at ${row.nearest.item}` : ''}: ${row.nearest.text}` }];
    }
    return row.answer === 'Withheld' ? [{ label, value: null, missing: true, status: 'na', badgeLabel: row.state, note: row.why }] : [];
  });
}

/** The answer of the active case of each study, by study key. @param {any[]} rows */
export const answersByStudy = rows => Object.fromEntries(rows.filter(row => row.shown && row.answer && row.answer !== 'Withheld').map(row => [row.studyKey, row]));
