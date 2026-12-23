/** The results of Cable Fault Bracing as HTML, text and CSV. Everything is written in SI units; the page's units follow the setting (src/units/unitLayer.mjs). */
import { FLAT_OUTER_FORCE_RATIO } from '../../analysis/cableFaultBracing.mjs';
import { barChartHtml } from '../components/resultViz.mjs';
import { escapeHtml as esc } from '../htmlSafety.mjs';
import { csvRow, guardSpreadsheetText } from '../../utils/csv.mjs';
import { formatMeasure } from '../units/unitLayer.mjs';

/** One cable: every number behind the answer, and how it was worked out. */
export function singleDetailsHtml(r, p) {
  const three = p.sysType === 'three-phase';
  const factor = three ? '√3' : '2';
  return `
    <section class="result-card" aria-label="Fault bracing results">
      <h3>The numbers</h3>
      <table class="result-table" aria-label="Fault bracing results"><tbody>
        <tr><th scope="row">Peak factor κ</th><td>${r.peakFactor.toFixed(4)}</td></tr>
        <tr><th scope="row">Peak fault current i<sub>peak</sub></th><td><strong>${r.iPeak_kA.toFixed(3)} kA</strong></td></tr>
        <tr><th scope="row">Cable spacing (d)</th><td>${p.spacing.toFixed(1)} mm</td></tr>
        <tr><th scope="row">Electromagnetic force</th><td>${r.forcePerMeter_Nm.toFixed(1)} N/m</td></tr>
        ${three && p.arrg === 'flat' ? `<tr><th scope="row">Force on the two outer cables</th><td>${(r.forcePerMeter_Nm * FLAT_OUTER_FORCE_RATIO).toFixed(1)} N/m</td></tr>` : ''}
        <tr><th scope="row">Load on each cleat (T = F × L)</th><td>${r.cleatLoad_kN.toFixed(3)} kN</td></tr>
        <tr><th scope="row">Strength needed (T × safety factor ${r.safetyFactor})</th><td><strong>${r.requiredStrength_kN.toFixed(2)} kN</strong></td></tr>
        ${p.userRating ? `<tr><th scope="row">Cleat rating</th><td>${p.userRating.toFixed(2)} kN</td></tr>` : ''}
      </tbody></table>
      <div class="result-actions"><button type="button" class="btn" data-copy-single-result>Copy summary</button></div>
      <details class="method-note" data-units-skip>
        <summary>How this was calculated</summary>
        <p data-units-only="imperial">Worked in SI units, as IEC 61914 is written.</p>
        <p>IEC 60909-0 §4.3.1.1 peak factor:</p>
        <pre>κ = 1.02 + 0.98 × e^(−3/${p.xr.toFixed(1)}) = ${r.peakFactor.toFixed(4)}</pre>
        <p>Peak fault current:</p>
        <pre>i_peak = κ × √2 × ${p.iSc.toFixed(1)} kA = ${r.iPeak_kA.toFixed(3)} kA</pre>
        <p>Electromagnetic force per unit length:</p>
        <pre>F = ${factor}×10⁻⁷ × (${(r.iPeak_kA * 1000).toFixed(0)} A)² / ${p.spacing.toFixed(1)} mm
  = ${r.forcePerMeter_Nm.toFixed(1)} N/m</pre>
        <p>Load on each cleat:</p>
        <pre>T = ${r.forcePerMeter_Nm.toFixed(1)} N/m × ${(p.cleatSpan / 1000).toFixed(3)} m
  = ${r.cleatLoad_N.toFixed(0)} N (${r.cleatLoad_kN.toFixed(3)} kN)</pre>
        <p>Rated strength needed (IEC 61914, safety factor ${r.safetyFactor}):</p>
        <pre>T_req = ${r.cleatLoad_kN.toFixed(3)} kN × ${r.safetyFactor} = ${r.requiredStrength_kN.toFixed(2)} kN</pre>
      </details>
    </section>`;
}

