/**
 * What the studies on a whole network share: the One-Line or a small typed network, the run, the saved result on
 * return, and the messages. A result is drawn first and saved second, and one of a typed network is never saved.
 *
 *   mountNetworkStudy({ studyKey: 'contingency', form, output, exportButton, readOptions, run, usable, show });
 */
import { captureStudyRunContext, getCables, getOneLine, getStudies, getStudyAssessments } from '../../dataStore.mjs';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import '../../analysis/answers/power.mjs';
import { validatePowerFlowStudyModel } from '../../analysis/studyResultReadiness.mjs';
import { clearFieldMessages } from '../components/fieldMessage.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { mountNetworkSource, TYPED_NOTE } from './networkSource.mjs';
import { showProgress } from './runProgress.mjs';
import { withLoadShare } from './shownProject.mjs';

const pause = () => new Promise(resolve => { setTimeout(resolve, 20); });

/**
 * The answer of a result on this page: with the coverage of the load, and with a note when the network was typed.
 * @param {string} studyKey @param {any} result @param {{ typed?: boolean, assessment?: any }} how
 */
export function networkAnswer(studyKey, result, { typed = false, assessment = null } = {}) {
  const own = describeStudyAnswer(studyKey, result, { assessment });
  const answer = typed ? own : withLoadShare(studyKey, own, result);
  if (answer && typed) answer.notes.push(TYPED_NOTE);
  return answer;
}

/**
 * @param {{
 *   studyKey: string, form: any, host: any, output: any, exportButton?: any, runButton?: any, live?: boolean, requireLoad?: boolean,
 *   readOptions: () => any, run: (input: { model: any, readiness: any, options: any, typed: boolean, work: { progress: (done: number, total: number) => void, stopped: () => boolean } }) => any | Promise<any>,
 *   problem: (result: any) => string, show: (result: any, how: { typed: boolean, assessment: any }) => void, restore?: (result: any) => void,
 *   recordOf?: (options: any) => { inputs: any, options: any }
 * }} options `readOptions` gives null after it wrote its messages. `problem` says why a result can't be used, or ''.
 *   A long `run` tells `work.progress` how far it is and ends when `work.stopped()`. The page then offers Cancel.
 *   `recordOf` gives what the run's record keeps of the options. `live` runs a typed network again while somebody types.
 */
export function mountNetworkStudy({ studyKey, form, host, output, exportButton = null, runButton = form.querySelector('[type="submit"]'), live = false, readOptions, recordOf = options => ({ inputs: options, options }), run, problem, show, restore = () => {} }) {
  /** @type {{ result: any, typed: boolean } | null} */
  let current = null;
  let running = 0;
  /** Puts the page back after the run under way. */
  let endRun = () => {};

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

  /** A new run, a change of the network or Cancel ends the run under way. */
  const nextTurn = () => { endRun(); running += 1; return running; };

  async function start(report) {
    const turn = nextTurn();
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
    const work = report && runButton ? showProgress(runButton, { onCancel: () => { nextTurn(); block('You cancelled the run. Nothing was saved.'); runButton.focus(); } }) : null;
    if (report && runButton) {
      const label = runButton.textContent;
      endRun = () => { endRun = () => {}; runButton.disabled = false; runButton.textContent = label; work?.end(); };
      runButton.disabled = true;
      runButton.textContent = 'Running…';
      await pause();
      if (turn !== running) return;
    }
    let result;
    let trouble = '';
    try {
      result = await run({ model: network.model, readiness: network.readiness, options, typed: network.typed, work: { progress: (done, total) => work?.progress(done, total), stopped: () => turn !== running } });
      if (turn !== running) return;
      trouble = problem(result);
    } catch (error) {
      trouble = error?.message || String(error);
    }
    if (turn !== running) return;
    endRun();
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
      if (!typed) { nextTurn(); showSaved(); return; }
      if (live && (switched || current || output.childElementCount)) { start(false); return; }
      if (current || switched) { nextTurn(); current = null; say('Press the run button to see the result for the typed network.', 'result-ok'); allowExport(); }
    },
  });
  form.addEventListener('submit', event => { event.preventDefault(); start(true); });
  const before = saved();
  if (before) restore(before);
  if (!source.isTyped()) showSaved(); else allowExport();
  return { current: () => current, isTyped: source.isTyped };
}
