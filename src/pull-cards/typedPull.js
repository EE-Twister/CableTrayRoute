/** One pull typed on the page: runs and bends, the cable, and its limits. The same calculation as for a routed pull. Nothing is kept. */
import { getCables } from '../../dataStore.mjs';
import { nothingChecked } from '../../analysis/answerModel.mjs';
import { describeTypedPull } from '../../analysis/answers/pullAnswers.mjs';
import { typedPullCard, typedPullProblems, USUAL_BEND_RADIUS_FT } from '../../analysis/pullProfile.mjs';
import { normalizePullCable } from '../../analysis/pullCards.mjs';
import { defaultValue, typedValue } from '../../analysis/valueRecord.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { clearFieldMessage, showFieldMessage } from '../components/fieldMessage.js';
import { showValueSource } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { mountViewSwitch } from '../quick-network/viewSwitch.js';
import { addTypedCables } from '../quick-table/addToSchedule.js';
import { mountQuickTable } from '../quick-table/quickTable.js';
import { onUnitsChange } from '../units/unitLayer.mjs';
import { tensionChart } from './tensionChart.mjs';

const FIELDS = [
  { key: 'tag', label: 'Cable', text: true, hint: 'Optional. Needed to add it to the Cable Schedule.' },
  { key: 'weight', label: 'Weight of one cable', unit: 'lb/ft', hint: 'From the cable maker.' },
  { key: 'diameter', label: 'Outside diameter', unit: 'in', optional: true, hint: 'For the jam check and for two or three cables.' },
  { key: 'count', label: 'Cables pulled together', start: '1', step: '1', min: 1 },
  { key: 'conduitId', label: 'Conduit inside diameter', unit: 'in', optional: true },
  { key: 'friction', label: 'Friction coefficient', start: '0.35', hint: 'Between the cable and the conduit, with the lubricant used.' },
  { key: 'reelTension', label: 'Tension off the reel', unit: 'lbf', optional: true, hint: 'Blank is taken as 0.' },
  { key: 'maxTension', label: 'Highest tension allowed', unit: 'lbf', optional: true, hint: 'From the cable maker, for the way it is gripped. It is compared with the tension of all the cables together.' },
  { key: 'maxSidewall', label: 'Highest sidewall pressure allowed', unit: 'lbf/ft', optional: true, hint: 'From the cable maker, for one cable. Don’t use a higher limit printed for two or more.' },
];
export const PULL_COLUMNS = [
  { key: 'length', label: 'Straight run', kind: 'number', unit: 'ft', baseUnit: 'ft', names: ['Length', 'Run'] },
  { key: 'rise', label: 'Rises by', kind: 'number', unit: 'ft', baseUnit: 'ft', names: ['Rise'], signed: true },
  { key: 'bendDeg', label: 'Then a bend of', kind: 'number', unit: '°', names: ['Bend', 'Angle', 'Bend angle', 'Degrees'] },
  { key: 'radius', label: 'Bend radius', kind: 'number', unit: 'ft', baseUnit: 'ft', names: ['Radius'] },
];
// Three 1/C 500 kcmil copper in 4 in conduit: round figures, to be typed over.
const EXAMPLE = { weight: '1.9', diameter: '1.05', count: '3', conduitId: '4.03', friction: '0.35', maxTension: '1000', maxSidewall: '500' };
const EXAMPLE_RUNS = [{ length: '120', bendDeg: '90', radius: '3' }, { length: '60', bendDeg: '45', radius: '3' }, { length: '50' }];

