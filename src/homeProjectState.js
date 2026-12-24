/**
 * Home, with a project open: its main results as tiles, the plant with the chosen one drawn on it, the studies that
 * need a run, and how far each step is. Loaded after the page has drawn.
 */
import { getCables, getLoads, getOneLine, getStudies, getStudyAssessments } from '../dataStore.mjs';
import { onProjectChange } from '../projectStorage.js';
import { buildWorkflowFlow } from '../analysis/workflowFlow.mjs';
import { symbolsOf } from '../analysis/answeredCases.mjs';
import { projectHeadlines } from '../analysis/projectHeadlines.mjs';
import { workflowFlowHtml } from './components/workflowFlow.mjs';
import { buildPlantMap, plantMapSvg, plantNote, plantViewOf } from './components/homePlant.js';
import { escapeText, statusBadgeHtml } from './components/resultViz.mjs';
import { countDashboardStudies, readDashboardStudies } from './dashboardStudies.mjs';
import { readHomeDiagnostics } from './homeDiagnostics.js';
import { readProjectValues } from './projectValues.js';
import { tellRail } from './projectRailState.js';
import { projectScopedLink } from './utils/projectLink.js';
import { getStudyCaseList } from './studyCaseStore.mjs';

const STATUS_WORDS = { pass: 'Within the limit', warn: 'Needs a look', fail: 'Over the limit', info: 'For information', na: 'Not checked' };

/** The chosen tile. It stays while the project changes under it. */
let chosen = '';
let shown = null;

/** "25.3 kA" as a large number with a small unit. A word such as "Not run" stays whole. */
function valueHtml(text) {
  const [, number, unit] = /^([\d.,]+)(.*)$/.exec(text) || [];
  return number ? `${escapeText(number)}<small>${escapeText(unit)}</small>` : escapeText(text);
}

/** An old number stays readable, but grey, struck by no verdict, and named for what it is. */
const headlineHtml = ({ key, label, value, status, note, last }) => `<li class="home-headline home-headline--${status}${last ? ' home-headline--old' : ''}">
  <button type="button" class="home-headline__pick" data-headline="${escapeText(key)}" aria-pressed="false">
    <span class="home-headline__label">${escapeText(label)}</span>
    <strong>${last ? `<span class="sr-only">The last run said </span>${valueHtml(last)}` : valueHtml(value)}</strong>
    ${last ? `<span class="chip chip--na">${escapeText(value)}</span>` : status === 'info' ? '' : statusBadgeHtml(status, STATUS_WORDS[status])}
    <small class="home-headline__note">${escapeText(note)}</small>
  </button>
</li>`;

/** The place that a headline is about, to light it up. */
const placeOf = (headline, places) => places.find(place => headline.note.includes(place.tag))?.tag || '';

function drawPlant() {
  const card = document.getElementById('home-plant');
  const view = document.getElementById('home-plant-view');
  const note = document.getElementById('home-plant-note');
  if (!card || !view || !note || !shown) return;
  const { map, headlines, project } = shown;
  const headline = headlines.find(item => item.key === chosen) || headlines[0];
  document.querySelectorAll('[data-headline]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.headline === headline.key)));
  const drawn = plantViewOf(headline.key, map, { ...project, headline });
  const link = `<a href="${escapeText(projectScopedLink(headline.href))}">${escapeText({ load: 'Open the Load List', tray: 'Open the Raceway Schedule' }[headline.key] || 'Open the study')}</a>`;
  note.innerHTML = `<b>${escapeText(headline.label)}.</b> ${escapeText(plantNote(headline.key, map, drawn, headline))} ${link}`;
  const places = [...map.places].sort((a, b) => b.tag.length - a.tag.length);
  const lit = headline.key === 'tray' ? '' : placeOf(headline, places);
  view.innerHTML = map.places.length ? plantMapSvg(map, drawn, lit)
    : `<p class="home-plant__empty">${map.total ? `The One-Line has ${map.total} symbols, too many for a picture here.` : 'Nothing is drawn on the One-Line yet. Once it is, the results show here at their places.'} <a href="${escapeText(projectScopedLink('oneline.html'))}">Open the One-Line</a></p>`;
  const place = map.places.find(item => item.tag === lit);
  // On a phone the picture is wider than the screen: start at the place the number is about.
  if (place && view.scrollWidth > view.clientWidth) view.scrollLeft = (place.x / map.width) * view.scrollWidth - view.clientWidth / 2;
}

function drawStudies(studies) {
  const section = document.getElementById('home-studies');
  if (!section) return;
  section.hidden = !studies.run;
  document.getElementById('home-studies-count').innerHTML = `<b>${studies.run - studies.needAttention} of ${studies.run} current.</b>${studies.needAttention ? ` ${studies.needAttention} ${studies.needAttention === 1 ? 'is' : 'are'} out of date, not complete or not confirmed.` : ''}`;
  const names = document.getElementById('home-studies-names');
  names.hidden = !studies.names.length;
  names.querySelector('p').textContent = `${studies.names.join(', ')}.`;
}

function render() {
  const flow = document.getElementById('home-flow');
  const list = document.getElementById('home-headlines');
  if (!flow || !list) return;
  const diagnostics = readHomeDiagnostics();
  const studyRuns = countDashboardStudies(readDashboardStudies());
  const steps = buildWorkflowFlow(diagnostics, { studyRuns });
  flow.innerHTML = workflowFlowHtml(steps);
  tellRail(flow, steps);
  document.getElementById('home-steps')?.toggleAttribute('hidden', false);
  const dashes = document.getElementById('home-step-dashes');
  if (dashes) dashes.innerHTML = steps.map(step => `<i class="progress-dash progress-dash--${step.state}"></i>`).join('');
  drawStudies(studyRuns);
  const components = symbolsOf(getOneLine());
  const project = { studies: getStudies(), assessments: getStudyAssessments(), components, cables: getCables(), loads: getLoads() };
  const headlines = projectHeadlines({
    ...project, trayFill: diagnostics.trayFill, plant: readProjectValues().plant(),
    activeCases: Object.fromEntries(['voltageDropStudy', 'shortCircuit', 'arcFlash'].map(studyKey => {
      const cases = getStudyCaseList(studyKey);
      return [studyKey, { name: cases.find(entry => entry.active)?.name || '', count: cases.length }];
    }))
  });
  const focused = document.activeElement?.dataset?.headline;
  list.innerHTML = headlines.map(headlineHtml).join('');
  if (focused) list.querySelector(`[data-headline="${focused}"]`)?.focus();
  shown = { map: buildPlantMap(components), headlines, project };
  // The fault current is known at every place, so it says most on the plant.
  if (!headlines.some(item => item.key === chosen)) chosen = ['shortCircuit', 'arcFlash', 'load'].find(key => headlines.some(item => item.key === key && !/^(Not run|No loads yet)$/.test(item.value))) || 'load';
  document.getElementById('home-plant').hidden = false;
  drawPlant();
}

let queued = 0;
/** Draws now, and again a moment after the project changes. */
export function showHomeProjectState() {
  render();
  document.getElementById('home-headlines')?.addEventListener('click', event => {
    const button = event.target.closest?.('[data-headline]');
    if (!button) return;
    chosen = button.dataset.headline;
    drawPlant();
  });
  onProjectChange(() => { clearTimeout(queued); queued = setTimeout(render, 150); });
}
