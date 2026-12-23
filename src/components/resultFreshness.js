import { getResultScopes } from './resultFreshnessRegistry.js';
import { showAnswer } from './showAnswer.js';

/**
 * Keeps a result on screen only while it belongs to the inputs above it.
 *
 * A scope is a set of inputs, the elements their result is drawn in (regions), and the controls
 * that run it. When an input of the scope changes:
 *   - with `recalculate`, the page works the result out again at once;
 *   - otherwise, or when the inputs can't be calculated, the regions are hidden and a note says
 *     "Inputs changed. Run again." The controls that export the result are blocked too.
 * The regions come back when the page draws a new result in them. A run that someone asked for brings the answer into
 * view (showAnswer.js).
 *
 * Pages declare their scopes in resultFreshnessRegistry.js. Quick calculators call
 * recalculateOnInput() instead. The banner of studyLifecycle.js is separate: it compares the
 * saved study with the project. RESULT_FRESHNESS_EVENT keeps the two, and the line that offers
 * to save a result (unsavedResultLine.js), saying the same thing.
 */

/** Sent on `document` when a result goes out of date or matches again. */
export const RESULT_FRESHNESS_EVENT = 'ctr:result-freshness';

const OUTDATED = 'data-result-outdated';
export const OUTDATED_TITLE = 'Inputs changed. Run again.';
const OUTDATED_REASON = 'The last result is hidden, because it belongs to other inputs.';
const INPUTS = 'input,select,textarea,[contenteditable="true"]';
// Labels, filters, the review panels and marked view controls don't change a result.
const NOT_INPUTS = [
  'input[type="search"]', '[id$="label" i]', '[id*="filter" i]',
  '[id^="study-approval"] *', '[id^="study-basis"] *', '[id^="study-review"] *',
  '[data-study-lifecycle-ignore]', '[data-study-lifecycle-ignore] *',
].join(',');

// The review form in the page is not the form of the study.
const NOT_STUDY_FORMS = '.study-review-panel *';

const scopes = [];
let listening = false;

const byId = id => document.getElementById(id);
const main = () => document.querySelector('main') || document.body;

const elementsOf = ids => (ids || []).map(byId).filter(Boolean);
const regionsOf = scope => [...elementsOf(scope.regions), ...elementsOf(scope.companions)];

/**
 * True when a result is drawn. Companions, such as a gauge, don't count: they are there from the
 * start. Neither does a starting hint, marked data-no-result in the page.
 */
function hasResult(scope) {
  return elementsOf(scope.regions).some(region => !region.hidden && !region.classList.contains('hidden')
    && !region.querySelector('[data-no-result]') && Boolean(region.childElementCount || region.textContent.trim()));
}

function noteFor(scope, region) {
  // Regions that stand next to each other share one note.
  const regions = regionsOf(scope);
  const first = regions.find(item => item.parentElement === region.parentElement && item.hasAttribute(OUTDATED));
  return first ? scope.notes.get(first) : null;
}

function writeNote(note, reason) {
  const [title, detail] = note.children;
  title.textContent = OUTDATED_TITLE;
  detail.textContent = ` ${reason || OUTDATED_REASON}`;
}

function setOutdated(scope, region, reason) {
  const existing = noteFor(scope, region);
  if (existing) writeNote(existing, reason);
  region.setAttribute(OUTDATED, 'true');
  // A note can't stand between the parts of a table.
  if (existing || region.matches('tbody') || (scope.companions?.includes(region.id) && !scope.noted?.includes(region.id))) return;
  const note = document.createElement('div');
  note.className = 'result-outdated';
  note.setAttribute('role', 'status');
  note.append(document.createElement('strong'), document.createElement('span'));
  writeNote(note, reason);
  region.insertAdjacentElement('beforebegin', note);
  scope.notes.set(region, note);
}

function setFresh(scope, region) {
  region.removeAttribute(OUTDATED);
  const note = scope.notes.get(region);
  if (!note) return;
  scope.notes.delete(region);
  // Hand a shared note to a neighbour that is still outdated.
  const neighbour = regionsOf(scope).find(item => item.parentElement === region.parentElement && item.hasAttribute(OUTDATED));
  if (neighbour) scope.notes.set(neighbour, note);
  else note.remove();
}

