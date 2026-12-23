/** The answer of the Ductbank page, a bar for each cable, the table behind it, and the scale of the heat map. */
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { checkDuctCables, describeDuctbank, overReason, usedText } from '../../analysis/answers/ductbankAnswer.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { barChartHtml } from '../components/resultViz.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { loadSourceNote } from './cableLoads.mjs';
import { scheduleDifferences } from './scheduleChanges.mjs';
import { drawingTemperature } from './unitDisplay.mjs';

const BARS = 10;
const inDrawing = celsius => drawingTemperature(celsius * 9 / 5 + 32, 0);
const amps = value => (value === null ? 'Not checked' : `${Math.round(value)} A`);

/** A cable under its limit in the quick estimate has not passed yet: the heat of the others can still take it over. */
const resultWords = (cable, withHeat) => (cable.share === null ? 'Not checked' : cable.over ? 'Over' : withHeat ? 'Pass' : 'Estimate');

const barsHtml = (cables, withHeat) => barChartHtml(cables.map(cable => ({
  label: cable.conduit ? `${cable.tag} in ${cable.conduit}` : cable.tag, value: cable.share === null ? null : Math.min(cable.share, 2) * 100, missing: cable.share === null, limit: 100,
  status: cable.over ? 'fail' : withHeat ? 'pass' : 'info', badgeLabel: resultWords(cable, withHeat),
  valueLabel: cable.share === null ? '' : `${amps(cable.load)} of ${amps(cable.allowed)}, ${usedText(cable)}`,
})), { max: 120, sort: 'none', ariaLabel: 'Load of each cable against what it may carry, tightest first' });

/** @param {any[]} cables checked cables, tightest first @param {any[]} details one entry of ampacityDetails() for each tag */
function tableHtml(cables, details, number, withHeat) {
  const rows = cables.map(cable => `<tr class="${cable.over ? 'over-limit-row' : ''}"><td>${escapeHtml(cable.tag)}</td><td>${escapeHtml(cable.conduit || '')}</td><td>${amps(cable.load)}</td><td>${amps(cable.allowed)}</td>`
    + `<td>${cable.allowed === null ? '' : amps(cable.allowed - cable.load)}</td><td>${cable.allowed === null ? 'Not checked' : resultWords(cable, withHeat)}</td><td>${amps(cable.screening ?? null)}</td><td>${cable.finite === null ? 'Press Thermal' : amps(cable.finite)}</td></tr>`).join('');
  const terms = cables.map(cable => { const d = details.get(cable) || {}; return `<tr><td>${escapeHtml(cable.tag)}</td><td>${number(d.Rdc, 6)}</td><td>${number(d.Yc, 3)}</td><td>${number(d.deltaTd, 2)}</td><td>${number(d.Rcond, 3)}</td><td>${number(d.Rins, 3)}</td><td>${number(d.Rduct, 3)}</td><td>${number(d.Rsoil, 3)}</td><td>${number(d.Rca, 3)}</td><td>${number(d.rating, 0)}</td><td>${number(d.conductorFactor, 0)}</td></tr>`; }).join('');
  return `<div class="ampacity-container"><table class="db-table ampacity-table"><thead><tr><th>Cable</th><th>Conduit</th><th>Load</th><th>Allowed</th><th>Margin</th><th>Result</th><th>Quick estimate</th><th>With heat of the bank</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="field-hint">Allowed is the lower of the two estimates. Both are the current at the insulation’s limit when every load of the bank changes in the same proportion. A cable without a load is rated while the others keep theirs.</p>
    <details class="ductbank-subdetails"><summary>Thermal terms of each cable</summary><div class="ampacity-container"><table class="db-table ampacity-table"><thead><tr><th>Cable</th><th>Rdc (Ω/m)</th><th>Yc</th><th>ΔTd (°C)</th><th>Rcond</th><th>Rins</th><th>Rduct</th><th>Rsoil</th><th>Rca</th><th>Tc (°C)</th><th>Cond.</th></tr></thead><tbody>${terms}</tbody></table></div>
    <p class="field-hint">R are thermal resistances. Yc is the added skin effect, ΔTd the rise from dielectric loss, Tc the insulation’s limit and Cond. the current-carrying conductors in the conduit.</p></details>`;
}

let assumed = () => [];
/** @param {() => string[]} read names the starting values nobody entered */
export const setAssumedValues = read => { assumed = read; };

