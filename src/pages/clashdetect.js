/** Clash Detection (clashdetect.html): the trays of the project against each other, or two typed ones. */
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { CLASH_SEVERITY, detectClashes } from '../../analysis/clashDetect.mjs';
import { defaultValue } from '../../analysis/valueRecord.mjs';
import { getTrays, on, STORAGE_KEYS } from '../../dataStore.mjs';
import { clashViews, pairSketch, typedPair } from '../clash/drawing.mjs';
import { clashCsv, clashSummaryHtml, clashTableHtml, describeClashes, worstFirst } from '../clash/results.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { createInputSketch } from '../components/inputSketch.mjs';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { drawAtWidth, toMarkup } from '../components/svgKit.mjs';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { failBeside, firstProblem } from '../structural/pageMessages.mjs';
import { followUnits } from '../structural/sketchFields.mjs';
import { saveTextFile } from '../structural/textOut.mjs';
import { onUnitsChange } from '../units/unitLayer.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
  const byId = id => document.getElementById(id);
  const results = byId('results');
  const pairMode = byId('mode-pair');
  const number = id => { const value = parseFloat(byId(id).value); return Number.isFinite(value) ? value : null; };
  const projectTrays = () => { const trays = getTrays(); return Array.isArray(trays) ? trays : []; };
  let shown = null;
  let picture = null;

  // ---- The form ----
  function showMode() {
    const pair = pairMode.checked;
    byId('pair-form').hidden = !pair;
    byId('pair-sketch').hidden = !pair;
    byId('project-options').hidden = pair;
    byId('pair-apart-row').hidden = byId('pair-crossing').checked;
    const count = projectTrays().length;
    byId('project-count').textContent = count ? `${count} tray${count === 1 ? '' : 's'} in the Raceway Schedule.` : 'No trays in the Raceway Schedule yet.';
  }
  if (!projectTrays().length) { pairMode.checked = true; byId('mode-project').checked = false; }
  ['mode-project', 'mode-pair', 'pair-crossing'].forEach(id => byId(id).addEventListener('change', showMode));
  const sketch = followUnits(createInputSketch({ host: byId('pair-sketch'), ...pairSketch }));
  linkFieldsToProject({ fields: { clearance: { record: defaultValue(3, 'in', 'The space NEMA VE 2 recommends beside a tray for work on it.') } } });
  showMode();
  sketch.refresh();

  // ---- The check ----
  const PAIR_FIELDS = { widthA: 'width-a', depthA: 'depth-a', bottomA: 'bottom-a', widthB: 'width-b', depthB: 'depth-b', bottomB: 'bottom-b', apart: 'pair-apart' };

  /** @param {(title: string, text: string, fieldId: string) => void} [fail] */
  function calculate(fail = failBeside) {
    const pair = pairMode.checked;
    const clearanceIn = number('clearance');
    const crossing = byId('pair-crossing').checked;
    const positive = (id, words) => [id, pair && !(number(id) > 0), `Enter the ${words}, more than 0.`];
    if (firstProblem(fail, [
      ['clearance', clearanceIn === null || clearanceIn < 0, 'Enter the clearance you want, 0 or more.'],
      positive('width-a', 'inside width of tray A'), positive('depth-a', 'depth of tray A'), ['bottom-a', pair && number('bottom-a') === null, 'Enter the height of the bottom of tray A.'],
      positive('width-b', 'inside width of tray B'), positive('depth-b', 'depth of tray B'), ['bottom-b', pair && number('bottom-b') === null, 'Enter the height of the bottom of tray B.'],
      ['pair-apart', pair && !crossing && !(number('pair-apart') >= 0), 'Enter the distance between the center lines.'],
    ])) return;
    const trays = pair ? typedPair(key => (key === 'crossing' ? crossing : number(PAIR_FIELDS[key]))) : projectTrays();
    draw({ trays, pair, clearanceIn, report: detectClashes(trays, { clearanceFt: clearanceIn / 12 }), when: new Date() });
  }

  function draw(run) {
    shown = run;
    const { trays, pair, clearanceIn, report } = run;
    const withSoft = byId('showSoft').checked;
    const listed = worstFirst(report.clashes).filter(clash => withSoft || clash.severity === CLASH_SEVERITY.HARD);
    run.listed = listed;
    const hidden = report.clashes.length - listed.length;
    results.innerHTML = `<div id="clash-answer" data-units-text="in"></div>
      ${pair ? '' : `<div id="clash-picture" class="clash-picture"></div>
      ${clashTableHtml(listed, report.stats)}
      ${hidden && !withSoft ? `<p class="field-hint">${hidden} pair${hidden === 1 ? ' is' : 's are'} closer than the clearance and not listed. Tick the box above to see ${hidden === 1 ? 'it' : 'them'}.</p>` : ''}
      ${clashSummaryHtml(report.stats, clearanceIn)}`}`;
    renderAnswer(byId('clash-answer'), buildAnswer(describeClashes(report, { clearanceIn, pair })), { onAction: () => { pairMode.checked = true; byId('mode-project').checked = false; pairMode.dispatchEvent(new Event('change', { bubbles: true })); } });
    picture?.stop();
    picture = null;
    const host = byId('clash-picture');
    if (host) picture = drawAtWidth(host, width => { const node = clashViews(trays, listed, { width }); host.innerHTML = node ? toMarkup(node) : ''; }, { min: 280, max: 960 });
    byId('export-btn').disabled = pair || !report.stats.pairs;
    byId('print-btn').disabled = false;
  }

  byId('runBtn').addEventListener('click', () => calculate());
  recalculateOnInput({ regions: ['results'], run: ['runBtn'], exports: ['export-btn'], recalculate: calculate });
  onUnitsChange(() => { if (shown && results.innerHTML) draw(shown); });
  on(STORAGE_KEYS.trays, () => { showMode(); if (shown && !shown.pair && results.innerHTML) calculate(() => {}); });
  byId('export-btn').addEventListener('click', () => { if (shown) saveTextFile('clash-list.csv', clashCsv(shown.listed, shown.report.stats, shown.clearanceIn, shown.when)); });
  byId('print-btn').addEventListener('click', () => window.print());
});
