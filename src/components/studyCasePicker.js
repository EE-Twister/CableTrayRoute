/**
 * The cases of the study on this page, such as GEN-1 and GEN-2, under its
 * title: which one is shown, its main result, and whether it is current.
 * Every page of src/studyCases.mjs gets it from the shared shell (site.js).
 *
 * The form and the result on the page belong to the shown case. Changing the
 * case stores what is typed with the case that is left, and opens the page
 * again on the other one. The page restores its result as it always does, and
 * the fields are then put back from the case (src/pageInputCarryOver.mjs).
 */
import { STORAGE_KEYS, getStudyAssessment, hasNamedProjectContext, isRemoteChange, on } from '../../dataStore.mjs';
import { readProjectSessionValue, removeProjectSessionValue, writeProjectSessionValue } from '../../projectStorage.js';
import { describeCaseState, headlineResult, worstCaseState } from '../../analysis/studyCaseView.mjs';
import { caseNameProblem, caseSetForPage, getShownCase, isNamedSet, setShownCase, suggestCaseName } from '../studyCases.mjs';
import {
  activateCase, createCase, describeCase, getAssessedStudyCases, getCaseSet, getStudyCaseList, keepActiveInputs, keepsInputs, removeCase
} from '../studyCaseStore.mjs';
import { readPageInputs, writePageInputs } from '../pageInputCarryOver.mjs';
import { noteOpenedRows } from '../pageInputRows.mjs';
import { pageFileName } from '../utils/pageName.js';
import { openModal } from './modal.js';
import { RESULT_FRESHNESS_EVENT } from './resultFreshness.js';
import { haveStudyInputsChanged, listChangedStudies, markStudyInputsChanged, withoutInputTracking } from './studyLifecycle.js';
import { openCaseComparison } from './studyCaseTable.js';

const PICKER_ID = 'study-cases';
const NOTICE_KEY = 'ctrStudyCaseNotice';
const STYLES = `
.study-cases{border:1px solid var(--border-color);border-radius:var(--radius-sm,6px);padding:.6rem .8rem;margin:.75rem 0;background:var(--color-surface);color:var(--text-color)}
.study-cases__bar{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem .6rem}
.study-cases__title{font-weight:700;margin:0;font-size:1rem;flex:1 1 8rem}
.study-cases__list{display:flex;flex-wrap:wrap;gap:.5rem;list-style:none;margin:.55rem 0 0;padding:0}
.study-cases__list li{margin:0;flex:0 1 auto;max-width:100%}
.study-case{display:grid;gap:.15rem;text-align:left;font:inherit;min-width:9rem;max-width:100%;padding:.45rem .7rem;border:1px solid var(--color-control-border,var(--border-color));border-radius:var(--radius-sm,6px);background:var(--color-surface-strong);color:var(--text-color);cursor:pointer;overflow-wrap:anywhere}
.study-case:hover{border-color:var(--primary-color)}
.study-case:focus-visible{outline:3px solid var(--focus-ring-color);outline-offset:2px}
.study-case[aria-current="true"]{border:2px solid var(--primary-color);box-shadow:inset 0 3px 0 var(--primary-color);cursor:default}
.study-case__name{font-weight:700}
.study-case__shown,.study-case__result,.study-cases__note{font-size:.85rem;color:var(--color-text-muted,var(--text-color))}
.study-case__state{font-size:.8rem;justify-self:start;border-radius:999px;padding:.05rem .5rem;border:1px solid currentColor}
.study-case__state--current{color:var(--success-text);background:var(--success-bg)}
.study-case__state--stale,.study-case__state--changed,.study-case__state--incomplete{color:var(--warning-text);background:var(--warning-bg)}
.study-cases__note{margin:.45rem 0 0;white-space:pre-line}
.study-cases__status:empty{display:none}
.study-cases__status{margin:.45rem 0 0;font-size:.9rem}
.study-cases__status--problem{color:var(--error-text);background:var(--error-bg);padding:.4rem .6rem;border-radius:var(--radius-sm,6px)}
body.sleek .study-cases{margin:0;padding:0;border:0;background:none}body.sleek .study-cases__title{flex:0 1 auto;font-size:.9rem;font-weight:550}
@media print{.study-cases .btn,.study-case:not([aria-current="true"]){display:none}}
@media (max-width:520px){.study-cases__list,.study-cases__list li,.study-case{width:100%}}
`;

