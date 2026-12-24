/** The answer, the bars of the worst cables and a chip on each row of the Cable Schedule. It only reads the schedule. */
import * as dataStore from '../../dataStore.mjs';
import { buildAnswer, withUnit } from '../../analysis/answerModel.mjs';
import { byNeed, cableInWords, checkCables, chipText, describeCableChecks } from '../../analysis/cableChecks.mjs';
import { voltageDropLimits } from '../../analysis/designLimits.mjs';
import { savedLoadFlow } from '../../analysis/savedStudyValues.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { escapeText, statusBadgeHtml } from '../components/resultViz.mjs';
import { collectRacewayOptions } from './optionModel.js';
import { mountSelectedCable } from './selectedCablePanel.js';

const FIRST_SHOWN = 8;
/** Above this many cables a check of all of them waits for a click, so that typing stays quick. */
const MOST_LIVE = 1500;
const key = value => String(value ?? '').trim().toLowerCase();

function readChecks() {
  const raceways = { trays: dataStore.getTrays(), conduits: dataStore.getConduits(), ductbanks: dataStore.getDuctbanks() };
  const { result: loadFlow, reason } = savedLoadFlow(dataStore.getStudies(), { loadFlow: dataStore.getStudyAssessment('loadFlow') });
  const checked = checkCables(dataStore.getCables(), {
    loads: dataStore.getLoads(), equipment: dataStore.getEquipment(), loadFlow, limits: voltageDropLimits(dataStore.getDesignBasis()),
    conduitIds: collectRacewayOptions({ conduits: raceways.conduits, ductbanks: raceways.ductbanks }), raceways,
  });
  return { checked, noLoadFlow: reason };
}

function barHtml(check, name) {
  if (!check) return `<span class="cable-check__bar cable-check__bar--none">${name}: not checked</span>`;
  const digits = check.unit === '%' ? 2 : 1;
  return `<span class="cable-check__bar viz-bar--${check.status}"><span class="cable-check__track" aria-hidden="true"><span class="viz-bar__fill" style="width:${Math.min(100, check.share * 80).toFixed(1)}%"></span><span class="cable-check__limit"></span></span>
    <span class="cable-check__value">${escapeText(check.name)} ${withUnit(check.value, check.unit, digits)}, limit ${withUnit(check.limit, check.unit, check.unit === '%' ? undefined : 0)}</span></span>`;
}

function rowHtml(cable) {
  const [load] = cable.checks.filter(check => check.name === 'Load');
  // The same kind of drop on every row, and the one with the feeder where that is the worst.
  const drop = cable.worst && cable.worst.name !== 'Load' ? cable.worst : cable.checks.find(check => check.name === 'Voltage drop');
  const facts = [cable.size || 'no size', cable.lengthFt ? `${withUnit(cable.lengthFt, 'ft')}${cable.assumedLength ? ' (assumed)' : ''}` : 'no length'].join(', ');
  return `<li class="cable-check"><button type="button" class="cable-check__tag" data-cable-row="${escapeText(cable.tag)}">${escapeText(cable.tag)}</button>
    <span class="cable-check__facts">${escapeText(facts)}</span>
    <span class="cable-check__status">${statusBadgeHtml(cable.status, cable.status === 'na' ? chipText(cable) : undefined)}</span>
    ${barHtml(load, 'Load')}${barHtml(drop, 'Voltage drop')}</li>`;
}

const rowsOf = body => [...body.querySelectorAll('tr')];
/** Why the schedule marks the size of a row, or ''. @param {any} row */
const sizeProblem = row => (row.querySelector('[name="conductor_size"]')?.classList.contains('sizing-violation') ? (row.querySelector('[name="sizing_warning"]')?.value || 'smaller than the sizing rules ask for').split('; selected cable')[0] : '');
const tagOf = row => key(row.querySelector('[name="tag"]')?.value);

