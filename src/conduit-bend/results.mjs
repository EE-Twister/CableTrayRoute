/** The tables and the spreadsheet of the Conduit Bend Schedule, below its answer. */
import { escapeHtml } from '../htmlUtils.mjs';
import { csvCell } from '../../utils/csv.mjs';
import { barChartHtml } from '../components/resultViz.mjs';
import { BEND_CONDUIT_TYPES } from '../../analysis/conduitBendSchedule.mjs';
import { DEGREES_BETWEEN_PULL_POINTS } from '../../analysis/answers/conduitBendAnswer.mjs';
import { bendName } from './drawing.mjs';

const tidy = value => { const number = Number(value); return Number.isFinite(number) ? String(Math.round(number * 100) / 100) : ''; };

/** One bar per run against the 360° of NEC 358.26. Shown when there is more than one run, since the answer holds that of a single one. */
export function runBarsHtml(runs) {
  if (runs.length < 2) return '';
  const rows = [...runs].sort((a, b) => b.totalDegrees - a.totalDegrees).map(run => ({
    label: run.label, value: run.totalDegrees, limit: DEGREES_BETWEEN_PULL_POINTS, valueLabel: `${tidy(run.totalDegrees)}°`,
    status: run.totalDegrees > DEGREES_BETWEEN_PULL_POINTS ? 'fail' : run.nec358_24Pass && run.bends.length ? 'pass' : 'warn',
    note: run.nec358_24Pass ? '' : run.totalDegrees > DEGREES_BETWEEN_PULL_POINTS ? 'Add a pull point' : 'A bend has no height',
  }));
  return `<section class="tray-bars"><h3>Degrees of bends in each run</h3>${barChartHtml(rows, { ariaLabel: 'Degrees of bends in each run, against the 360 degrees allowed between pull points' })}</section>`;
}

function runTableHtml(run) {
  const name = escapeHtml(run.label);
  const rows = run.bends.map((bend, index) => `
        <tr>
          <td>${index + 1}</td>
          <td>${escapeHtml(bendName(bend))}</td>
          <td>${tidy(bend.dimension)}"</td>
          <td>${tidy(bend.degrees)}°</td>
          <td>${bend.noTakeUp ? 'Incomplete' : `${tidy(bend.markSpacing)}"`}</td>
          <td>${bend.noTakeUp ? '–' : `${tidy(bend.shrink)}"`}</td>
          <td>${escapeHtml(bend.note)}</td>
        </tr>`).join('');
  return `
        <section aria-label="Bend schedule for ${name}" class="bend-table">
          <h3>${name}</h3>
          <p class="field-hint">${escapeHtml(run.nec358_24Message)}</p>
          ${rows ? `
          <div class="table-scroll-x" tabindex="0" role="region" aria-label="Bend table of ${name}">
          <table class="results-table" aria-label="Bend schedule for ${name}">
            <thead>
              <tr>
                <th>#</th><th>Type</th><th data-base-unit="in">Height (in)</th><th>Degrees</th>
                <th data-base-unit="in">Mark Spacing (in)</th><th data-base-unit="in">Shrink (in)</th><th>Notes</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><td colspan="3"><strong>Total</strong></td><td><strong>${tidy(run.totalDegrees)}°</strong></td><td colspan="3"></td></tr></tfoot>
          </table></div>` : '<p>No bends.</p>'}
        </section>`;
}

export const bendTablesHtml = runs => runs.map(runTableHtml).join('');

export function pullBoxTablesHtml(boxes) {
  if (!boxes.length) return '';
  return `<h3>Pull box sizes</h3>${boxes.map(box => {
    const name = escapeHtml(box.label);
    if (box.error) return `<p class="error-msg">${name}: ${escapeHtml(box.error)}</p>`;
    const standard = box.standardBox;
    const badge = !standard.adequate ? ['fill-over', 'Larger than the standard boxes. Order a custom box'] : box.incomplete ? ['fill-warn', `Incomplete: ${box.incomplete}`] : ['fill-ok', 'Standard size selected'];
    return `
          <div class="field-group">
            <strong>${name}</strong> (${{ straight: 'Straight pull', u: 'U pull' }[box.pullType] || 'Angle pull'})
            <table class="results-table" aria-label="Pull box sizing for ${name}">
              <tbody>
                <tr><td>${box.pullType === 'u' ? 'Min depth from the wall' : 'Min length'}</td><td>${box.minLength}"</td><td><em data-units-skip>${escapeHtml(box.formulaLength)}</em></td></tr>
                <tr><td>${box.pullType === 'u' ? 'Min size along the wall' : 'Min width'}</td><td>${box.incomplete ? 'More than ' : ''}${box.minWidth}"</td><td><em data-units-skip>${escapeHtml(box.formulaWidth)}</em></td></tr>
                ${box.entrySpacing ? `<tr><td>Between entries with the same conductors</td><td>At least ${box.entrySpacing}"</td><td><em data-units-skip>${escapeHtml(box.formulaSpacing)}</em></td></tr>` : ''}
                <tr>
                  <td>Standard box</td><td>${standard.length}" × ${standard.width}"</td>
                  <td><span class="fill-badge ${badge[0]}">${escapeHtml(badge[1])}</span></td>
                </tr>
              </tbody>
            </table>
          </div>`;
  }).join('')}`;
}

/** The schedule for the shop, in inches. */
export function bendCsv(runs) {
  const rows = [['Run', 'Trade Size (in)', 'Conduit', 'Bend #', 'Type', 'Height (in)', 'Degrees', 'Mark Spacing (in)', 'Shrink (in)', 'Total Degrees', 'NEC 358.26', 'Notes']];
  runs.forEach(run => {
    const conduit = BEND_CONDUIT_TYPES[run.conduitType] || BEND_CONDUIT_TYPES.emt;
    const verdict = run.nec358_24Pass ? 'Pass' : 'FAIL';
    if (!run.bends.length) rows.push([run.label, run.tradeSize, conduit, '', '', '', '', '', '', run.totalDegrees, verdict, run.nec358_24Message]);
    run.bends.forEach((bend, index) => {
      const last = index === run.bends.length - 1;
      rows.push([run.label, run.tradeSize, conduit, index + 1, bend.type, bend.dimension, bend.degrees, bend.markSpacing ?? '', bend.shrink ?? '', last ? run.totalDegrees : '', last ? verdict : '', bend.note]);
    });
  });
  return rows.map(row => row.map(csvCell).join(',')).join('\n');
}
