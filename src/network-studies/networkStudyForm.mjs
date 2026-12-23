/**
 * What the studies on a whole network share: the One-Line or a small typed network, the run, the saved result on
 * return, and the messages. A result is drawn first and saved second, and one of a typed network is never saved.
 *
 *   mountNetworkStudy({ studyKey: 'contingency', form, output, exportButton, readOptions, run, usable, show });
 */
import { captureStudyRunContext, getCables, getOneLine, getStudies, getStudyAssessments } from '../../dataStore.mjs';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { answerCoverage } from '../../analysis/studyCoverage.mjs';
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import '../../analysis/answers/power.mjs';
import { validatePowerFlowStudyModel } from '../../analysis/studyResultReadiness.mjs';
import { clearFieldMessages, showFieldMessage } from '../components/fieldMessage.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { mountNetworkSource, TYPED_NOTE } from './networkSource.mjs';
import { loadCoverage } from './shownProject.mjs';

const pause = () => new Promise(resolve => { setTimeout(resolve, 20); });

/**
 * Reads a number field, and says beside it what is wrong.
 * @param {any} field @param {{ min?: number, max?: number, above?: number, whole?: boolean, unit?: string }} [limits] `above` is a limit that itself doesn't count
 * @returns {number | null}
 */
export function readNumberField(field, { min, max, above, whole = false, unit = '' } = {}) {
  const text = String(field?.value ?? '').trim();
  const value = Number(text);
  const suffix = unit ? ` ${unit}` : '';
  const wrong = !text || !Number.isFinite(value) || (whole && !Number.isInteger(value))
    || (min !== undefined && value < min) || (max !== undefined && value > max) || (above !== undefined && value <= above);
  if (!wrong) return value;
  const kind = whole ? 'a whole number' : 'a number';
  const range = min !== undefined && max !== undefined ? ` from ${min} to ${max}${suffix}` : above !== undefined ? ` above ${above}${suffix}` : min !== undefined ? ` of ${min}${suffix} or more` : max !== undefined ? ` of ${max}${suffix} or less` : '';
  showFieldMessage(field, `Enter ${kind}${range}.`);
  return null;
}

/**
 * The answer of a result on this page: with the coverage of the load, and with a note when the network was typed.
 * @param {string} studyKey @param {any} result @param {{ typed?: boolean, assessment?: any }} how
 */
export function networkAnswer(studyKey, result, { typed = false, assessment = null } = {}) {
  const load = typed ? null : loadCoverage(studyKey, result);
  const answer = describeStudyAnswer(studyKey, result, { assessment });
  // The study says what it could not solve. Only when it solved everything does the share of the load say more.
  if (answer && load && (!answer.coverage || answer.coverage.complete)) {
    const coverage = answerCoverage(load);
    answer.coverage = { ...coverage, text: load.sentence, complete: load.complete };
    if (!load.complete && answer.status === 'pass') Object.assign(answer, { status: 'warn', label: 'Partly checked' });
  }
  if (answer && typed) answer.notes.push(TYPED_NOTE);
  return answer;
}

/**
 * @param {{
 *   studyKey: string, form: any, host: any, output: any, exportButton?: any, runButton?: any, live?: boolean, requireLoad?: boolean,
 *   readOptions: () => any, run: (input: { model: any, readiness: any, options: any, typed: boolean }) => any | Promise<any>,
 *   problem: (result: any) => string, show: (result: any, how: { typed: boolean, assessment: any }) => void, restore?: (result: any) => void,
 *   recordOf?: (options: any) => { inputs: any, options: any }
 * }} options `readOptions` gives null after it wrote its messages. `problem` says why a result can't be used, or ''.
 *   `recordOf` gives what the run's record keeps of the options. `live` runs a typed network again while somebody types.
 */
export function mountNetworkStudy({ studyKey, form, host, output, exportButton = null, runButton = form.querySelector('[type="submit"]'), live = false, readOptions, recordOf = options => ({ inputs: options, options }), run, problem, show, restore = () => {} }) {
  /** @type {{ result: any, typed: boolean } | null} */
  let current = null;
  let running = 0;

  const readProject = () => {
    try {
      const model = buildLoadFlowModel(getOneLine(), { cables: getCables() });
      return { model, readiness: validatePowerFlowStudyModel(model) };
    } catch (error) {
      return { model: null, readiness: { ready: false, errors: [error?.message || String(error)], warnings: [], counts: {} } };
    }
  };
  const say = (text, kind = 'result-warn') => { output.innerHTML = text ? `<div class="result-card ${kind}" role="status"><p>${escapeHtml(text)}</p></div>` : ''; };
  const saved = () => { const result = getStudies()?.[studyKey]; return result && !problem(result) ? result : null; };
  const allowExport = () => {
    if (!exportButton) return;
    const eligible = current && !current.typed && getStudyAssessments()?.[studyKey]?.eligible === true;
    exportButton.hidden = false;
    exportButton.disabled = !eligible;
    exportButton.title = eligible ? '' : current?.typed ? 'A result for a typed network can’t be exported.' : 'Run the study to export its result.';
  };
  const place = (result, how) => { current = { result, typed: how.typed }; show(result, how); allowExport(); };
  const block = text => {
    current = null;
    say(`${text}${saved() ? ' The last saved result was kept. Reload the page to see it.' : ''}`);
    allowExport();
  };
  const showSaved = () => {
    const result = saved();
    current = null;
    if (result) place(result, { typed: false, assessment: getStudyAssessments()[studyKey] || null });
    else { say(''); allowExport(); }
  };

  async function start(report) {
    const turn = running += 1;
    clearFieldMessages(form);
    const network = source.read({ report });
    const options = readOptions();
    if (!network.model || (network.typed && !network.readiness.ready) || options === null) {
      if (network.typed || options === null) block(report ? 'Complete the marked fields.' : 'Complete the network to see its result.');
      else block(`Study not run. ${network.readiness.errors.join(' ')}`);
      if (report) form.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }
    if (!network.readiness.ready) { block(`Study not run. ${network.readiness.errors.join(' ')}`); return; }
    const context = network.typed ? null : captureStudyRunContext(studyKey, { ...recordOf(options), warnings: network.readiness.warnings });
    const label = runButton?.textContent;
    if (report && runButton) { runButton.disabled = true; runButton.textContent = 'Running…'; await pause(); }
    let result;
    let trouble = '';
    try {
      result = await run({ model: network.model, readiness: network.readiness, options, typed: network.typed });
      trouble = problem(result);
    } catch (error) {
      trouble = error?.message || String(error);
    }
    if (report && runButton) { runButton.disabled = false; runButton.textContent = label; }
    if (turn !== running) return;
    if (trouble) { block(`${trouble} Nothing was saved.`); return; }
    if (network.typed) { place(result, { typed: true, assessment: null }); return; }
    place(result, { typed: false, assessment: null });
    saveShownStudy(studyKey, result, context);
    allowExport();
  }

  const source = mountNetworkSource({
    host, readProject, studyKey,
    onChange: ({ typed, switched }) => {
      clearFieldMessages(form);
      if (!typed) { running += 1; showSaved(); return; }
      if (live && (switched || current || output.childElementCount)) { start(false); return; }
      if (current || switched) { running += 1; current = null; say('Press the run button to see the result for the typed network.', 'result-ok'); allowExport(); }
    },
  });
  form.addEventListener('submit', event => { event.preventDefault(); start(true); });
  const before = saved();
  if (before) restore(before);
  if (!source.isTyped()) showSaved(); else allowExport();
  return { current: () => current, isTyped: source.isTyped };
}
