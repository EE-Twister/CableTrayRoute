/**
 * The quick network on a page: the switch between it and the project study, the form with its drawing, and the answer,
 * which follows the typing. Nothing here is saved, and the project study is never touched.
 */
import { renderAnswer } from '../components/answerStrip.mjs';
import { nothingChecked } from '../../analysis/answerModel.mjs';
import { createInputSketch } from '../components/inputSketch.mjs';
import { clearFieldMessage, showFieldMessage } from '../components/fieldMessage.js';
import { QUICK_EXAMPLE } from '../../analysis/quickNetwork.mjs';
import { formatMeasure, onUnitsChange, unitLabel } from '../units/unitLayer.mjs';
import { fieldId, quickFormHtml, readQuickForm, readQuickNetworkLink, showUsedFields, writeQuickForm } from './quickForm.mjs';
import { drawNetwork, networkSketchFields } from './quickSketches.mjs';

/** What a new form starts with: the choices, and no number a result would rest on. */
const START = { supplyUnit: 'MVA', hasTransformer: true, xfmrConnection: 'delta-wye', hasCable: true, cableMaterial: 'copper', cableSets: 1, cableRaceway: 'PVC', clearing: 'time', known: 'equipment' };

/** Values in the unit that Settings > Units shows them in. */
export const SHOWN_UNITS = { label: base => unitLabel(base), text: (value, base) => formatMeasure(value, base) };

function panelHtml({ arc, intro }) {
  return `<div class="quick-head">
      <p class="quick-head__label"><strong>Quick network.</strong> Not saved, and not part of the project.</p>
      <div class="quick-head__actions"><button type="button" class="btn" id="quick-example-btn">Fill in an example</button><button type="button" class="btn" id="quick-clear-btn">Clear</button></div>
    </div>
    <p class="field-hint">${intro}</p>
    <div class="quick-layout">
      <div class="quick-layout__picture" id="quick-sketch"></div>
      <form id="quick-form" class="quick-form" novalidate>${quickFormHtml({ arc })}</form>
      <div class="quick-layout__result" id="quick-results" role="region" aria-label="Quick result">
        <div id="quick-answer" data-units-text="ft in"></div>
        <div id="quick-detail"></div>
      </div>
    </div>
    <p id="quick-status" class="visually-hidden" role="status" aria-live="polite"></p>`;
}

/**
 * Two views of one page. Everything marked data-page-view="project" belongs to the project study.
 * @param {{ host: any, startQuick: boolean }} options
 */
function mountViewSwitch({ host, startQuick }) {
  const switcher = document.getElementById('page-view-switch');
  const buttons = [...(switcher?.querySelectorAll('button[data-show-view]') || [])];
  const show = view => {
    host.hidden = view !== 'quick';
    document.querySelectorAll('[data-page-view="project"]').forEach(element => { element.classList.toggle('quick-view-hidden', view === 'quick'); });
    buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.showView === view)));
  };
  buttons.forEach(button => button.addEventListener('click', () => show(button.dataset.showView)));
  if (switcher) switcher.hidden = false;
  show(startQuick ? 'quick' : 'project');
  return { show };
}

/**
 * @param {{
 *   host: any, arc?: boolean, intro: string, startQuick: boolean, start?: Record<string, any>,
 *   run: (input: any) => { problems: Array<{ field: string, message: string }>, result?: any } | Promise<any>,
 *   describe: (outcome: any, input: any) => any, detail: (outcome: any, input: any, host: any) => void,
 *   currents: (outcome: any, input: any) => { atSupply?: number | null, atTransformer?: number | null, atBus?: number | null },
 *   onSetup?: (panel: any) => void, needs?: string
 * }} options
 */
