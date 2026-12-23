/** What Clash Detection says, its table with a place and a link for each row, and the list as a file. */
import { countOf, withUnit } from '../../analysis/answerModel.mjs';
import { ASSUMED_DEPTH_IN, ASSUMED_WIDTH_IN, CLASH_SEVERITY } from '../../analysis/clashDetect.mjs';
import { csvCell } from '../../utils/csv.mjs';
import { highlightQuery } from '../components/crossHighlight.mjs';
import { escapeHtml as esc } from '../htmlSafety.mjs';
import { measureHtml } from '../units/unitLayer.mjs';

const isHard = clash => clash.severity === CLASH_SEVERITY.HARD;
const inches = feet => withUnit(Number((Math.abs(feet) * 12).toFixed(2)), 'in');
/** Worst first: the deepest clash, then the smallest gap. */
export const worstFirst = clashes => [...clashes].sort((a, b) => a.minGapFt - b.minGapFt);

/** @param {any} report from detectClashes() @param {{ clearanceIn: number, pair?: boolean }} options `pair` for two typed trays */
export function describeClashes(report, { clearanceIn, pair = false }) {
  const { stats } = report;
  const [worst] = worstFirst(report.clashes);
  const { hardClashes: hard, softClashes: soft, pairs, notChecked, assumedSize } = stats;
  const needed = withUnit(clearanceIn, 'in');
  const names = list => `${list.slice(0, 5).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
  if (!pairs) {
    return { status: 'na', headline: 'Nothing was compared.', meaning: 'It takes two trays with a start and an end point in the Raceway Schedule.', next: [{ label: 'Open the Raceway Schedule', href: 'racewayschedule.html' }, { label: 'Check two trays by hand', action: 'pair' }] };
  }
  const headline = hard && pair ? `The trays run into each other by ${inches(worst.minGapFt)}.`
    : soft && pair ? `The trays are ${inches(worst.minGapFt)} apart, and ${needed} is wanted.`
      : pair ? `The trays are clear of each other by ${needed} or more.`
        : hard ? `${countOf(hard, 'pairs')} of trays run${hard === 1 ? 's' : ''} into each other${soft ? `, and ${soft} more ${soft === 1 ? 'is' : 'are'} closer than ${needed}` : ''}.`
          : soft ? `${countOf(soft, 'pairs')} of trays ${soft === 1 ? 'is' : 'are'} closer than ${needed}.` : `No tray is closer than ${needed} to another.`;
  return {
    status: hard ? 'fail' : soft ? 'warn' : 'pass',
    label: hard ? 'Trays clash' : soft ? 'Too little room' : 'Clear',
    headline,
    measures: worst ? [{ label: isHard(worst) ? 'Deepest overlap' : 'Smallest gap', value: Number((Math.abs(worst.minGapFt) * 12).toFixed(2)), unit: 'in', ...(isHard(worst) ? { status: /** @type {'fail'} */ ('fail') } : { min: clearanceIn, limitName: 'wanted', status: /** @type {'warn'} */ ('warn') }), item: pair ? '' : `${worst.trayA} and ${worst.trayB}` }] : [],
    worst: worst && !pair ? { item: `${worst.trayA} and ${worst.trayB}`, text: isHard(worst) ? `overlap by ${inches(worst.minGapFt)}` : `${inches(worst.minGapFt)} apart` } : null,
    coverage: pair ? null : {
      done: stats.totalTrays - notChecked.length, total: stats.totalTrays, unit: 'trays',
      missed: notChecked.map(label => ({ label, reason: 'no start and end point' })),
    },
    meaning: hard ? 'Two trays can’t have the same space. Move one of them, or end both at the crossing if a cross fitting is meant.'
      : soft ? 'The trays fit, but there is little room to pull cables or work on them.' : 'Only trays are compared, not steel, pipe or ducts.',
    notes: [assumedSize.length && !pair ? `Assumed ${ASSUMED_WIDTH_IN} in wide or ${ASSUMED_DEPTH_IN} in deep where the schedule has no size: ${names(assumedSize.map(item => item.tray))}.` : ''],
    next: worst && !pair ? [{ label: `Show ${worst.trayA} and ${worst.trayB} in the Raceway Schedule`, href: `racewayschedule.html?${highlightQuery([worst.trayA, worst.trayB], 'Clash Detection')}` }] : [],
  };
}

/** @param {any[]} clashes in the order of their numbers @param {any} stats */
export function clashTableHtml(clashes, stats) {
  if (!clashes.length) return '';
  const assumed = new Map(stats.assumedSize.map(item => [item.tray, item.missing]));
  const tray = name => `<a href="racewayschedule.html?${esc(highlightQuery([name], 'Clash Detection'))}">${esc(name)}</a>${assumed.has(name) ? `<br><span class="field-hint">${esc(assumed.get(name))} assumed</span>` : ''}`;
  const rows = clashes.map((clash, index) => `<tr>
      <th scope="row">${index + 1}</th>
      <td>${tray(clash.trayA)}</td>
      <td>${tray(clash.trayB)}</td>
      <td><span class="viz-badge ${isHard(clash) ? 'fail' : 'warn'}">${isHard(clash) ? 'Hard clash' : 'Too close'}</span></td>
      <td>${measureHtml(Math.abs(clash.minGapFt) * 12, 'in', { digits: 2 })} ${isHard(clash) ? 'overlap' : 'gap'}</td>
      ${clash.at.map(value => `<td>${measureHtml(value, 'ft', { digits: 1 })}</td>`).join('')}
    </tr>`).join('');
  return `<h2>The places</h2>
    <div class="table-scroll-x" tabindex="0" role="region" aria-label="Clash details">
    <table class="results-table" aria-label="Clash details">
      <thead><tr><th scope="col">No.</th><th scope="col">Tray A</th><th scope="col">Tray B</th><th scope="col">Type</th><th scope="col">Gap or overlap</th><th scope="col">X</th><th scope="col">Y</th><th scope="col">Z</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

export function clashSummaryHtml(stats, clearanceIn) {
  return `<p><strong>Trays:</strong> ${stats.totalTrays} · <strong>Pairs checked:</strong> ${stats.pairs} · <strong>Joined pairs:</strong> ${stats.joints} · <strong>Hard clashes:</strong> ${stats.hardClashes}
    · <strong>Closer than ${measureHtml(clearanceIn, 'in')}:</strong> ${stats.softClashes}</p>
    ${stats.notChecked.length ? `<p class="field-hint">Not checked, because the Raceway Schedule gives no start and end point: ${esc(stats.notChecked.join(', '))}.</p>` : ''}`;
}

/** The list to pass on, in feet and inches, with when it was made. @param {any[]} clashes @param {any} stats @param {number} clearanceIn @param {Date} when */
export function clashCsv(clashes, stats, clearanceIn, when) {
  const assumed = new Set(stats.assumedSize.map(item => item.tray));
  const rows = [
    ['Clash Detection', when.toLocaleString()], ['Minimum clearance (in)', clearanceIn], ['Trays', stats.totalTrays], ['Not checked', stats.notChecked.join(', ')], [],
    ['No.', 'Tray A', 'Tray B', 'Type', 'Gap (in), overlap is negative', 'X (ft)', 'Y (ft)', 'Z (ft)', 'Size assumed for'],
    ...clashes.map((clash, index) => [index + 1, clash.trayA, clash.trayB, isHard(clash) ? 'Hard clash' : 'Too close', Number((clash.minGapFt * 12).toFixed(2)), ...clash.at, [clash.trayA, clash.trayB].filter(name => assumed.has(name)).join(', ')]),
  ];
  return rows.map(row => row.map(csvCell).join(',')).join('\n');
}
