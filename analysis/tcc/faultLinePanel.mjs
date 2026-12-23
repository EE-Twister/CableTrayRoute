// @ts-check
/** The fault current on the TCC page: typed or from the project, a line to move on the chart, and what each device does there. */
import { projectValue, studyValue, typedValue, missingValue } from '../valueRecord.mjs';
import { withUnit } from '../answerModel.mjs';
import { renderAnswer } from '../../src/components/answerStrip.mjs';
import { createInputSketch } from '../../src/components/inputSketch.mjs';
import { showValueSource } from '../../src/components/valueSourceTag.js';
import { clearFieldMessage, showFieldMessage } from '../../src/components/fieldMessage.js';
import { drawFaultLine } from './faultLineChart.mjs';
import { currentText, describeFaultLine, faultLineReading } from './faultLineModel.mjs';
import { faultPathDraw } from './faultPathSketch.mjs';

const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, mark => `&#${mark.charCodeAt(0)};`);
const threeFigures = value => String(Number(Number(value).toPrecision(3)));
const GAP_MARKS = { holds: ['pass', 'Kept'], close: ['fail', 'Too close'], open: ['pass', 'Stays closed'], unknown: ['na', 'Not compared'] };

/**
 * @typedef {{
 *   plotted: any[], chart: { g: any, x: any, y: any, width: number, height: number } | null, referral: any,
 *   project: { kA: number, voltageV: number | null, name: string, saved: boolean } | null,
 *   worked?: boolean, trials: Array<{ name: string, changes: string[] }>, sharedDevices: number, deltaWyeCountOf: (entry: any) => number | null
 * }} PanelState `plotted` runs from the load to the source
 */

/**
 * @param {{
 *   doc: any, marginInput: any, read: () => PanelState, replot: () => void, moveDevice: (uid: string, delta: number) => void,
 *   applyTrials: () => void, dropTrials: () => void,
 *   remembered?: () => any, remember?: (values: { faultKA?: number, faultVolts?: number, marginS?: number }) => void
 * }} options `remembered` gives back what `remember` was last given, for the next visit
 */