export function mountQuickPanel({ host, arc = false, intro, startQuick, start = {}, run, describe, detail, currents, onSetup, needs = 'Enter the supply, the transformer and the cable, and the fault current shows here.' }) {
  if (!host) return null;
  host.setAttribute('data-study-lifecycle-ignore', '');
  host.innerHTML = panelHtml({ arc, intro });
  const carried = readQuickNetworkLink(globalThis.location?.search || '');
  const view = mountViewSwitch({ host, startQuick: startQuick || Boolean(carried) });
  const form = host.querySelector('#quick-form');
  const answerHost = host.querySelector('#quick-answer');
  const detailHost = host.querySelector('#quick-detail');
  const status = host.querySelector('#quick-status');
  writeQuickForm(form, { ...START, ...start, ...(carried || {}) }, { arc });

  const fields = networkSketchFields(SHOWN_UNITS);
  if (!arc) ['known', 'knownV', 'knownKa', 'clearing', 'clearingTimeS'].forEach(key => { delete fields[key]; });
  if (arc) { delete fields.supplyXr; delete fields.ratingKa; }
  // A part of the network that isn't there has no missing values.
  const usedFields = input => Object.fromEntries(Object.entries(fields).filter(([key]) => {
    if (key.startsWith('known')) return key === 'known' || input.known === 'equipment';
    if (input.known === 'equipment' && !['clearing', 'clearingTimeS', 'atBus'].includes(key)) return false;
    if (['xfmrKva', 'xfmrZ', 'xfmrSecondaryV'].includes(key)) return input.hasTransformer;
    if (['cableSize', 'cableMaterial', 'cableSets', 'cableLengthFt'].includes(key)) return input.hasCable;
    return key !== 'clearingTimeS' || input.clearing !== 'device';
  }));
  let sketch = null;
  let shape = '';
  const drawSketch = input => {
    const next = Object.keys(usedFields(input)).join();
    if (next === shape) { sketch.refresh(); return; }
    shape = next;
    sketch?.destroy();
    sketch = createInputSketch({ host: host.querySelector('#quick-sketch'), root: form, title: 'The network, from the supply to the equipment', fields: usedFields(input), draw: drawNetwork, maxWidth: 420 });
  };

  let turn = 0;
  const touched = new Set();
  const shownMessages = new Map();
  const messages = (problems, all) => {
    form.querySelectorAll('[data-quick-field]').forEach(box => {
      const field = box.dataset.quickField;
      const control = form.querySelector(`#${fieldId(field)}`);
      const problem = problems.find(item => item.field === field);
      // A field nobody has been in yet isn't a mistake. The drawing already marks it with "?".
      const said = problem && (all || (touched.has(field) && control?.value !== '')) ? problem.message : '';
      if (!control || said === (shownMessages.get(field) || '')) return;
      shownMessages.set(field, said);
      if (said) showFieldMessage(control, said); else clearFieldMessage(control);
    });
  };
  async function update() {
    const mine = turn += 1;
    const input = readQuickForm(form, { arc });
    showUsedFields(form, input, { arc });
    let outcome;
    try {
      outcome = await run(input);
    } catch (error) {
      outcome = { problems: [], error };
    }
    if (mine !== turn) return [];
    messages(outcome.problems, false);
    const answer = outcome.error || outcome.problems.length ? null : describe(outcome, input);
    Object.assign(fields.atSupply, { value: '' }); Object.assign(fields.atTransformer, { value: '' }); Object.assign(fields.atBus, { value: '' });
    if (answer) {
      Object.entries(currents(outcome, input)).forEach(([key, kA]) => { if (Number.isFinite(kA)) fields[key].value = Number(kA.toFixed(1)); });
      renderAnswer(answerHost, answer, { heading: 'h3' });
      detailHost.hidden = false;
      detail(outcome, input, detailHost);
    } else {
      const wrong = outcome.problems.filter(problem => form.querySelector(`#${fieldId(problem.field)}`)?.value);
      renderAnswer(answerHost, nothingChecked(outcome.error ? `This network could not be worked out. ${outcome.error.message}` : wrong.length ? wrong[0].message : outcome.problems.length ? needs : 'This network gives no fault current. Check the numbers.'), { heading: 'h3' });
      detailHost.hidden = true;
    }
    status.textContent = answer ? answerHost.querySelector('.answer__headline')?.textContent || '' : '';
    drawSketch(input);
    return outcome.problems;
  }
  let timer = 0;
  const later = () => { clearTimeout(timer); timer = setTimeout(update, 120); };
  const panel = { form, update, view, detailHost, read: () => readQuickForm(form, { arc }), write: input => writeQuickForm(form, input, { arc }) };
  onSetup?.(panel);
  ['input', 'change'].forEach(type => form.addEventListener(type, event => {
    const field = event.target.closest?.('[data-quick-field]')?.dataset.quickField;
    if (field) touched.add(field);
    later();
  }));
  // Enter asks for everything that is still open.
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const problems = await update();
    if (!problems?.length) return;
    messages(problems, true);
    form.querySelector(`#${fieldId(problems[0].field)}`)?.focus();
  });
  host.querySelector('#quick-example-btn').addEventListener('click', () => {
    panel.write({ ...QUICK_EXAMPLE, known: arc ? panel.read().known : 'supply', knownV: 480, knownKa: 30, knownXr: 6 });
    panel.afterWrite?.();
    update();
  });
  host.querySelector('#quick-clear-btn').addEventListener('click', () => {
    form.querySelectorAll('input[type="number"]').forEach(control => { control.value = ''; });
    form.querySelectorAll('select').forEach(control => { control.value = control.options[0]?.value ?? ''; });
    touched.clear();
    panel.write({ ...START, ...start, known: arc ? panel.read().known : 'supply' });
    panel.afterWrite?.();
    update();
  });
  onUnitsChange(() => { shape = ''; update(); });
  update();
  return panel;
}