/** The set of cases of this page, or null. */
let definition = null;
let leaving = false;
/** Assessing a case compares it with the whole project, so it waits until the page is drawn. @type {Map<string, any>} */
const states = new Map();
let assessTimer = null;

const main = () => document.querySelector('main') || document.body;
const isCondition = () => definition.kind === 'condition';
const word = () => (isCondition() ? 'condition' : 'case');

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, onClick, { className = 'btn secondary-btn', label = '' } = {}) {
  const node = element('button', className, text);
  node.type = 'button';
  if (label) node.setAttribute('aria-label', label);
  node.addEventListener('click', onClick);
  return node;
}

/** What is typed on the page now, to keep with the case. */
function readInputs() {
  const changed = listChangedStudies();
  return {
    fields: readPageInputs(main()),
    changedStudies: changed.length || !haveStudyInputsChanged() ? changed : [...definition.studyKeys],
    savedAt: new Date().toISOString()
  };
}

/* ---------- state of each case ---------- */

function activeState() {
  const changed = listChangedStudies();
  const [first] = getCaseLists();
  return worstCaseState(first.map(({ studyKey, entry }) => describeCaseState(
    entry.result, getStudyAssessment(studyKey), changed.includes(studyKey) || (!changed.length && definition.studyKeys.length === 1 && haveStudyInputsChanged())
  )));
}

/** For each case, the active one first, what it holds under each study key. */
function getCaseLists(read = getStudyCaseList) {
  const lists = definition.studyKeys.map(studyKey => read(studyKey).map(entry => ({ studyKey, entry })));
  return lists[0].map((_, index) => lists.map(list => list[index]));
}

function assessOtherCases() {
  assessTimer = null;
  getCaseLists(getAssessedStudyCases).forEach(parts => {
    states.set(parts[0].entry.id, worstCaseState(parts.map(({ entry }) => describeCaseState(entry.result, entry.assessment, entry.inputsChanged))));
  });
  render();
}

function assessLater() {
  if (getCaseSet(definition).cases.length < 2) return;
  clearTimeout(assessTimer);
  assessTimer = setTimeout(assessOtherCases, 150);
}

const resultOf = parts => parts.map(({ studyKey, entry }) => headlineResult(studyKey, entry.result)).find(Boolean) || '';

/* ---------- drawing ---------- */

function caseButton(entry, parts, active) {
  const state = active ? activeState() : states.get(entry.id);
  const node = element('button', 'study-case');
  node.type = 'button';
  node.dataset.caseId = entry.id;
  if (active) node.setAttribute('aria-current', 'true');
  node.append(element('span', 'study-case__name', entry.name));
  node.append(element('span', 'study-case__result', resultOf(parts) || 'No result'));
  const chip = element('span', `study-case__state study-case__state--${state?.key || 'unknown'}`, state ? `${state.icon} ${state.text}` : 'Checking');
  chip.title = state?.detail || '';
  node.append(chip);
  if (active) node.append(element('span', 'study-case__shown', 'Shown on this page'));
  else node.addEventListener('click', () => change(() => activateCase(definition, entry.id, readInputs()), entry.name));
  return node;
}