/**
 * Draws the answer, the bars and the table. @param {any[]} cables @param {Map<any, any>} terms the thermal terms of each of them
 * @param {(value: any, digits: number) => string} number @param {string} [warning] about cables that can't be rated
 */
export function showDuctbankResult(cables, terms, number, warning = '') {
  const answer = document.getElementById('ductbank-answer');
  const report = document.getElementById('ampacityReport');
  const checked = checkDuctCables(cables);
  const details = new Map(checked.map(cable => [cable, terms.get(cable.tag)]));
  const withHeat = cables.some(cable => cable.finite !== null);
  const described = describeDuctbank(checked, { withHeat, assumed: assumed(), loadNote: loadSourceNote(checked), temperature: inDrawing });
  if (answer) {
    answer.innerHTML = described ? '<div></div><div class="ductbank-bars"></div>' : '';
    if (described) {
      renderAnswer(answer.firstElementChild, buildAnswer(described));
      answer.lastElementChild.innerHTML = `<h3 class="study-chart__title">Load against what each cable may carry</h3>${barsHtml(checked.slice(0, BARS), withHeat)}${checked.length > BARS ? `<details><summary>Show the other ${checked.length - BARS} cables</summary>${barsHtml(checked.slice(BARS), withHeat)}</details>` : ''}`;
    }
  }
  report.innerHTML = (warning ? `<div class="message warning">${escapeHtml(warning)}</div>` : '') + (checked.length ? tableHtml(checked, details, number, withHeat) : '<div class="message warning">No cables found.</div>');
  return new Map(checked.map(cable => [cable.tag, cable]));
}

/** What the list of alerts says about a cable. */
export function overText(entry) {
  const [cable] = checkDuctCables([{ tag: entry.tag, load: entry.load, screening: Number.isFinite(entry.neher) ? entry.neher : null, finite: Number.isFinite(entry.finite) ? entry.finite : null, tempC: entry.conductorTemp, ratingC: entry.rating }]);
  return overReason(cable, { temperature: inDrawing });
}

/** The colors of the heat map in words, with the limit of the insulation on them. @param {{ minC: number, maxC: number, limitC: number, colors: number[][] }} heat */
export function showHeatScale({ minC, maxC, limitC, colors }) {
  const host = document.getElementById('heat-scale');
  if (!host) return;
  const at = ((limitC - minC) / Math.max(1e-9, maxC - minC)) * 100;
  const inside = at > 0 && at < 100;
  const stops = colors.map((color, index) => `rgb(${color.join(' ')}) ${(index / (colors.length - 1)) * 100}%`).join(', ');
  host.hidden = false;
  host.innerHTML = `<span>${inDrawing(minC)}</span><span class="heat-scale__bar" style="background:linear-gradient(90deg, ${stops})">${inside ? `<span class="heat-scale__limit" style="left:${at.toFixed(1)}%"></span>` : ''}</span><span>${inDrawing(maxC)}</span>
    <span class="heat-scale__words">${at >= 100 ? `Everything is cooler than the ${inDrawing(limitC)} the insulation allows.` : `The black line is the ${inDrawing(limitC)} the insulation allows. Anything to its right is too hot.`}</span>`;
}

/** Says when the schedules and the page's own copy differ. @param {{ page: any, route: any, update: () => void }} options */
export function showScheduleDifferences({ page, route, update }) {
  const host = document.getElementById('ductbank-schedule-changes');
  const lines = scheduleDifferences(page, route);
  if (!host) return;
  host.hidden = !lines.length;
  host.innerHTML = lines.length ? `<strong>This page and the project’s schedules differ.</strong><ul>${lines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul><p>This page keeps its own copy, and one side has changed since. Updating replaces the conduits and cables here.</p><button type="button" class="btn primary-btn">Update from the schedules</button>` : '';
  host.querySelector('button')?.addEventListener('click', () => { update(); host.hidden = true; });
}

/** Scale and place that show a whole drawing in its window. @returns {{ x: number, y: number, scale: number } | null} */
export function fitDrawing(wrapper, drawing) {
  const [room, high] = [wrapper.clientWidth, wrapper.clientHeight];
  const [width, height] = ['width', 'height'].map(name => Number.parseFloat(drawing.getAttribute(name)));
  if (!(room > 0) || !(high > 0) || !(width > 0) || !(height > 0)) return null;
  const scale = Math.min(1, room / width, high / height);
  return { scale, x: Math.max(0, (room - width * scale) / 2), y: 0 };
}