const statusOf = row => (!row.result ? 'na' : row.used === null ? 'info' : row.used > 1 ? 'fail' : row.faultSource === 'Typed above' || row.spacing.quality === 'assumed' ? 'warn' : 'pass');
const STATUS_WORDS = { na: 'Not checked', info: 'No rating to check', fail: 'Fail', warn: 'Holds, values assumed', pass: 'Pass' };
const STATUS_CLASS = { na: 'result-na', info: 'result-na', fail: 'result-fail', warn: 'result-warn', pass: 'result-ok' };

/** Every cable: bars against the rating, then the table. */
export function scheduleDetailsHtml(rows, { rating_kN, cleatSpan, sf }) {
  const bars = barChartHtml(rows.map(row => (row.result ? {
    label: row.tag, value: row.result.requiredStrength_kN, limit: rating_kN ?? undefined, status: statusOf(row), noBadge: !rating_kN, badgeLabel: STATUS_WORDS[statusOf(row)],
    valueLabel: `${row.result.requiredStrength_kN.toFixed(2)} kN${row.used === null ? '' : `, ${(row.used * 100).toFixed(0)}% of the rating`}`,
    note: `${Number(row.faultKA).toFixed(2)} kA from ${row.faultSource === 'Typed above' ? 'the box above' : row.faultSource}`,
  } : { label: row.tag, value: null, missing: true, note: row.reason })), { ariaLabel: 'Cleat strength each cable needs, highest first' });
  const tableRows = rows.map(row => `<tr>
      <td>${esc(row.tag)}</td><td>${esc(row.size || '-')}</td><td>${esc(row.conductors)}</td>
      <td>${row.faultKA === null ? '-' : Number(row.faultKA).toFixed(2)}</td><td>${row.xrRatio === null ? '-' : Number(row.xrRatio).toFixed(1)}</td><td>${esc(row.faultSource || '-')}</td>
      <td>${row.spacing.mm.toFixed(1)}</td><td>${esc(row.spacing.source)}</td>
      <td>${row.result ? row.result.forcePerMeter_Nm.toFixed(1) : '-'}</td><td>${row.result ? row.result.cleatLoad_kN.toFixed(3) : '-'}</td>
      <td>${row.result ? row.result.requiredStrength_kN.toFixed(2) : '-'}</td>
      ${rating_kN ? `<td>${row.used === null ? '-' : `${(row.used * 100).toFixed(0)}%`}</td>` : ''}
      <td class="status-badge ${STATUS_CLASS[statusOf(row)]}">${esc(row.reason || STATUS_WORDS[statusOf(row)])}</td></tr>`).join('');
  return `
    <section class="tray-bars"><h3>Cleat strength each cable needs</h3>${bars}</section>
    <div class="result-actions">
      <button type="button" class="btn" data-copy-schedule-results>Copy summary</button>
      <button type="button" class="btn" data-export-schedule-csv>Export CSV</button>
    </div>
    <table class="result-table schedule-result-table" aria-label="Cable fault bracing results">
      <thead><tr>
        <th scope="col">Cable Tag</th><th scope="col">Size</th><th scope="col">Conductors</th><th scope="col">Fault current (kA)</th><th scope="col">X/R</th><th scope="col">Fault from</th>
        <th scope="col" data-base-unit="mm">Spacing (mm)</th><th scope="col">Spacing from</th><th scope="col" data-base-unit="N/m">Force (N/m)</th>
        <th scope="col" data-base-unit="kN&gt;lbf">Load on a cleat (kN)</th><th scope="col" data-base-unit="kN&gt;lbf">Strength needed (kN)</th>${rating_kN ? '<th scope="col">Rating used</th>' : ''}<th scope="col">Result</th>
      </tr></thead>
      <tbody>${tableRows}</tbody>
    </table>
    <p class="method-note">Cleats every ${cleatSpan.toFixed(0)} mm, safety factor ${sf}. Each cable takes the highest fault current of the bus it is fed from. Forces per IEC 60909-0:2016 and Ampere's force law, strength per IEC 61914.</p>`;
}

