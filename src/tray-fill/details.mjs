/** The figures behind the answer of Tray Fill: each compartment with its rule, and what the drawing shows. */
import { FILL_MEASURES } from '../../analysis/fillMeasures.mjs';
import { summarizeTrayFillResult, trayFillTableReference } from '../../analysis/trayFill.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { trayBarsHtml } from '../structural/answerHtml.mjs';
import { measureHtml } from '../units/unitLayer.mjs';
import { trayFillStatusLabel } from './fillAnalysisSheet.mjs';
import { splitLargeSmall } from './packing.mjs';

const times = cable => cable.parallelCount || 1;
const percent = value => (Number.isFinite(value) ? `${value.toFixed(1)}%` : 'Not calculated');

/** One bar per compartment, those that could not be checked as an empty bar. */
export function compartmentBarsHtml({ analysis }) {
  const entries = analysis.compartments.filter(entry => entry.result);
  if (entries.length < 2) return '';
  return trayBarsHtml(FILL_MEASURES.allowance.name, entries.map(entry => (entry.result.evaluable === true
    ? { label: entry.label, value: entry.result.utilizationPercent, valueLabel: percent(entry.result.utilizationPercent), limit: 100, status: entry.result.status === 'fail' ? 'fail' : entry.result.utilizationPercent > 80 ? 'warn' : 'pass' }
    : { label: entry.label, missing: true, note: 'Not calculated' })), { ariaLabel: 'Allowance used in each compartment, 100% is the limit', max: 100 });
}

/** @param {ReturnType<import('./answer.mjs').checkTray>} check @param {{ trayTypeName: string, cables: any[], layouts: any[], problems: string[] }} drawn */
export function trayDetailsHtml(check, { trayTypeName, cables, layouts, problems }) {
  const { large, small } = splitLargeSmall(cables.filter(cable => cable.OD > 0));
  const smallArea = small.reduce((sum, cable) => sum + Math.PI / 4 * cable.OD ** 2 * times(cable), 0);
  const largeDiameters = large.reduce((sum, cable) => sum + cable.OD * times(cable), 0);
  const rows = check.analysis.compartments.map(entry => {
    const { result } = entry;
    const reference = result ? `NFPA 70 (NEC) 2023 ${result.clause}${trayFillTableReference(result) ? `, ${trayFillTableReference(result)}` : ''}` : '';
    return `<tr>
      <th scope="row">${escapeHtml(entry.label)}</th>
      <td>${measureHtml(entry.widthIn, 'in', { digits: 1 })} x ${measureHtml(entry.depthIn, 'in', { digits: 1 })}</td>
      <td>${entry.cableRows}</td>
      <td>${result ? `${percent(result.utilizationPercent)}<br><strong>${escapeHtml(trayFillStatusLabel(result.status))}</strong>` : 'No cables'}</td>
      <td>${check.noDiameter.length && result ? 'Not calculated' : percent(entry.packingDensityPercent)}</td>
      <td>${result ? `${escapeHtml(summarizeTrayFillResult(result))}<br><span class="field-hint">${escapeHtml(reference)} · ${escapeHtml(result.arrangement)}</span>` : ''}</td>
    </tr>`;
  }).join('');
  const wide = layouts.some(layout => layout.tooWide);
  const high = layouts.some(layout => layout.tooHigh);
  return `${compartmentBarsHtml(check)}
    <section class="tray-fill-basis" aria-label="Selected Article 392 results">
      <h3>Selected NEC 2023 Article 392 Evaluation</h3>
      <div class="table-scroll-x" tabindex="0" role="region" aria-label="Compartments">
      <table class="results-table">
        <thead><tr><th scope="col">Compartment</th><th scope="col">Inside</th><th scope="col">Cables</th><th scope="col">${FILL_MEASURES.allowance.name}</th><th scope="col">Packing density</th><th scope="col">Rule and result</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="field-hint">Packing density is the area of the cables divided by width times depth. It shows how crowded the tray looks and is not the code limit. Channel trays use Tables 392.22(A)(5) and (A)(6). Cables rated over 2000 V use the sum of diameters in 392.22(C). Single conductors rated 2000 V or less, cables over 2000 V in channel tray or mixed with lower ratings, spacing for ampacity, and the maker’s or inspector’s own rules get no automatic pass.</p>
    </section>
    <p><strong>Tray Type:</strong> ${escapeHtml(trayTypeName)}<br><strong>Compartments:</strong> ${check.analysis.compartments.length}</p>
    <p><strong>Stackable Cables Cross-Sectional Area:</strong> ${measureHtml(smallArea, 'in2', { digits: 2 })}<br>
      <strong>Non-Stackable Cables Sum of Diameters:</strong> ${measureHtml(largeDiameters, 'in', { digits: 2 })}</p>
    <p><strong>Total Cable Weight:</strong> ${check.weightLbPerFt ? `${check.noWeight.length ? 'at least ' : ''}${measureHtml(check.weightLbPerFt, 'lb/ft', { digits: 2 })}` : 'not calculated'}${check.noWeight.length ? `. No weight for ${escapeHtml(check.noWeight.join(', '))}` : ''}</p>
    ${problems.map(problem => `<p class="warning">${escapeHtml(problem)}</p>`).join('')}
    ${wide ? `<p class="warning">Some cables have no room in the width of their compartment.${check.widerIn ? '' : ' Take a wider tray or fewer cables.'}</p>` : ''}
    ${high ? '<p class="warning">Some cables stand above the depth of their compartment. Take a deeper tray.</p>' : ''}`;
}