function blockExports(scope, blocked) {
  elementsOf(scope.exports).forEach(control => {
    if (blocked && control.dataset.resultOutdatedDisabled !== 'true') {
      control.dataset.resultOutdatedDisabled = 'true';
      control.dataset.resultOutdatedPrevious = String(control.disabled);
      control.disabled = true;
      control.title = OUTDATED_TITLE;
    } else if (!blocked && control.dataset.resultOutdatedDisabled === 'true') {
      // The page may have switched the control on itself after the run.
      if (control.disabled) control.disabled = control.dataset.resultOutdatedPrevious === 'true';
      control.removeAttribute('title');
      delete control.dataset.resultOutdatedDisabled;
      delete control.dataset.resultOutdatedPrevious;
    }
  });
}

function announceFreshness(outdated) {
  document.dispatchEvent(new CustomEvent(RESULT_FRESHNESS_EVENT, { detail: { outdated } }));
}

const isOutdated = scope => regionsOf(scope).some(region => region.hasAttribute(OUTDATED));

/** The elements that hold the inputs of the results this page hides because they changed. */
export const outdatedInputHosts = () => scopes.filter(isOutdated).map(inputHost).filter(Boolean);

function refresh(scope, reason) {
  const outdated = scope.changed && hasResult(scope);
  regionsOf(scope).forEach(region => {
    if (outdated) setOutdated(scope, region, reason);
    else setFresh(scope, region);
  });
  blockExports(scope, outdated);
  announceFreshness(outdated);
}

/** Tell studyLifecycle.js that a result which isn't saved matches the inputs again. */
function announceFresh() {
  document.dispatchEvent(new CustomEvent('ctr:study-ephemeral-complete', { detail: { matchesInputs: true } }));
}

function recalculate(scope) {
  const regions = regionsOf(scope);
  // A result that redraws on every key would be read out on every key.
  const live = regions.map(region => region.getAttribute('aria-live'));
  regions.forEach(region => region.setAttribute('aria-live', 'off'));
  let problem = null;
  try {
    scope.recalculate((title, message) => { problem = message || title || OUTDATED_REASON; });
  } catch (error) {
    problem = error.message;
  }
  setTimeout(() => regions.forEach((region, index) => {
    if (live[index] === null) region.removeAttribute('aria-live');
    else region.setAttribute('aria-live', live[index]);
  }), 0);
  scope.changed = problem !== null;
  refresh(scope, problem);
  if (!scope.changed) announceFresh();
}

function inputsChanged(scope) {
  scope.changed = true;
  // From here on the page draws because of an edit, and that must not move it under the hands of the one who types.
  scope.asked = false;
  if (scope.recalculate && hasResult(scope)) recalculate(scope);
  else refresh(scope);
}

const inputHost = scope => (scope.inputs ? document.querySelector(scope.inputs) : main());

function isInputOf(scope, target) {
  if (!target?.matches?.(INPUTS) || target.matches(NOT_INPUTS)) return false;
  if (!inputHost(scope)?.contains(target) || scope.ignore?.includes(target.id)) return false;
  return !regionsOf(scope).some(region => region.contains(target));
}

function fingerprint(scope) {
  const host = inputHost(scope);
  if (!host) return '';
  return JSON.stringify([...host.querySelectorAll(INPUTS)]
    .filter(input => isInputOf(scope, input))
    .map(input => (input.type === 'checkbox' || input.type === 'radio' ? input.checked : input.value)));
}

function isRunControl(scope, target) {
  return (scope.run || []).some(id => byId(id)?.contains(target));
}

/** A run starts now: inputs that the page itself rewrites while it runs are not a change. */
function runStarted(scope) {
  scope.changed = false;
  scope.running = true;
  scope.asked = true;
  setTimeout(() => {
    scope.running = false;
    // The page has taken its result away itself, so there is nothing left to warn about.
    if (!hasResult(scope)) regionsOf(scope).forEach(region => setFresh(scope, region));
    // The run drew nothing, for example because an input was refused. What is hidden stays hidden.
    if (isOutdated(scope)) blockExports(scope, true);
  }, 0);
}

/** Hide at once: the capture phase comes before the page's own handlers. */
function handleInputFirst(event) {
  scopes.filter(scope => !scope.recalculate && !scope.running && isInputOf(scope, event.target)).forEach(inputsChanged);
}

/** Calculate last: the page's own handlers may first fill in inputs that depend on this one. */
function handleInputLast(event) {
  scopes.filter(scope => scope.recalculate && !scope.running && isInputOf(scope, event.target)).forEach(inputsChanged);
}

