/** Voltage drop of cables typed or pasted on the page. The same study runs on them, and nothing is kept. */
import { getDesignBasis } from '../../dataStore.mjs';
import { buildAnswer, countOf, nothingChecked, tidyNumber, withUnit } from '../../analysis/answerModel.mjs';
import { cableGaps, describeVoltageDrop } from '../../analysis/answers/voltageDropAnswer.mjs';
import { CABLE_SIZES, RACEWAYS } from '../../analysis/quickLists.mjs';
import { voltageDropLimits } from '../../analysis/designLimits.mjs';
import { runVoltageDropStudy } from '../../analysis/voltageDropStudy.mjs';
import { conductorSizeLabel } from '../../utils/conductorSize.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { barChartHtml, statusBadgeHtml, voltageDropBarRows } from '../components/resultViz.mjs';
import { drawAtWidth, toMarkup } from '../components/svgKit.mjs';
import { valueSourceTagHtml } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { mountViewSwitch } from '../quick-network/viewSwitch.js';
import { addTypedCables } from '../quick-table/addToSchedule.js';
import { mountQuickTable } from '../quick-table/quickTable.js';
import { limitRecord } from './inputRecords.mjs';
import { pathToShowFirst } from './pathPanel.mjs';
import { describePath, narrowestPath, pathNode, voltagePath } from './pathView.mjs';

export const VOLTAGE_DROP_COLUMNS = [
  { key: 'tag', label: 'Cable', names: ['Tag', 'Cable tag', 'Cable ID', 'Name'] },
  { key: 'from_tag', label: 'From', names: ['From tag', 'Source', 'Origin'] },
  { key: 'to_tag', label: 'To', names: ['To tag', 'Load', 'Destination'] },
  { key: 'conductor_size', label: 'Size', kind: 'list', names: ['Conductor size', 'Wire size', 'AWG'], options: CABLE_SIZES.map(size => ({ value: size, label: size })), match: text => { const size = conductorSizeLabel(text); return CABLE_SIZES.includes(size) ? size : ''; } },
  { key: 'conductor_material', label: 'Conductor', kind: 'list', names: ['Material', 'Conductor material'], start: 'Copper', options: [{ value: 'Copper', label: 'Copper', names: ['CU'] }, { value: 'Aluminum', label: 'Aluminum', names: ['AL', 'Aluminium'] }] },
  { key: 'parallel_count', label: 'Sets', kind: 'number', start: '1', names: ['Parallel runs', 'Parallel', 'Runs', 'Qty'] },
  { key: 'length', label: 'Length', kind: 'number', unit: 'ft', baseUnit: 'ft', names: ['Distance'] },
  { key: 'est_load', label: 'Current', kind: 'number', unit: 'A', names: ['Amps', 'Load', 'Load current', 'Est load', 'FLA'] },
  { key: 'operating_voltage', label: 'Voltage', kind: 'number', unit: 'V', names: ['Volts', 'Operating voltage'] },
  { key: 'phases', label: 'Phases', kind: 'list', start: '3', options: [{ value: '3', label: '3', names: ['3 phase', '3ph', 'ABC', 'A,B,C'] }, { value: '1', label: '1', names: ['1 phase', '1ph'] }] },
  { key: 'power_factor', label: 'Power factor', kind: 'number', names: ['PF'] },
  { key: 'raceway_material', label: 'Run in', kind: 'list', names: ['Raceway', 'Conduit', 'Conduit material'], start: 'PVC', options: RACEWAYS.map(item => ({ ...item, names: item.value === 'Steel' ? ['EMT', 'RMC', 'IMC'] : ['Tray'].filter(() => item.value === 'PVC') })) },
];

const EXAMPLE = [
  { tag: 'FDR-1', from_tag: 'SWBD-1', to_tag: 'MCC-1', conductor_size: '500 kcmil', length: '300', est_load: '320', operating_voltage: '480', power_factor: '0.85', parallel_count: '1' },
  { tag: 'BR-1', from_tag: 'MCC-1', to_tag: 'PUMP-1', conductor_size: '#8 AWG', length: '250', est_load: '34', operating_voltage: '480', power_factor: '0.85', parallel_count: '1' },
];

/** The rows as cables of the study. A row without a tag is called by its number. */
const asCables = rows => rows.map(({ row, ...values }) => ({ ...values, tag: values.tag || `Row ${row}` }));

/** Typed cables are in no schedule, so nothing links there. */
function describeTyped(study) {
  const answer = describeVoltageDrop(study);
  if (!answer) return null;
  const plain = ({ href: _href, ...rest }) => rest;
  const larger = study.results.filter(result => result.recommendation).length;
  return buildAnswer({
    ...answer, worst: answer.worst && plain(answer.worst), coverage: { ...answer.coverage, missed: answer.coverage.missed.map(plain) },
    next: larger ? [{ label: `Put the ${countOf(larger, 'larger sizes')} in the table`, action: 'sizes' }] : [],
  });
}

const CELL_OF_GAP = { 'no length': 'length', 'no current': 'est_load', 'no voltage': 'operating_voltage', 'no conductor size': 'conductor_size' };