const fieldId = key => `tp-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;

function fieldHtml(field) {
  const id = fieldId(field.key);
  return `<div class="quick-field" data-quick-field="${field.key}"><label for="${id}">${escapeHtml(field.label)}${field.unit ? ` (${escapeHtml(field.unit)})` : ''}</label>
    <input id="${id}" type="${field.text ? 'text' : 'number'}"${field.text ? ' autocomplete="off"' : ` inputmode="decimal" min="${field.min ?? 0}" step="${field.step || 'any'}"`}${field.unit ? ` data-base-unit="${field.unit}"` : ''}${field.optional ? ' placeholder="Optional"' : ''} value="${field.start || ''}"${field.hint ? ` aria-describedby="${id}-hint"` : ''}>
    ${field.hint ? `<span class="field-hint" id="${id}-hint">${escapeHtml(field.hint)}</span>` : ''}</div>`;
}

/** @param {{ host: any, startTyped: boolean }} options */
export function mountTypedPull({ host, startTyped }) {
  if (!host) return null;
  const known = getCables().map(cable => ({ tag: cable.tag || cable.cable_tag || cable.id, ...normalizePullCable(cable) })).filter(cable => cable.tag && (cable.weight || cable.diameter));
  host.innerHTML = `<div class="quick-head"><p class="quick-head__label"><strong>One pull, typed.</strong> Not saved, and not part of the project’s pull plan.</p>
      <div class="quick-head__actions"><button type="button" class="btn" id="tp-example-btn">Fill in an example</button><button type="button" class="btn" id="tp-clear-btn">Clear</button><button type="button" class="btn" id="tp-schedule-btn" disabled>Add to the Cable Schedule</button></div></div>
    <div class="quick-layout">
      <div class="quick-form">
        <fieldset><legend>The way, from the start to the far end</legend>
          <div id="typed-runs"></div></fieldset>
        <fieldset><legend>Cable and conduit</legend>
          ${known.length ? `<div class="quick-field quick-field--wide"><label for="tp-from-schedule">Take weight and diameter from the Cable Schedule</label><select id="tp-from-schedule"><option value="">Choose a cable</option>${known.map((cable, index) => `<option value="${index}">${escapeHtml(cable.tag)}</option>`).join('')}</select></div>` : ''}
          <div class="quick-fields">${FIELDS.map(fieldHtml).join('')}
            <div class="quick-field"><label for="tp-direction">Pull</label><select id="tp-direction"><option value="auto">From the better end</option><option value="forward">From the start to the far end</option><option value="reverse">From the far end to the start</option></select></div></div></fieldset>
      </div>
      <div class="quick-layout__picture" id="tp-chart"></div>
      <div class="quick-layout__result" role="region" aria-label="Result of the typed pull">
        <div id="tp-answer" data-units-text="lbf/ft lbf"></div>
        <div id="tp-detail" hidden></div>
        <p id="tp-message" role="status"></p>
      </div>
    </div>`;
  mountViewSwitch({ host, startQuick: startTyped });
  const find = id => host.querySelector(`#${id}`);
  const field = key => find(fieldId(key));
  const touched = new Set();
  let chart = null;
  const read = () => ({ ...Object.fromEntries(FIELDS.map(({ key, text }) => { const raw = String(field(key).value ?? '').trim(); return [key, text ? raw : raw === '' ? null : Number(raw)]; })), direction: find('tp-direction').value });

  function update(all = false) {
    const input = read();
    const runs = table.rows();
    const problems = typedPullProblems(input, runs);
    table.clearMessages();
    FIELDS.forEach(({ key }) => {
      const problem = problems.find(item => item.field === key && item.row === undefined);
      const said = problem && (all || (touched.has(key) && field(key).value !== '')) ? problem.message : '';
      if (said) showFieldMessage(field(key), said); else clearFieldMessage(field(key));
    });
    problems.filter(problem => problem.row !== undefined).forEach(problem => table.say(problem.row, problem.field, problem.message));
    showValueSource(field('friction'), input.friction === 0.35 && !touched.has('friction') ? defaultValue(0.35, '', 'Common for lubricated cable in PVC conduit. Use the figure of the lubricant maker.') : typedValue(input.friction, ''));
    find('tp-schedule-btn').disabled = !input.tag;
    chart?.destroy();
    chart = null;
    find('tp-detail').hidden = Boolean(problems.length);
    find('tp-chart').hidden = Boolean(problems.length);
    if (problems.length) {
      const started = runs.length && input.weight !== null;
      renderAnswer(find('tp-answer'), nothingChecked(started ? problems[0].row ? `Row ${problems[0].row}: ${problems[0].message}` : problems[0].message : 'Type the runs and bends and the weight of the cable, and the tension shows here.'), { heading: 'h3' });
      return;
    }
    const card = typedPullCard(input, runs);
    renderAnswer(find('tp-answer'), describeTypedPull(card), { heading: 'h3' });
    const model = tensionChart(card);
    if (model) chart = mountChart(find('tp-chart'), model, { heading: 'h3' });
    const { forward, reverse } = card.direction_comparison;
    const row = (name, result, used) => `<tr${used ? ' class="is-chosen"' : ''}><th scope="row">${name}${used ? ' (shown)' : ''}</th><td class="num">${Math.round(result.max_tension_lbs).toLocaleString('en-US')}</td><td class="num">${Math.round(result.max_sidewall_pressure).toLocaleString('en-US')}</td></tr>`;
    find('tp-detail').innerHTML = `${forward && reverse ? `<div class="table-scroll-x"><table class="results-table quick-table"><caption>From each end</caption><thead><tr><th scope="col">Pull</th><th scope="col" class="num" data-base-unit="lbf">Highest tension (lbf)</th><th scope="col" class="num" data-base-unit="lbf/ft">Highest sidewall pressure (lbf/ft)</th></tr></thead><tbody>
      ${row('From the start', forward, card.pull_direction !== 'reverse')}${row('From the far end', reverse, card.pull_direction === 'reverse')}</tbody></table></div>` : ''}
      <details class="quick-basis"><summary>How it is worked out</summary><ul>
        <li>A straight run adds weight × friction × length. A bend multiplies the tension by e to the power friction × angle.</li>
        <li>${escapeHtml(card.sidewall_share?.note || '')}</li>
        <li>${escapeHtml(card.weight_correction?.note || '')}</li>
        <li data-units-text="ft">A bend with no radius is taken as ${USUAL_BEND_RADIUS_FT} ft.</li>
        <li>Jam check: ${escapeHtml(card.jam_check?.message || 'none')}</li></ul></details>`;
  }

  const table = mountQuickTable({ host: find('typed-runs'), id: 'tp-run', name: 'Runs and bends', columns: PULL_COLUMNS, hint: 'One line for each straight run and the bend after it. Leave the bend empty for the last run. A run that goes down rises by a number below 0.', onChange: () => update() });
  let timer = 0;
  host.querySelectorAll('.quick-fields input, .quick-fields select').forEach(control => ['input', 'change'].forEach(type => control.addEventListener(type, () => {
    touched.add(control.closest('[data-quick-field]')?.dataset.quickField);
    clearTimeout(timer);
    timer = setTimeout(() => update(), 120);
  })));
  const write = values => FIELDS.forEach(({ key, start = '' }) => { field(key).value = values[key] ?? start; });
  find('tp-example-btn').addEventListener('click', () => { touched.clear(); write(EXAMPLE); table.setRows(EXAMPLE_RUNS); });
  find('tp-clear-btn').addEventListener('click', () => { touched.clear(); write({}); find('tp-message').textContent = ''; table.setRows([]); });
  find('tp-from-schedule')?.addEventListener('change', event => {
    const cable = known[Number(event.target.value)];
    if (event.target.value === '' || !cable) return;
    write({ ...read(), tag: cable.tag, weight: cable.weight ?? '', diameter: cable.diameter ?? '', maxTension: cable.allowable_tension_lbf ?? '', maxSidewall: cable.allowable_sidewall_pressure_lbf_ft ?? '' });
    update();
  });
  find('tp-schedule-btn').addEventListener('click', async () => {
    const input = read();
    const card = typedPullProblems(input, table.rows()).length ? null : typedPullCard(input, table.rows());
    const message = await addTypedCables([{ tag: input.tag, length: card ? card.total_length_ft : null, cable_od: input.diameter, weight_lb_ft: input.weight, max_tension: input.maxTension, max_sidewall_pressure: input.maxSidewall }]);
    if (message) find('tp-message').innerHTML = `${escapeHtml(message)} <a href="cableschedule.html">Open the Cable Schedule</a>`;
  });
  update();
  onUnitsChange(() => update());
  return { update };
}
