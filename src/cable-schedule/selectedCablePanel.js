/** The cable of the row in use, beside the table on a wide window. It only reads: its buttons press the row's own. */
import { withUnit } from '../../analysis/answerModel.mjs';
import { chipText } from '../../analysis/cableChecks.mjs';
import { escapeText, statusBadgeHtml } from '../components/resultViz.mjs';

const FOLDED = 'cableSchedule.selectedFolded';
const key = value => String(value ?? '').trim().toLowerCase();
const said = value => escapeText(String(value ?? '').trim()) || '<span class="field-hint">not entered</span>';

/** @param {any} check */
function barHtml(check) {
  const digits = check.unit === '%' ? 2 : 1;
  return `<li><span>${escapeText(check.name)}</span><span>${withUnit(check.value, check.unit, digits)} of ${withUnit(check.limit, check.unit, check.unit === '%' ? undefined : 0)}</span>
    <span class="selected-cable__bar selected-cable__bar--${check.status}" aria-hidden="true"><i style="width:${Math.min(100, check.share * 100).toFixed(1)}%"></i></span></li>`;
}

/**
 * What the panel says of a cable.
 * @param {{ from: string, to: string, raceway: string, size: string, conductors: string, voltage: string }} row the row's own fields
 * @param {any} cable its checks (checkCables), or undefined where it isn't checked
 */
export function selectedCableHtml(row, cable) {
  const length = cable?.lengthFt ? `${withUnit(cable.lengthFt, 'ft')}${cable.assumedLength ? ' (assumed)' : ''}` : '';
  const facts = [['Size', row.size], ['Conductors', row.conductors], ['Voltage', row.voltage && `${row.voltage} V`], ['Raceway', row.raceway]];
  const status = cable && (cable.power || cable.checks.length) ? statusBadgeHtml(cable.status, cable.status === 'na' ? chipText(cable) : undefined) : statusBadgeHtml('na', 'Not checked');
  return `<p class="selected-cable__status">${status}</p>
    <ol class="selected-cable__run"><li><span class="field-hint">From</span> ${said(row.from)}</li><li class="selected-cable__length">${length || 'No length'}</li><li><span class="field-hint">To</span> ${said(row.to)}</li></ol>
    ${cable?.checks.length ? `<ul class="selected-cable__checks">${cable.checks.map(barHtml).join('')}</ul>` : ''}
    <dl class="sleek-rows">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${said(value)}</dd></div>`).join('')}</dl>`;
}

/** @param {HTMLElement} row @param {string} name */
const field = (row, name) => /** @type {HTMLInputElement | null} */ (row.querySelector(`[name="${name}"]`))?.value || '';

/**
 * @param {HTMLElement} body the rows of the schedule
 * @returns {(checked: any[]) => void} call with the checks whenever they change
 */
export function mountSelectedCable(body) {
  const panel = document.getElementById('selected-cable');
  const name = document.getElementById('selected-cable-name');
  const view = document.getElementById('selected-cable-view');
  const fold = document.getElementById('selected-cable-fold');
  if (!panel || !name || !view || !fold) return () => {};
  /** @type {any[]} */ let cables = [];
  /** @type {HTMLElement | null} */ let row = null;

  const draw = () => {
    if (!row?.isConnected) row = body.querySelector('tr[data-row-id]:not([hidden])');
    body.querySelectorAll('tr.is-selected-cable').forEach(other => other !== row && other.classList.remove('is-selected-cable'));
    panel.hidden = !row;
    if (!row) return;
    row.classList.add('is-selected-cable');
    const tag = field(row, 'tag');
    name.textContent = tag || 'No tag yet';
    const raceway = (row.querySelector('.raceway-summary')?.textContent || '').trim();
    view.innerHTML = selectedCableHtml({
      from: field(row, 'from_tag'), to: field(row, 'to_tag'), size: field(row, 'conductor_size'), conductors: field(row, 'conductors'), voltage: field(row, 'operating_voltage'),
      raceway: /^(select|none|choose)/i.test(raceway) ? '' : raceway,
    }, cables.find(cable => key(cable.tag) === key(tag)));
    const linked = document.getElementById('selected-cable-show');
    if (linked) linked.hidden = !row.querySelector('.cross-probe-link');
  };
  const setFolded = (/** @type {boolean} */ folded) => {
    panel.classList.toggle('is-folded', folded);
    fold.setAttribute('aria-expanded', String(!folded));
    fold.setAttribute('aria-label', folded ? 'Show the selected cable' : 'Hide the selected cable');
    try { localStorage.setItem(FOLDED, String(folded)); } catch { /* it opens next time */ }
  };
  let folded = false;
  try { folded = localStorage.getItem(FOLDED) === 'true'; } catch { /* no storage: open */ }
  setFolded(folded);
  fold.addEventListener('click', () => setFolded(!panel.classList.contains('is-folded')));
  const choose = (/** @type {Event} */ event) => {
    const next = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (event.target).closest?.('tr'));
    if (next && next !== row && body.contains(next)) { row = next; draw(); }
  };
  body.addEventListener('focusin', choose);
  body.addEventListener('click', choose);
  document.getElementById('selected-cable-edit')?.addEventListener('click', () => /** @type {HTMLElement | null} */ (row?.querySelector('.viewBtn'))?.click());
  document.getElementById('selected-cable-show')?.addEventListener('click', () => /** @type {HTMLElement | null} */ (row?.querySelector('.cross-probe-link'))?.click());
  return checked => { cables = checked; draw(); };
}