/** @param {{ host: any, startTyped: boolean }} options */
export function mountTypedCables({ host, startTyped }) {
  if (!host) return null;
  host.innerHTML = `<div class="quick-head"><p class="quick-head__label"><strong>Typed cables.</strong> Not saved, and not part of the project.</p>
      <div class="quick-head__actions"><button type="button" class="btn" id="typed-to-schedule-btn" disabled>Add to the Cable Schedule</button></div></div>
    <p class="field-hint">Type one cable or paste many. Where a cable starts at the end of another, their drops are added up along the path.</p>
    <div id="typed-cables-table"></div>
    <p id="typed-cables-message" role="status"></p>
    <div id="typed-cables-answer" data-units-text="ft"></div>
    <div id="typed-cables-detail" hidden>
      <div id="typed-path" class="sketch"></div>
      <div id="typed-cables-results"></div>
    </div>`;
  mountViewSwitch({ host, startQuick: startTyped });
  const find = id => host.querySelector(`#${id}`);
  const answerHost = find('typed-cables-answer');
  const sendButton = find('typed-to-schedule-btn');
  let sized = { stop() {} };
  let study = null;

  function useLargerSizes(table) {
    const rows = table.rows();
    const bySize = new Map(study.results.filter(result => result.recommendation).map(result => [result.tag, result.recommendation.conductorSize]));
    table.setRows(rows.map(({ row, ...values }) => ({ ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === null ? '' : String(value)])), conductor_size: bySize.get(values.tag || `Row ${row}`) || values.conductor_size })));
  }

  function showPath() {
    const picture = find('typed-path');
    sized.stop();
    const first = pathToShowFirst(study.results);
    const shown = first && voltagePath(study.results, String(first.tag || first.id), {});
    picture.hidden = !shown || !first.evaluated;
    if (picture.hidden) return;
    picture.innerHTML = `<h3 class="study-chart__title">Where the voltage goes</h3><div class="vd-path-picture" tabindex="0" role="region" aria-label="Voltage along the path"></div><p>${escapeHtml(describePath(shown))}.</p>`;
    const frame = picture.querySelector('.vd-path-picture');
    sized = drawAtWidth(frame, width => { frame.innerHTML = toMarkup(pathNode(shown, { width, linked: false })); }, { min: narrowestPath(shown), max: 900, usual: 760 });
  }

  const table = mountQuickTable({
    host: find('typed-cables-table'), id: 'vd', name: 'Cables to check', columns: VOLTAGE_DROP_COLUMNS, example: EXAMPLE,
    hint: 'Voltage is line to line, or line to neutral for a circuit of one phase to neutral. A blank power factor is taken as 0.9.',
    onChange: rows => {
      table.clearMessages();
      sendButton.disabled = !rows.length;
      find('typed-cables-message').textContent = '';
      if (!rows.length) {
        study = null;
        find('typed-cables-detail').hidden = true;
        renderAnswer(answerHost, nothingChecked('Type a size, a length, a current and a voltage, and the drop shows here.'), { heading: 'h3' });
        return;
      }
      study = runVoltageDropStudy(asCables(rows), { limits: voltageDropLimits(getDesignBasis()) });
      renderAnswer(answerHost, describeTyped(study), { heading: 'h3', onAction: () => useLargerSizes(table) });
      study.results.forEach((result, index) => cableGaps(result).forEach(gap => { if (CELL_OF_GAP[gap]) table.say(rows[index].row, CELL_OF_GAP[gap], `${gap}, so it isn’t checked.`); }));
      find('typed-cables-detail').hidden = !study.summary.evaluated;
      showPath();
      find('typed-cables-results').innerHTML = `<h3 class="study-chart__title">Every cable against its limit, worst first</h3>
        ${barChartHtml([...voltageDropBarRows(study.results), ...study.results.filter(result => !result.evaluated).map(result => ({ label: result.tag, value: null, missing: true, status: 'na', note: `Not checked: ${cableGaps(result).join(', ')}` }))], { unit: '%', ariaLabel: 'Voltage drop per cable against its limit' })}
        <p class="field-hint">Limit for one cable: ${escapeHtml(withUnit(limitRecord(study).value, '%'))} ${valueSourceTagHtml(limitRecord(study))}</p>
        <table class="results-table quick-table"><caption>Each cable</caption><thead><tr><th scope="col">Cable</th><th scope="col">Status</th><th scope="col" class="num">Drop (%)</th><th scope="col" class="num">Drop (V)</th><th scope="col" class="num">Along the path (%)</th><th scope="col">Larger size that would do</th></tr></thead>
        <tbody>${study.results.map(result => `<tr><th scope="row">${escapeHtml(result.tag)}</th><td>${statusBadgeHtml(result.evaluated ? result.status : 'na', result.evaluated ? undefined : 'Not checked')}</td><td class="num">${result.evaluated ? result.dropPct.toFixed(2) : '–'}</td><td class="num">${result.evaluated ? tidyNumber(result.dropV, 1) : '–'}</td><td class="num">${result.pathEvaluated ? result.combinedDropPct.toFixed(2) : '–'}</td><td>${result.recommendation ? `${escapeHtml(result.recommendation.conductorSize)} (${result.recommendation.expectedDropPct.toFixed(2)}%)` : '–'}</td></tr>`).join('')}</tbody></table>`;
    },
  });
  sendButton.addEventListener('click', async () => {
    const message = await addTypedCables(table.rows().map(({ row: _row, ...values }) => values));
    if (message) find('typed-cables-message').innerHTML = `${escapeHtml(message)} <a href="cableschedule.html">Open the Cable Schedule</a>`;
  });
  renderAnswer(answerHost, nothingChecked('Type a size, a length, a current and a voltage, and the drop shows here.'), { heading: 'h3' });
  return table;
}