/** The chip stands in the tag cell, which stays in view while the table scrolls. */
function drawChips(body, checked) {
  const byTag = new Map();
  checked.forEach(cable => { if (!byTag.has(key(cable.tag))) byTag.set(key(cable.tag), cable); });
  rowsOf(body).forEach(row => {
    const cell = row.querySelector('[name="tag"]')?.closest('td');
    if (!cell) return;
    let chip = cell.querySelector('.cable-chip');
    const cable = byTag.get(tagOf(row));
    if (!cable || (!cable.power && !cable.checks.length)) { chip?.remove(); return; }
    if (!chip) {
      chip = document.createElement('span');
      cell.append(chip);
    }
    const problem = sizeProblem(row);
    const text = [cable.size, cable.lengthFt ? withUnit(cable.lengthFt, 'ft') : '', chipText(cable), problem.replace(/ \(.*\)$/, '')].filter(Boolean).join(' · ');
    // Compared as written, because in metric the shown text differs.
    const title = `${cableInWords(cable)}${problem ? ` ${problem}.` : ''}`;
    if (chip.dataset.says === `${text} ${title}`) return;
    chip.dataset.says = `${text} ${title}`;
    chip.textContent = text;
    chip.className = `cable-chip cable-chip--${problem && cable.status !== 'fail' ? 'warn' : cable.status}`;
    chip.dataset.unitsText = 'ft';
    chip.title = title;
  });
}

export function mountCableChecks() {
  const answerHost = document.getElementById('cable-answer');
  const figure = document.getElementById('cable-checks');
  const list = document.getElementById('cable-checks-list');
  const more = document.getElementById('cable-checks-more');
  const body = document.querySelector('#cableScheduleTable tbody');
  if (!answerHost || !figure || !list || !more || !body) return;
  const showSelected = mountSelectedCable(body);
  const line = document.getElementById('cable-overview-line');
  // The line repeats the answer inside, so the page is told once: by the answer when it is open, by the line when it is closed.
  const fold = line?.closest('details');
  let said = null;
  const writeLine = () => {
    if (line) line.innerHTML = said && !fold?.open ? `${statusBadgeHtml(said.status, said.label)} <span>${escapeText(said.headline)}</span>` : 'Load, voltage drop and totals';
  };
  fold?.addEventListener('toggle', writeLine);
  const tell = answer => {
    said = answer;
    writeLine();
    renderAnswer(answerHost, answer, { onAction: () => { asked = true; refresh(); } });
  };
  let all = false;
  let asked = false;
  let checked = [];
  let timer = null;

  const draw = () => {
    const shown = byNeed(checked).filter(cable => cable.power || cable.checks.length);
    figure.hidden = !shown.length;
    list.innerHTML = (all ? shown : shown.slice(0, FIRST_SHOWN)).map(rowHtml).join('');
    more.hidden = shown.length <= FIRST_SHOWN;
    more.textContent = all ? 'Show the worst only' : `Show all ${shown.length}`;
  };
  const refresh = () => {
    const count = dataStore.getCables().length;
    if (count > MOST_LIVE && !asked) {
      tell(buildAnswer({ status: 'na', headline: `The ${count.toLocaleString('en-US')} cables haven’t been checked yet.`, meaning: 'A list this long is checked when you ask, so that typing stays quick.', next: [{ label: 'Check every cable', action: 'check' }] }));
      figure.hidden = true;
      showSelected([]);
      return;
    }
    asked = false;
    const read = readChecks();
    ({ checked } = read);
    const says = describeCableChecks(checked, rowsOf(body).map(row => ({ tag: row.querySelector('[name="tag"]')?.value || 'A row without a tag', text: sizeProblem(row) })).filter(({ text }) => text), read.noLoadFlow);
    tell(says ? buildAnswer(says) : null);
    draw();
    drawChips(body, checked);
    showSelected(checked);
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 500); };

  more.addEventListener('click', () => { all = !all; draw(); });
  list.addEventListener('click', event => {
    const wanted = event.target.closest?.('[data-cable-row]')?.dataset.cableRow;
    if (!wanted) return;
    const field = rowsOf(body).find(row => tagOf(row) === key(wanted))?.querySelector('[name="tag"]');
    field?.scrollIntoView?.({ block: 'center' });
    field?.focus();
  });
  refresh();
  document.addEventListener('change', later);
  [dataStore.STORAGE_KEYS?.cables, dataStore.STORAGE_KEYS?.loads, dataStore.STORAGE_KEYS?.conduits, dataStore.STORAGE_KEYS?.designBasis].filter(Boolean).forEach(name => dataStore.on(name, later));
  // Rows are drawn again after a filter, an import or an undo.
  if (typeof MutationObserver !== 'undefined') new MutationObserver(() => { if (checked.length) drawChips(body, checked); showSelected(checked); }).observe(body, { childList: true });
}