function buildPicker() {
  const picker = document.getElementById(PICKER_ID) || element('section', 'study-cases');
  if (picker.isConnected) return picker;
  picker.id = PICKER_ID;
  // Not an input of the study: its buttons and text must not read as a change.
  picker.setAttribute('data-study-lifecycle-ignore', '');
  picker.setAttribute('aria-label', `${isCondition() ? 'Operating conditions' : 'Cases'} of ${definition.label}`);
  const content = element('div', 'study-cases__content');
  const status = element('p', 'study-cases__status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  picker.append(content, status);
  const heading = main().querySelector('h1');
  const header = heading?.closest('header') || heading;
  if (header) header.insertAdjacentElement('afterend', picker);
  else main().prepend(picker);
  return picker;
}

function say(message, { problem = false } = {}) {
  const status = buildPicker().querySelector('.study-cases__status');
  status.classList.toggle('study-cases__status--problem', problem);
  // A screen reader only reads out text that arrives in a status already on the page.
  setTimeout(() => { status.textContent = message; }, 0);
}

let drawn = '';

function render() {
  if (!definition || leaving) return;
  const set = getCaseSet(definition);
  const lists = getCaseLists();
  const partsOf = id => lists.find(parts => parts[0].entry.id === id);
  // Typing sends an event for every key: draw only what differs, so the focus stays where it is.
  const picture = JSON.stringify([set.cases.map(({ id, name, note }) => [id, name, note, resultOf(partsOf(id)), states.get(id)?.key]), set.active, activeState().key]);
  if (picture === drawn && document.getElementById(PICKER_ID)) return;
  drawn = picture;
  const picker = buildPicker();
  const content = picker.querySelector('.study-cases__content');
  const focused = content.contains(document.activeElement) ? document.activeElement?.dataset : null;
  const single = !isNamedSet(set);
  const active = set.cases.find(entry => entry.id === set.active);
  const bar = element('div', 'study-cases__bar');
  const addText = isCondition() ? 'Add operating condition' : 'New case';
  if (single) {
    bar.append(element('p', 'study-cases__title', isCondition() ? 'One operating condition' : active.name));
    if (!isCondition()) bar.append(element('span', 'study-case__result', 'Keep two options side by side and compare them.'));
    bar.append(button(addText, () => askForCase()));
    content.replaceChildren(bar);
  } else {
    bar.append(element('p', 'study-cases__title', isCondition() ? 'Operating conditions' : 'Cases'));
    bar.append(button(addText, () => askForCase()));
    if (set.cases.length > 1) bar.append(button('Compare', () => compare()));
    bar.append(button('Duplicate', () => askForCase({ copy: true }), { label: `Duplicate ${active.name}` }));
    bar.append(button('Edit name and note', () => askForDescription(active), { label: `Edit the name and note of ${active.name}` }));
    if (set.cases.length > 1) bar.append(button('Delete', () => askToDelete(active), { className: 'btn btn-danger', label: `Delete ${active.name}` }));
    const list = element('ul', 'study-cases__list');
    list.setAttribute('role', 'list');
    set.cases.forEach(entry => {
      const item = element('li');
      item.append(caseButton(entry, partsOf(entry.id), entry.id === set.active));
      list.append(item);
    });
    content.replaceChildren(bar, list, ...(active.note ? [element('p', 'study-cases__note', `Note: ${active.note}`)] : []));
  }
  if (focused?.caseId) [...content.querySelectorAll('[data-case-id]')].find(node => node.dataset.caseId === focused.caseId)?.focus();
}

/* ---------- changing ---------- */

const pageAndProject = () => ({ page: pageFileName(), project: window.currentProjectId || '' });

function reopen(message) {
  writeProjectSessionValue(NOTICE_KEY, { ...pageAndProject(), message });
  location.reload();
}

/** Run a change that shows another case, and open the page again on it. */
async function change(work, name, message = '') {
  if (leaving) return false;
  const left = getCaseSet(definition).cases.find(entry => entry.id === getShownCase(definition.id));
  leaving = true;
  try {
    await work();
  } catch (error) {
    leaving = false;
    console.error('The case could not be changed', error);
    say(error.message, { problem: true });
    drawn = '';
    render();
    return false;
  }
  reopen(message || `Showing ${name}. What you typed is kept with ${left?.name || 'the case before'}.`);
  return true;
}

function field(form, labelText, control, hint = '') {
  const row = element('div', 'modal-form-field');
  const label = element('label', '', labelText);
  control.id = `study-case-${labelText.toLowerCase().replace(/\W+/g, '-')}`;
  label.htmlFor = control.id;
  row.append(label, control);
  if (hint) {
    const note = element('p', 'form-helper-text', hint);
    note.id = `${control.id}-hint`;
    control.setAttribute('aria-describedby', note.id);
    row.append(note);
  }
  form.append(row);
  return control;
}

function nameAndNote(body, controls, { name, note }) {
  const form = element('form', 'modal-form');
  controls.registerForm(form);
  const nameInput = element('input');
  nameInput.type = 'text';
  nameInput.value = name;
  nameInput.maxLength = 60;
  field(form, 'Name', nameInput, isCondition() ? 'For example: Tie closed, or On generator.' : 'For example: GEN-1, or Two 500 kW sets.');
  const noteInput = element('textarea');
  noteInput.setAttribute('rows', '3');
  noteInput.value = note;
  field(form, 'Note', noteInput, 'Optional. It is shown under the cases and in the report.');
  const error = element('p', 'form-field-error');
  error.setAttribute('role', 'alert');
  form.append(error);
  body.append(form);
  const problem = message => {
    error.textContent = message;
    error.classList.toggle('is-visible', Boolean(message));
    if (message) nameInput.setAttribute('aria-invalid', 'true');
    else nameInput.removeAttribute('aria-invalid');
    if (message) nameInput.focus();
  };
  return { form, nameInput, noteInput, problem };
}

async function askForCase({ copy = false } = {}) {
  const set = getCaseSet(definition);
  const active = set.cases.find(entry => entry.id === set.active);
  let parts;
  let choice;
  const answer = await openModal({
    title: copy ? `Duplicate ${active.name}` : isCondition() ? 'Add an operating condition' : 'New case',
    description: copy
      ? 'The copy starts with the same inputs and result. You can then change it without touching the first one.'
      : isCondition()
        ? 'The result on this page is kept under its own name. Change the drawing or the inputs, then run the study again for the new condition.'
        : `What is on this page now stays in ${active.name}. You can switch between the cases at any time.`,
    primaryText: copy ? 'Duplicate' : 'Add',
    render(body, controls) {
      parts = nameAndNote(body, controls, { name: suggestCaseName(set, copy ? active.name : ''), note: copy ? active.note : '' });
      if (!copy) {
        const group = element('fieldset');
        group.append(element('legend', '', 'Start with'));
        [['copy', `The inputs and result of ${active.name}`], ['blank', 'The starting values of this page, with no result']].forEach(([value, text], index) => {
          const label = element('label');
          const radio = element('input');
          radio.type = 'radio';
          radio.name = 'study-case-start';
          radio.value = value;
          radio.checked = index === 0;
          label.style.display = 'block';
          label.append(radio, ` ${text}`);
          group.append(label);
        });
        choice = group;
        parts.form.append(group);
      }
      return parts.nameInput;
    },
    onSubmit() {
      const problem = caseNameProblem(getCaseSet(definition), parts.nameInput.value);
      parts.problem(problem);
      if (problem) return false;
      return {
        name: parts.nameInput.value.trim(),
        note: parts.noteInput.value,
        copy: copy || [...choice.querySelectorAll('input')].find(radio => radio.checked)?.value === 'copy'
      };
    }
  });
  if (!answer) return;
  await change(() => createCase(definition, { ...answer, inputs: readInputs() }), answer.name,
    answer.copy ? `Showing ${answer.name}, a copy of ${active.name}.` : `Showing ${answer.name}. ${active.name} is kept as it was.`);
}

async function askForDescription(entry) {
  let parts;
  const answer = await openModal({
    title: `Name and note of ${entry.name}`,
    primaryText: 'Save',
    render(body, controls) {
      parts = nameAndNote(body, controls, entry);
      return parts.nameInput;
    },
    onSubmit() {
      const problem = caseNameProblem(getCaseSet(definition), parts.nameInput.value, entry.id);
      parts.problem(problem);
      return problem ? false : { name: parts.nameInput.value.trim(), note: parts.noteInput.value };
    }
  });
  if (!answer) return;
  try {
    describeCase(definition, entry.id, answer);
    say(`Saved as ${answer.name}.`);
  } catch (error) {
    say(error.message, { problem: true });
  }
  render();
}

async function askToDelete(entry) {
  const cases = getCaseSet(definition).cases;
  const index = cases.findIndex(item => item.id === entry.id);
  const next = cases[index + 1] || cases[index - 1];
  const confirmed = await openModal({
    title: `Delete ${entry.name}?`,
    description: `Its inputs, its result and its review are deleted from this project. ${next.name} is shown instead. This cannot be undone.`,
    primaryText: `Delete ${entry.name}`,
    secondaryText: `Keep ${entry.name}`
  });
  if (confirmed) await change(() => removeCase(definition, entry.id), next.name, `${entry.name} was deleted. Showing ${next.name}.`);
}

function compare() {
  states.clear();
  const active = getCaseSet(definition).active;
  const lists = getCaseLists(getAssessedStudyCases);
  const inputs = new Map(getCaseSet(definition).cases.map(entry => [entry.id, entry.inputs?.fields || null]));
  openCaseComparison({
    title: `${definition.label}: ${isCondition() ? 'operating conditions' : 'cases'} side by side`,
    word: word(),
    root: main(),
    cases: lists.map(parts => ({
      id: parts[0].entry.id,
      name: parts[0].entry.name,
      note: parts[0].entry.note,
      active: parts[0].entry.active,
      state: parts[0].entry.id === active
        ? activeState()
        : worstCaseState(parts.map(({ entry }) => describeCaseState(entry.result, entry.assessment, entry.inputsChanged))),
      fields: parts[0].entry.id === active ? readPageInputs(main()) : inputs.get(parts[0].entry.id),
      parts: parts.map(({ studyKey, entry }) => ({ studyKey, result: entry.result, runAt: entry.provenance?.capturedAt || '' }))
    }))
  });
}

/* ---------- opening the page ---------- */

const activeInputs = () => {
  const set = getCaseSet(definition);
  const { inputs } = set.cases.find(entry => entry.id === set.active);
  return Array.isArray(inputs?.fields) ? inputs : null;
};

/** The page is drawn and shows the inputs of its case, so from now on a run is the user's. */
let restored = false;

/**
 * Put back what was typed in the shown case. The page's own script has restored
 * its result first. Some pages work the result out again as they open, which
 * saves it and drops what the case held, so `inputs` was read before that.
 */
function restoreInputs(inputs) {
  noteOpenedRows(main());
  if (!inputs) {
    restored = true;
    return;
  }
  withoutInputTracking(() => writePageInputs(main(), inputs.fields));
  // The page starts to listen for changes once it has loaded.
  const finish = () => setTimeout(() => {
    // The result belongs to earlier inputs.
    if (inputs.changedStudies?.length) markStudyInputsChanged(inputs.changedStudies);
    restored = true;
    if (!leaving && !activeInputs()) keepActiveInputs(definition, inputs);
    render();
  }, 0);
  if (document.readyState === 'complete') finish();
  else window.addEventListener('load', finish, { once: true });
}

function showNotice() {
  const notice = readProjectSessionValue(NOTICE_KEY, null);
  if (notice === null) return;
  removeProjectSessionValue(NOTICE_KEY);
  const here = pageAndProject();
  if (notice.page !== here.page || notice.project !== here.project) return;
  say(String(notice.message));
  document.querySelector(`#${PICKER_ID} [aria-current="true"]`)?.focus({ preventScroll: true });
}

/** Another tab, or a colleague, made a different case active: what is on this page is no longer that case. */
function stopWhenCaseChanged() {
  if (leaving || getCaseSet(definition).active === getShownCase(definition.id)) return false;
  leaving = true;
  const set = getCaseSet(definition);
  const active = set.cases.find(entry => entry.id === set.active);
  const picker = buildPicker();
  const notice = element('p', '', `Another tab or a colleague switched this study to ${active.name}. Open it here to go on. Values typed on this page since the last run are not kept.`);
  notice.setAttribute('role', 'alert');
  picker.querySelector('.study-cases__content').replaceChildren(notice, button(`Open ${active.name}`, () => location.reload(), { className: 'btn primary-btn' }));
  // Nothing on the page may be saved into the other case.
  [...main().children].forEach(child => { if (!child.contains(picker)) child.inert = true; });
  return true;
}

function afterRun(detail, meta) {
  if (isRemoteChange(meta) || leaving || !restored || !keepsInputs(definition)) return;
  setTimeout(() => { if (!leaving && getCaseSet(definition).active === getShownCase(definition.id)) keepActiveInputs(definition, readInputs()); }, 0);
}

const WATCHED = ['equipment', 'loads', 'panels', 'cables', 'trays', 'conduits', 'ductbanks', 'oneLine', 'projectMeta', 'designBasis', 'studies', 'studyProvenance'];

export function initStudyCasePicker() {
  definition = caseSetForPage(pageFileName());
  // With no project there is nowhere to keep a second case.
  if (!definition || !hasNamedProjectContext()) return;
  if (!document.getElementById('study-cases-styles')) {
    const style = element('style', '', STYLES);
    style.id = 'study-cases-styles';
    document.head.append(style);
  }
  setShownCase(definition.id, getCaseSet(definition).active);
  const inputs = activeInputs();
  render();
  assessLater();
  on(STORAGE_KEYS.studyCases, () => { if (!stopWhenCaseChanged()) { render(); assessLater(); } });
  on(STORAGE_KEYS.studyProvenance, afterRun);
  WATCHED.forEach(key => on(STORAGE_KEYS[key], () => { render(); assessLater(); }));
  on('scenario', () => {
    states.clear();
    setShownCase(definition.id, getCaseSet(definition).active);
    render();
    assessLater();
  });
  ['input', 'change', 'reset'].forEach(type => document.addEventListener(type, () => setTimeout(render, 0)));
  document.addEventListener(RESULT_FRESHNESS_EVENT, render);
  // The page's own script restores its saved result and its rows first.
  setTimeout(() => { restoreInputs(inputs); showNotice(); render(); }, 0);
}