function handleClick(event) {
  const target = event.target?.closest?.('button,input[type="button"],input[type="submit"],a,[role="button"],[role="radio"]');
  if (!target) return;
  scopes.forEach(scope => {
    if (isRunControl(scope, target)) {
      runStarted(scope);
    } else if (inputHost(scope)?.contains(target)) {
      // Removing a row, adding one or filling the form from the project changes inputs too.
      const before = fingerprint(scope);
      const drawings = scope.drawings;
      const changes = scope.changedBy?.includes(target.id);
      setTimeout(() => {
        if (!scope.running && scope.drawings === drawings && (changes || fingerprint(scope) !== before)) inputsChanged(scope);
      }, 0);
    }
  });
}

/** Enter runs a page without a form too, as it does where there is one. */
function handleEnter(event) {
  const field = event.target;
  if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || !field?.matches?.('input:is([type="number"], [type="text"]):not([list])') || field.closest('form')) return;
  const scope = scopes.find(item => item.run && isInputOf(item, field) && elementsOf(item.run).some(isShown));
  if (scope) elementsOf(scope.run).find(isShown).click();
}
const isShown = control => !control.disabled && Boolean(control.getClientRects?.().length);

function handleSubmit(event) {
  if (event.target.closest(NOT_STUDY_FORMS)) return;
  scopes.filter(scope => inputHost(scope)?.contains(event.target)).forEach(runStarted);
}

function handleReset(event) {
  scopes.filter(scope => inputHost(scope)?.contains(event.target))
    .forEach(scope => setTimeout(() => inputsChanged(scope), 0));
}

// resultAutoSummary.js adds its bar to a table a moment after the page drew it. That is not a new result.
const isSummaryBar = node => node.nodeType === 1 && Boolean(node.closest('[data-auto-summary]'));
const onlySummaryBars = changes => changes.length > 0 && changes.every(({ target, addedNodes, removedNodes }) => isSummaryBar(target)
  || (addedNodes.length + removedNodes.length > 0 && [...addedNodes, ...removedNodes].every(isSummaryBar)));

function regionDrawn(scope, region, changes) {
  if (onlySummaryBars(changes)) return;
  scope.drawings += 1;
  // Drawn after another edit, for example by a slow run: it belongs to the older inputs.
  if (scope.changed) {
    refresh(scope);
    return;
  }
  setFresh(scope, region);
  if (scope.asked && hasResult(scope)) {
    scope.asked = false;
    globalThis.requestAnimationFrame?.(() => showAnswer(elementsOf(scope.regions)));
  }
  // A run may leave a companion as it was, such as an empty warnings panel.
  if (scope.regions.includes(region.id)) elementsOf(scope.companions).forEach(item => setFresh(scope, item));
  if (!isOutdated(scope)) {
    blockExports(scope, false);
    if (listening) announceFresh();
    announceFreshness(false);
  }
}

function listen() {
  if (listening) return;
  listening = true;
  ['input', 'change'].forEach(type => {
    document.addEventListener(type, handleInputFirst, true);
    window.addEventListener(type, handleInputLast);
  });
  document.addEventListener('click', handleClick, true);
  document.addEventListener('submit', handleSubmit, true);
  document.addEventListener('keydown', handleEnter);
  document.addEventListener('reset', handleReset, true);
}

function watch(definition) {
  const scope = { ...definition, changed: false, running: false, asked: false, drawings: 0, notes: new Map() };
  scopes.push(scope);
  regionsOf(scope).forEach(region => {
    new MutationObserver(changes => regionDrawn(scope, region, changes)).observe(region, { childList: true, characterData: true, subtree: true });
  });
  // Pages fill in saved inputs while they load. That isn't a change.
  if (document.readyState === 'complete') listen();
  else window.addEventListener('load', () => setTimeout(listen, 0), { once: true });
  return scope;
}

/**
 * Calculate again on every change once the page shows a result.
 *
 * @param {object} definition
 * @param {string[]} definition.regions  Ids of the elements the result is drawn in
 * @param {string[]} [definition.companions] Ids of elements hidden along with it, such as a gauge
 * @param {string[]} [definition.noted]   Companions far from the result, which get a note of their own
 * @param {(fail: (title: string, message?: string) => void) => void} definition.recalculate
 *   Reads the inputs and draws the result, or calls fail with what is wrong with them
 * @param {string[]} [definition.run]     Ids of the controls that run the calculation
 * @param {string} [definition.inputs]    Selector of the element that holds the inputs
 * @param {string[]} [definition.ignore]  Ids of inputs that don't change the result
 * @param {string[]} [definition.exports] Ids of controls that export the result
 */
export function recalculateOnInput(definition) {
  return watch(definition);
}

/** Watch the results that this page declares in the registry. */
export function initResultFreshness(href) {
  return getResultScopes(href).map(watch);
}