export function mountFaultLinePanel({ doc, marginInput, read, replot, moveDevice, applyTrials, dropTrials, remembered = () => null, remember = () => {} }) {
  const byId = id => doc.getElementById(id);
  const [kaField, voltsField] = [byId('tcc-fault-ka'), byId('tcc-fault-volts')];
  const [answerHost, tableHost, trialHost] = [byId('tcc-fault-answer'), byId('tcc-trip-times'), byId('tcc-trials')];
  const typed = { ka: false, volts: false };
  /** @type {{ rows: import('./faultLineModel.mjs').TripRow[], gaps: import('./faultLineModel.mjs').GapRow[] }} */
  let reading = { rows: [], gaps: [] };
  /** @type {ReturnType<typeof drawFaultLine> | null} */
  let line = null;
  let drawnIn = null;
  let sketch = null;
  /** @type {any} */
  let keeping = null;

  const usual = String(marginInput?.value ?? '');
  /** What was typed before, put back into its fields. */
  function restore() {
    const { faultKA, faultVolts, marginS } = remembered() || {};
    [['ka', kaField, faultKA], ['volts', voltsField, faultVolts]].forEach(([name, field, value]) => {
      typed[name] = Boolean(field) && Number(value) > 0;
      if (field) field.value = typed[name] ? String(value) : '';
    });
    if (marginInput) marginInput.value = Number(marginS) > 0 ? String(marginS) : usual;
  }

  /** Keeps what is typed, and only when it changed. A number that can't be used is not kept. */
  function keep() {
    const above = (is, field) => (is && Number(field?.value) > 0 ? Number(field.value) : null);
    const values = Object.fromEntries([
      ['faultKA', above(typed.ka, kaField)], ['faultVolts', above(typed.volts, voltsField)], ['marginS', above(marginInput?.value !== usual, marginInput)],
    ].filter(([, value]) => value !== null));
    if (JSON.stringify(values) !== JSON.stringify(remembered() || {})) remember(values);
  }

  const margin = () => { const value = Number(marginInput?.value); return value > 0 ? value : 0.3; };
  const typedKA = () => { const text = String(kaField?.value ?? '').trim(); const value = Number(text); return text && Number.isFinite(value) && value > 0 ? value : null; };
  /** Amps on the chart for each amp at the voltage of the fault current. */
  const ratio = referral => {
    const volts = Number(voltsField?.value);
    const reference = referral?.usable ? Number(referral.referenceVoltageV) : 0;
    return reference > 0 && volts > 0 ? volts / reference : 1;
  };

  function fillFromProject(state) {
    if (!kaField) return;
    const { project, referral } = state;
    const back = field => (project ? { label: 'Use the project’s', run: () => { typed[field] = false; refresh(); keep(); replot(); } } : null);
    if (!typed.ka) kaField.value = project ? threeFigures(project.kA) : '';
    const detail = project ? `Three-phase fault at ${project.name}` : '';
    showValueSource(kaField, typed.ka ? typedValue(kaField.value, 'kA') : !project ? missingValue('kA', state.worked ? 'The chosen devices are not on the One-Line, so none of its fault currents belongs to them. Type the available fault current.' : 'Type the available fault current, or run Short Circuit on the project.')
      : project.saved ? studyValue(project.kA, 'kA', 'Short Circuit', detail) : projectValue(project.kA, 'kA', 'One-Line', `${detail}, worked out on this page`), typed.ka ? back('ka') : null);
    const holder = byId('tcc-fault-volts-field');
    if (!voltsField || !holder) return;
    holder.hidden = !referral?.usable;
    if (!typed.volts) voltsField.value = project?.voltageV ? threeFigures(project.voltageV) : '';
    if (holder.hidden) return;
    showValueSource(voltsField, typed.volts ? typedValue(voltsField.value, 'V') : project?.voltageV ? projectValue(project.voltageV, 'V', 'One-Line', `Voltage at ${project.name}`)
      : missingValue('V', `Taken as ${withUnit(Number(referral.referenceVoltageV), 'V', 0)}, the voltage of the chart.`), typed.volts ? back('volts') : null);
  }

  function checkField() {
    if (!kaField) return;
    const text = String(kaField.value ?? '').trim();
    if (text && typedKA() === null) showFieldMessage(kaField, 'Enter a fault current above 0 kA.');
    else clearFieldMessage(kaField);
  }

  function drawTable(faultText) {
    if (!tableHost) return;
    if (!reading.rows.length) {
      tableHost.innerHTML = `<p class="field-hint">${typedKA() ? 'Update the plot to see when each device opens.' : 'Type a fault current to see when each device opens.'}</p>`;
      return;
    }
    const rows = reading.rows.map((row, index) => {
      const gap = reading.gaps[index];
      const [status, word] = gap ? GAP_MARKS[gap.state] : ['', ''];
      const move = (delta, words) => `<button type="button" class="tcc-move" data-move="${delta}" data-uid="${escapeHtml(row.uid)}" aria-label="Move ${escapeHtml(row.name)} ${words}"${index + delta < 0 || index + delta >= reading.rows.length ? ' disabled' : ''}>${delta < 0 ? '↑' : '↓'}</button>`;
      return `<tr><td><span class="tcc-swatch" style="background:${escapeHtml(row.color)}"></span>${escapeHtml(row.name)}${row.ready ? '' : ' <small class="tcc-screening">Screening</small>'}</td>
        <td>${escapeHtml(row.text)}${row.note ? `<br><small>${escapeHtml(row.note)}</small>` : ''}</td>
        <td>${gap ? `<span class="tcc-gap-word" data-status="${status}">${word}</span>${gap.text === word ? '' : ` ${escapeHtml(gap.text)}`}<br><small>${escapeHtml(gap.note)}</small>` : '<small>Nearest the source</small>'}</td>
        <td>${move(-1, 'toward the load')} ${move(1, 'toward the source')}</td></tr>`;
    }).join('');
    tableHost.innerHTML = `<table class="tcc-trip-table"><caption>Opening times at ${escapeHtml(faultText)}, from the load to the source</caption>
      <thead><tr><th scope="col">Device</th><th scope="col">Opens in</th><th scope="col">Time to the next device up</th><th scope="col">Order</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function drawTrials({ trials, sharedDevices }) {
    if (!trialHost) return;
    const notes = [
      trials.length ? `<p><strong>On trial, not on the One-Line yet.</strong> The other studies still use the saved settings.</p>
        <ul>${trials.map(item => `<li>${escapeHtml(item.name)}: ${escapeHtml(item.changes.join('; '))}</li>`).join('')}</ul>
        <p><button type="button" class="btn primary-btn" id="tcc-apply-trials">Apply to One-Line</button> <button type="button" class="btn secondary-btn" id="tcc-drop-trials">Go back to the saved settings</button></p>` : '',
      sharedDevices ? `<p class="field-hint">${sharedDevices === 1 ? 'A One-Line device uses' : `${sharedDevices} One-Line devices use`} a library device shown here. What you set on the library device stays on this chart. To change a One-Line device, choose it under “Choose devices”.</p>` : '',
    ].join('');
    trialHost.innerHTML = notes;
    trialHost.hidden = !notes;
    byId('tcc-apply-trials')?.addEventListener('click', applyTrials);
    byId('tcc-drop-trials')?.addEventListener('click', dropTrials);
  }

  /** @param {{ moving?: boolean }} [how] while the line moves only what depends on it is written again */
  function refresh({ moving = false } = {}) {
    const state = read();
    if (!moving) { fillFromProject(state); drawTrials(state); }
    checkField();
    const kA = typedKA();
    const currentA = kA === null ? null : kA * 1000 * ratio(state.referral);
    // Ground fault relays see another current, so they are read here only when the chart holds nothing else.
    const phase = state.plotted.filter(entry => entry.selection?.baseDevice?.groundFault !== true);
    const path = phase.length ? phase : state.plotted;
    reading = faultLineReading({
      plotted: path, currentA, marginS: margin(), deltaWyeCountOf: state.deltaWyeCountOf,
      referenceVoltageV: state.referral?.usable ? state.referral.referenceVoltageV : null,
    });
    const faultText = kA === null ? '' : withUnit(kA, 'kA');
    const answer = describeFaultLine(reading, { faultText, marginS: margin() });
    if (answerHost) { renderAnswer(answerHost, answer); answerHost.hidden = !answer; }
    drawTable(faultText);
    if (state.chart && drawnIn !== state.chart) {
      const hadFocus = line?.focused();
      const { g, x, y, width, height } = state.chart;
      const group = g.node();
      line = group ? drawFaultLine({
        doc, svg: group.ownerSVGElement, group, x, y, width, height, left: Number(/translate\(([-\d.]+)/.exec(group.getAttribute('transform') || '')?.[1]) || 0,
        onMove: current => { typed.ka = true; if (kaField) kaField.value = threeFigures(current / 1000 / ratio(read().referral)); refresh({ moving: true }); fillFromProject(read()); clearTimeout(keeping); keeping = setTimeout(keep, 400); },
      }) : null;
      drawnIn = state.chart;
      if (hadFocus) line?.focus();
    }
    const shown = line?.show(currentA, { label: faultText, spoken: `${faultText}. ${reading.rows.map(row => `${row.name}: ${row.text}`).join('. ')}`, rows: reading.rows });
    sketch?.refresh();
    return shown !== false;
  }

  sketch = createInputSketch({
    host: byId('tcc-path-sketch'), title: 'From the supply to the fault', maxWidth: 460,
    fields: {
      fault: { input: '#tcc-fault-ka', label: 'Available fault current', unit: 'kA' },
      margin: { input: '#coord-margin', label: 'Margin', unit: 's' },
      // Not an input: it has the drawing follow the devices and their times too.
      path: { label: 'Devices', choice: true, text: () => '', get value() { return JSON.stringify([reading.rows.map(row => [row.name, row.text]), reading.gaps.map(gap => gap.text)]); } },
    },
    draw: (values, size) => faultPathDraw(reading)(/** @type {any} */ (values), size),
  });

  const retyped = field => event => {
    typed[field] = String(event.target.value ?? '').trim() !== '';
    const onChart = refresh();
    if (event.type === 'change') keep();
    // A current beyond the axis needs a wider chart. Wait until the number is finished.
    if (event.type === 'change' && !onChart) replot();
  };
  ['input', 'change'].forEach(type => {
    kaField?.addEventListener(type, retyped('ka'));
    voltsField?.addEventListener(type, retyped('volts'));
    marginInput?.addEventListener(type, () => { refresh(); if (type === 'change') keep(); });
  });
  tableHost?.addEventListener('click', event => {
    const button = event.target.closest?.('[data-move]');
    if (!button) return;
    const { uid, move } = button.dataset;
    moveDevice(uid, Number(move));
    [...tableHost.querySelectorAll('[data-move]')].find(item => item.dataset.uid === uid && item.dataset.move === move && !item.disabled)?.focus?.();
  });

  return {
    refresh,
    /** For when the saved data is read, at the start and in another scenario. */
    restore,
    /** The current to make room for on the chart, in its own amps. @param {any} referral */
    currentA(referral) { const state = read(); fillFromProject({ ...state, referral }); const kA = typedKA(); return kA === null ? null : kA * 1000 * ratio(referral); },
    /** The curves no longer match the choices, so nothing is said about them. */
    clear() { reading = { rows: [], gaps: [] }; if (answerHost) answerHost.hidden = true; drawTable(''); sketch?.refresh(); },
  };
}
