// @ts-check
/**
 * Is the package ready to send? One line per section with its rows, what is blank and what fails, and an answer for
 * all of it. It is shown on the page and never printed.
 */
import { countOf } from './answerModel.mjs';
import { rowsWithGaps } from './submittalTables.mjs';

/** @typedef {{ section: string, rows: number, blanks: string, problems: string, status: 'pass' | 'warn' | 'fail' | 'na', href: string }} ContentLine */

/** @param {import('./submittalTables.mjs').SubmittalTable} table */
function gapText(table) {
  const gaps = rowsWithGaps(table);
  if (!gaps.length) return '';
  const counts = new Map();
  gaps.forEach(gap => gap.missing.forEach(name => counts.set(name, (counts.get(name) || 0) + 1)));
  return `${countOf(gaps.length, 'rows')} with a blank: ${[...counts].map(([name, count]) => `${name.replace(/ \(.*\)$/, '').toLowerCase()} ${count}`).join(', ')}`;
}

/**
 * @param {{
 *   tables: Array<{ table: import('./submittalTables.mjs').SubmittalTable, href: string }>,
 *   trayFill: { total: number, over: string[], notChecked: number } | null,
 *   caseRows: any[] | null, compliance: { statements: any[], openErrors: any[], openWarnings: number, drcStatus: string } | null, catalogWarnings: number
 * }} content sections that are left out of the package are null or absent
 */
export function submittalReadiness({ tables, trayFill, caseRows, compliance, catalogWarnings }) {
  /** @type {ContentLine[]} */
  const lines = tables.map(({ table, href }) => {
    const blanks = gapText(table);
    return { section: table.title, rows: table.rows.length, blanks, problems: '', href, status: !table.rows.length ? 'na' : blanks ? 'warn' : 'pass' };
  });
  if (trayFill) {
    lines.push({
      section: 'Tray Fill Summary', rows: trayFill.total, href: 'cabletrayfill.html', blanks: trayFill.notChecked ? `${countOf(trayFill.notChecked, 'trays')} not checked` : '',
      problems: trayFill.over.length ? `Over the limit: ${trayFill.over.join(', ')}` : '', status: trayFill.over.length ? 'fail' : !trayFill.total ? 'na' : trayFill.notChecked ? 'warn' : 'pass',
    });
  }
  if (caseRows) {
    const withheld = caseRows.filter(row => row.answer === 'Withheld').length;
    const failed = caseRows.filter(row => row.status === 'fail').map(row => row.study);
    lines.push({
      section: 'Study Results by Case', rows: caseRows.length, href: 'workflowdashboard.html#studies-summary', blanks: withheld ? `${countOf(withheld, 'results')} withheld, because they are not current` : '',
      problems: failed.length ? `Past a limit: ${[...new Set(failed)].join(', ')}` : '', status: failed.length ? 'fail' : !caseRows.length ? 'na' : withheld ? 'warn' : 'pass',
    });
  }
  if (compliance) {
    const open = compliance.statements.filter(row => row.status === 'does-not-comply').map(row => row.subject);
    const unchecked = compliance.statements.filter(row => row.status !== 'complies' && row.status !== 'does-not-comply').length;
    lines.push({
      section: 'Code Compliance Statement', rows: compliance.statements.length, href: 'designrulechecker.html', blanks: unchecked ? `${countOf(unchecked, 'subjects')} not checked or not confirmed` : '',
      problems: [compliance.openErrors.length ? countOf(compliance.openErrors.length, 'open errors') : '', open.length ? `does not comply: ${open.join(', ')}` : ''].filter(Boolean).join('; '),
      status: compliance.openErrors.length || open.length ? 'fail' : unchecked ? 'warn' : 'pass',
    });
  }
  const rows = tables.reduce((sum, { table }) => sum + table.rows.length, 0);
  const failing = lines.filter(line => line.status === 'fail');
  const open = [
    ...(rows ? [] : ['The package has no equipment, cable or raceway in it.']),
    ...failing.map(line => `${line.section}: ${line.problems}.`),
    ...lines.filter(line => line.status !== 'fail' && line.blanks && !/study|compliance/i.test(line.section)).map(line => `${line.section}: ${line.blanks}.`),
    ...lines.filter(line => line.status === 'warn' && /study|compliance/i.test(line.section)).map(line => `${line.section}: ${line.blanks}.`),
    ...(catalogWarnings ? [`Catalog: ${countOf(catalogWarnings, 'open notes')} about parts that are not chosen or not approved.`] : []),
  ];
  return {
    lines, open,
    /** @type {import('./answerModel.mjs').AnswerInput} */
    answer: {
      status: !rows ? 'na' : failing.length ? 'fail' : open.length ? 'warn' : 'pass',
      label: !rows ? 'Nothing to send' : failing.length ? 'Not ready' : open.length ? 'Check before you send' : 'Ready to send',
      headline: !rows ? 'The package is empty. Add equipment, cables or raceways first.'
        : failing.length ? `${countOf(failing.length, 'sections')} of this package ${failing.length === 1 ? 'has' : 'have'} something that fails.`
          : open.length ? 'Nothing in this package fails, but some of it is blank or not checked.' : 'Every section is filled in and nothing fails.',
      meaning: !rows ? '' : 'This page checks what the package says. It does not replace the review by the engineer of record.',
      next: failing.length || open.length ? lines.filter(line => line.status === 'fail' || (line.status === 'warn' && !failing.length)).slice(0, 3).map(line => ({ label: `Open ${line.section}`, href: line.href })) : [],
    },
  };
}
