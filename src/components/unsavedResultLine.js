/**
 * The quiet line beside a study result worked out with no project open:
 * "Not saved." and a button that saves it, with what was typed, to a project.
 * Once an input changes the result no longer belongs to what is typed, so the
 * button waits for the next run, as the exports do.
 */
import { hasNamedProjectContext, scratch } from '../../dataStore.mjs';
import { STUDY_SAVED_EVENT } from '../saveShownStudy.mjs';
import { UNSAVED_STUDIES_EVENT, listUnsavedStudyKeys } from '../unsavedStudies.mjs';
import { readPageInputs, takePageInputs, writePageInputs } from '../pageInputCarryOver.mjs';
import { RESULT_FRESHNESS_EVENT } from './resultFreshness.js';
import { haveStudyInputsChanged, withoutInputTracking } from './studyLifecycle.js';
import { pageFileName } from '../utils/pageName.js';

const LINE_ID = 'unsaved-result-line';
const INPUTS_CHANGED = 'Not saved. Inputs changed. Run again before you save.';
// Where the study pages draw their results, for a result no element claims with data-study-result.
const RESULT_AREAS = '#results-section,#results,#study-results';

const mainElement = () => document.querySelector('main') || document.body;
const isShown = element => !element.closest('[hidden],.hidden');

/** The element the line goes above: the part of the page that shows this study's result. */
function resultArea(studyKey) {
  const main = mainElement();
  const claimed = [...main.querySelectorAll(`[data-study-result~="${studyKey}"]`)];
  return claimed.find(isShown) || claimed[0]
    || main.querySelector(RESULT_AREAS)
    || main.querySelector('.study-global-freshness');
}

function ensureLine() {
  const existing = document.getElementById(LINE_ID);
  if (existing) return existing;
  const line = document.createElement('div');
  line.id = LINE_ID;
  line.className = 'unsaved-result-line';
  line.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;margin:.75rem 0';
  const text = document.createElement('span');
  text.setAttribute('role', 'status');
  text.setAttribute('aria-live', 'polite');
  line.appendChild(text);
  return line;
}

function placeLine(line, studyKey) {
  const area = resultArea(studyKey);
  if (area) {
    if (area.previousElementSibling !== line) area.insertAdjacentElement('beforebegin', line);
  } else if (!line.isConnected) {
    const heading = mainElement().querySelector('.page-header,h1');
    if (heading) heading.insertAdjacentElement('afterend', line);
    else mainElement().prepend(line);
  }
}

// A screen reader only reads out text that arrives in a status already on the page.
function say(line, message) {
  setTimeout(() => {
    if (line.firstElementChild.textContent !== message) line.firstElementChild.textContent = message;
  }, 0);
}

function saveButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn secondary-btn';
  button.textContent = 'Save to a project';
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await window.projectManager.saveUnsavedStudies({
        page: pageFileName(),
        fields: readPageInputs(mainElement()),
      });
      updateUnsavedLine();
    } catch (error) {
      console.error('Result could not be saved to a project', error);
      say(document.getElementById(LINE_ID) || ensureLine(), 'Not saved. The project tools did not load. Check your connection and try again.');
      button.disabled = false;
    }
  });
  return button;
}

// Why the last run of this page gave nothing to save, or ''.
let runProblem = '';

function showUnsavedLine(studyKeys) {
  const line = ensureLine();
  placeLine(line, studyKeys[studyKeys.length - 1]);
  if (!line.querySelector('button')) line.appendChild(saveButton());
  const changed = haveStudyInputsChanged();
  line.querySelector('button').disabled = changed || Boolean(runProblem);
  const kept = !changed && !runProblem && Boolean(scratch.describe());
  // The line under the heading then says the same, and its button saves the result too (messages.css).
  line.classList.toggle('is-kept', kept);
  if (runProblem) say(line, `Not saved. ${runProblem}`);
  else if (changed) say(line, INPUTS_CHANGED);
  else if (kept) say(line, 'Not in a project. Kept in this browser with what you typed.');
  else say(line, studyKeys.length > 1
    ? 'Not saved. These results are lost when you leave this page.'
    : 'Not saved. This result is lost when you leave this page.');
}

/** Say again what is true of the results waiting to be saved, if there are any. */
function updateUnsavedLine() {
  const studyKeys = listUnsavedStudyKeys();
  if (studyKeys.length) showUnsavedLine(studyKeys);
}

/** A result the open project could not take stays on the page; say why. */
function showSaveProblem(studyKey, problem) {
  const line = ensureLine();
  placeLine(line, studyKey);
  delete line.dataset.saved;
  line.querySelector('button')?.remove();
  say(line, `Not saved. ${problem}`);
}

/** After the reload that opened the project: fill the page in again and say where the result went. */
function finishSave() {
  const carried = takePageInputs({ page: pageFileName(), project: window.currentProjectId || '' });
  if (!carried) return;
  withoutInputTracking(() => writePageInputs(mainElement(), carried.fields));
  const line = ensureLine();
  placeLine(line, carried.studyKeys?.[carried.studyKeys.length - 1]);
  line.dataset.saved = 'true';
  say(line, `Saved to "${carried.project}".`);
  line.scrollIntoView?.({ block: 'nearest' });
}

/** The line may instead be saying where a result was saved to, which stays true. */
function removeNotSaved() {
  const line = document.getElementById(LINE_ID);
  if (line && line.dataset.saved !== 'true') line.remove();
}

export function initUnsavedResultLine() {
  document.addEventListener(UNSAVED_STUDIES_EVENT, event => {
    const studyKeys = event.detail?.studyKeys || [];
    if (studyKeys.length && !hasNamedProjectContext()) showUnsavedLine(studyKeys);
    else removeNotSaved();
  });
  document.addEventListener(STUDY_SAVED_EVENT, event => {
    runProblem = event.detail.problem;
    if (!hasNamedProjectContext() && listUnsavedStudyKeys().length) updateUnsavedLine();
    else if (runProblem) showSaveProblem(event.detail.studyKey, runProblem);
    else if (hasNamedProjectContext()) removeNotSaved();
  });
  document.addEventListener(RESULT_FRESHNESS_EVENT, updateUnsavedLine);
  ['input', 'change', 'reset'].forEach(type => document.addEventListener(type, updateUnsavedLine));
  // The page's own script has to restore its saved result and its rows first.
  setTimeout(finishSave, 0);
}