const length = value => formatMeasure(value, 'mm', { digits: 1 });
const strength = value => formatMeasure(value, 'kN', { digits: 2, other: 'lbf' });

/** @param {any} result @param {any} p */
export const singleSummary = (result, p) => [
  'Cable Fault Bracing Summary',
  `Fault current: ${p.iSc.toFixed(1)} kA RMS`,
  `X/R ratio: ${p.xr.toFixed(1)}`,
  `Peak factor: ${result.peakFactor.toFixed(4)}`,
  `Peak fault current: ${result.iPeak_kA.toFixed(3)} kA`,
  `System: ${p.sysType === 'three-phase' ? `three-phase ${p.arrg}` : 'single-phase / DC'}`,
  `Cable spacing: ${length(p.spacing)}`,
  `Cleat interval: ${length(p.cleatSpan)}`,
  `Electromagnetic force: ${formatMeasure(result.forcePerMeter_Nm, 'N/m', { digits: 1 })}`,
  `Cleat load: ${strength(result.cleatLoad_kN)}`,
  `Required rated cleat strength: ${strength(result.requiredStrength_kN)} (SF ${result.safetyFactor})`,
  p.userRating ? `Known cleat rating: ${strength(p.userRating)} (${p.userRating >= result.requiredStrength_kN ? 'PASS' : 'FAIL'})` : 'Known cleat rating: not entered',
].join('\n');

/** @param {any[]} rows @param {any} p */
export function scheduleSummary(rows, p) {
  const done = rows.filter(row => row.result);
  return [
    'Cable Fault Bracing Schedule Summary',
    `Cleat interval: ${length(p.cleatSpan)}`,
    `Safety factor: ${p.sf}`,
    `Cleat rating: ${p.rating_kN ? strength(p.rating_kN) : 'not entered'}`,
    `Cables evaluated: ${done.length} of ${rows.length}`,
    `Fault current typed, not from Short Circuit: ${done.filter(row => row.faultSource === 'Typed above').length}`,
    `Spacing assumed at 50 mm: ${done.filter(row => row.spacing.quality === 'assumed').length}`,
    'Highest strengths needed:',
    ...(done.length ? done.slice(0, 5).map((row, index) => `${index + 1}. ${row.tag}: ${strength(row.result.requiredStrength_kN)} at ${Number(row.faultKA).toFixed(2)} kA`) : ['No cable could be evaluated.']),
  ].join('\n');
}

/** SI units, named in each heading. @param {any[]} rows @param {number | null} rating_kN */
export function scheduleCsv(rows, rating_kN) {
  return [
    ['Cable Tag', 'Size', 'Conductors', 'Fault Current kA', 'X/R', 'Fault Current From', 'Spacing mm', 'Spacing From', 'Force N/m', 'Force lbf/ft', 'Cleat Load kN', 'Required Strength kN', 'Cleat Rating kN', 'Rating Used %', 'Status'],
    ...rows.map(row => [
      guardSpreadsheetText(row.tag), guardSpreadsheetText(row.size), row.conductors, row.faultKA ?? '', row.xrRatio ?? '', row.faultSource, row.spacing.mm.toFixed(1), row.spacing.source,
      row.result?.forcePerMeter_Nm.toFixed(1) ?? '', row.result?.forcePerMeter_lbfFt.toFixed(1) ?? '', row.result?.cleatLoad_kN.toFixed(3) ?? '', row.result?.requiredStrength_kN.toFixed(2) ?? '',
      rating_kN ?? '', row.used === null ? '' : (row.used * 100).toFixed(0), row.reason || STATUS_WORDS[statusOf(row)],
    ]),
  ].map(row => csvRow(row)).join('\n');
}
