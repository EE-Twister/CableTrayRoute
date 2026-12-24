import {
  STORAGE_KEYS,
  getStudyAssessment,
  getStudyProvenance,
  hasNamedProjectContext,
  on as onDataStoreChange,
} from '../../dataStore.mjs';
import { pageFileName } from '../utils/pageName.js';
import {
  getStudyLifecycleRoute,
} from './studyLifecycleRegistry.js';
import { RESULT_FRESHNESS_EVENT, initResultFreshness, outdatedInputHosts } from './resultFreshness.js';
import { getResultScopes } from './resultFreshnessRegistry.js';
import { drawStudyNotice, markStaleResults, studyNoticeContent } from './studyChangeNotice.js';
import { describeStudyChanges } from '../../analysis/studyChanges.mjs';

const SHELL_CONTROL_IDS = new Set([
  'theme-select',
  'compact-toggle',
  'unit-select',
  'import-project-input',
]);

const lifecycleState = {
  route: null,
  dirty: false,
  dirtyByStudyKey: {},
  ephemeralDirty: false,
  ephemeralRunFingerprint: null,
  lastInputChangeAt: 0,
  lastInputChangeAtByStudyKey: {},
  banner: null,
  lastProvenance: {},
  /** What a page found changed in its own fields since the saved run, by study. */
  fieldChanges: {},
};

function mainElement() {
  return document.querySelector('main') || document.getElementById('main-content');
}

function assessmentState(assessment) {
  if (!assessment?.present) return null;
  if (assessment.freshness === 'stale') return 'stale';
  // In the order of describeStudyChanges(), so the notice and the lines below it use one word.
  if (assessment.freshness === 'unknown') return 'unknown';
  if (assessment.validity?.state === 'unevaluated' || assessment.validity?.state === 'unknown') return 'incomplete';
  if (assessment.validity?.state === 'partial') return 'incomplete';
  if (assessment.eligible === false) return 'incomplete';
  return 'current';
}

export function summarizeStudyAssessments(assessments, { dirty = false } = {}) {
  if (!assessments.length) return { state: null, assessments };
  const states = assessments.map(item => item.dirty ? 'stale' : assessmentState(item.assessment));
  let state = 'current';
  if (states.includes('stale')) state = 'stale';
  else if (states.includes('incomplete')) state = 'incomplete';
  else if (states.includes('unknown')) state = 'unknown';
  if (dirty) state = 'stale';
  return { state, assessments };
}

/** A result that the project calls current is still old when the page's own fields hold other values now. */
function withFieldChanges(assessment, items) {
  if (!items?.length || !assessment?.present) return assessment;
  const { items: known = [], total = known.length, unnamed = false } = assessment.changes || {};
  const added = items.filter(item => !known.includes(item));
  return {
    ...assessment, freshness: 'stale', eligible: false, reasons: [...(assessment.reasons || []), 'page_fields_changed'],
    changes: { items: [...added, ...known], total: total + added.length, unnamed },
  };
}

/**
 * Say in the page's one notice which of its fields hold other values than the saved run had.
 * @param {string} studyKey @param {string[]} items whole sentences; none takes it back
 */
export function reportFieldChanges(studyKey, items) {
  lifecycleState.fieldChanges[studyKey] = items;
  refreshStudyLifecycle();
}

function aggregateAssessments(route, resultKeys = route.resultKeys) {
  const hidden = studiesWithHiddenResult(route);
  const assessments = resultKeys.map(studyKey => ({
    studyKey,
    assessment: withFieldChanges(getStudyAssessment(studyKey), lifecycleState.fieldChanges[studyKey]),
    dirty: lifecycleState.dirtyByStudyKey[studyKey] === true || hidden.has(studyKey),
  })).filter(item => item.assessment?.present || resultKeys.length === 1 || !route.optionalResultKeys?.includes(item.studyKey));
  const present = assessments.filter(item => item.assessment?.present);
  const aggregate = summarizeStudyAssessments(present);
  // A route can declare several result keys while only one has been saved.
  // That is still an unknown aggregate: an export must not treat the saved
  // subset as a complete current study.
  if (assessments.some(item => !item.assessment?.present)
      && (aggregate.state === null || aggregate.state === 'current')) {
    return { ...aggregate, state: 'unknown', assessments };
  }
  return { ...aggregate, assessments };
}

function ensureBanner() {
  if (lifecycleState.banner?.isConnected) return lifecycleState.banner;
  const banner = document.createElement('section');
  banner.className = 'study-global-freshness';
  // "length went from 95 to 1200 ft" follows the Units setting too.
  banner.dataset.unitsText = 'ft in lb/ft in2 psf mph';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  const main = mainElement();
  // A page can keep a place for the notice beside its result.
  const slot = main?.querySelector('[data-study-notice-slot]');
  if (slot) {
    slot.replaceChildren(banner);
    lifecycleState.banner = banner;
    return banner;
  }
  const anchor = document.getElementById('study-cases')
    || main?.querySelector(':scope > .page-header')
    || main?.querySelector('h1')?.closest('header')
    || main?.querySelector('h1');
  if (anchor) anchor.insertAdjacentElement('afterend', banner);
  else main?.prepend(banner);
  lifecycleState.banner = banner;
  return banner;
}

function renderBanner(route, aggregate) {
  const existing = document.querySelector('.study-global-freshness[data-study-lifecycle="true"]');
  if (!aggregate.state || route.mode === 'ephemeral') {
    existing?.remove();
    lifecycleState.banner = null;
    return;
  }
  const banner = existing || ensureBanner();
  const { state, assessments } = aggregate;
  banner.className = `study-global-freshness study-global-freshness--${state}`;
  banner.dataset.studyLifecycle = 'true';
  banner.dataset.studyLifecycleState = state;
  banner.dataset.studyKeys = route.resultKeys.join(',');
  const content = studyNoticeContent(state, assessments, { inProject: hasNamedProjectContext(), single: route.resultKeys.length === 1 });
  drawStudyNotice(banner, content, state === 'current' ? null : runControlFor(route, assessments, state));
}

/** The one button that runs what is out of date again, or null where the page has several to choose from. */
function runControlFor(route, assessments, state) {
  const keys = assessments.filter(item => item.assessment?.present
    && (item.dirty || state !== 'stale' || item.assessment.freshness === 'stale')).map(item => item.studyKey);
  const scopes = (route.inputScopes || []).filter(scope => scope.resultKeys.some(key => keys.includes(key)));
  const controls = candidateRunControls(route).filter(control => !scopes.length
    || scopes.some(scope => scope.selectors.some(selector => control.closest(selector))));
  // Transient Stability has a second button for its critical clearing time; the tabs of IBR are four studies in one.
  return (scopes.length < 2 && controls.length <= 2 && controls[0]) || null;
}

// Where a page draws its result when nothing says which study it belongs to.
const RESULT_AREAS = ['results-section', 'results', 'study-results'];

/** The elements that show a study's result. */
function resultRegions(route, studyKey) {
  const main = mainElement();
  if (!main) return [];
  const claimed = [...main.querySelectorAll(`[data-study-result~="${studyKey}"]`)];
  const scoped = getResultScopes(route.href)
    .filter(scope => {
      const host = scope.inputs ? main.querySelector(scope.inputs) : main;
      return host && resultKeysForInput(host, route).includes(studyKey);
    })
    .flatMap(scope => [...scope.regions, ...(scope.companions || [])].map(id => document.getElementById(id)));
  const regions = [...claimed, ...scoped].filter(Boolean);
  const found = regions.length || route.resultKeys.length > 1 ? regions : RESULT_AREAS.map(id => document.getElementById(id)).filter(Boolean).slice(0, 1);
  // A starting hint or an empty box is no result.
  // The date is drawn above a table, which can't be done above a table body.
  return found.filter(region => region.childElementCount || region.textContent.trim())
    .map(region => (region.localName === 'tbody' ? region.closest('table') : region));
}

/** Grey each saved result that is out of date. One whose inputs were just edited is hidden by resultFreshness.js. */
function greyStaleResults(route, assessments) {
  markStaleResults(assessments.filter(item => item.assessment?.present && item.assessment.freshness === 'stale' && !item.dirty)
    .flatMap(item => resultRegions(route, item.studyKey).map(region => ({ region, capturedAt: item.assessment.provenance?.capturedAt || null }))));
}

function candidateExportControls(route, controlIds = route.exportControlIds, discover = true) {
  const main = mainElement();
  if (!main) return [];
  const controls = controlIds
    .map(id => document.getElementById(id))
    .filter(element => element && main.contains(element));
  if (discover) {
    main.querySelectorAll('button[id*="export"],button[id*="download"],a[data-study-export],a[id*="export"],a[id*="download"]')
      .forEach(element => controls.push(element));
  }
  return [...new Set(controls)];
}

function candidateRunControls(route) {
  const main = mainElement();
  if (!main) return [];
  const controls = route.runControlIds
    .map(id => document.getElementById(id))
    .filter(element => element && main.contains(element));
  route.formIds.forEach(id => {
    const form = document.getElementById(id);
    if (!form || !main.contains(form)) return;
    form.querySelectorAll('button[type="submit"],input[type="submit"]').forEach(element => controls.push(element));
  });
  return [...new Set(controls)];
}

function gateControls(controls, gate, message) {
  controls.forEach(control => {
    if (gate) {
      if (control.dataset.studyLifecycleDisabled !== 'true') {
        control.dataset.studyLifecycleDisabled = 'true';
        control.dataset.studyLifecyclePreviousDisabled = control.disabled ? 'true' : 'false';
      }
      control.disabled = true;
      control.setAttribute('aria-disabled', 'true');
      control.title = message;
    } else if (control.dataset.studyLifecycleDisabled === 'true') {
      // A controller commonly enables its export button after saveStudyResult
      // returns. Preserve that explicit enable instead of restoring the state
      // captured while the result was temporarily unknown.
      if (control.disabled) control.disabled = control.dataset.studyLifecyclePreviousDisabled === 'true';
      control.removeAttribute('aria-disabled');
      delete control.dataset.studyLifecycleDisabled;
      delete control.dataset.studyLifecyclePreviousDisabled;
    }
  });
}

/**
 * Switch an export on or off for a reason of the page, such as nothing to export. While the export is held because the
 * study has to run again it stays off, and the page's word counts once the hold ends.
 * @param {any} control @param {boolean} ready
 */
export function setExportReady(control, ready) {
  if (control.dataset.studyLifecycleDisabled === 'true') control.dataset.studyLifecyclePreviousDisabled = String(!ready);
  else control.disabled = !ready;
}

/** Why an export is held back, in the words of the notice. */
function exportRefusal({ state, assessments = [] }) {
  const stale = assessments.find(item => item.assessment?.freshness === 'stale');
  if (stale) return `Not exported. ${describeStudyChanges(stale.assessment).text} Run the study again first.`;
  if (state === 'stale') return 'Not exported. An input changed after the run. Run the study again first.';
  if (state === 'unknown') return 'Not exported. Run the study first, so that the result belongs to the inputs on this page.';
  return 'Not exported. Fill in the required inputs and run the study first.';
}

function setExportEligibility(route, aggregate) {
  const { state, ephemeralInvalid = false } = aggregate;
  if (route.exportPolicy === 'controller-managed') return;
  const message = exportRefusal(aggregate);
  if (route.exportScopes?.length) {
    route.exportScopes.forEach(scope => {
      const scopeAssessment = aggregateAssessments(route, scope.resultKeys);
      gateControls(
        candidateExportControls(route, scope.controlIds, false),
        scopeAssessment.state !== 'current',
        exportRefusal(scopeAssessment),
      );
    });
  } else {
    gateControls(candidateExportControls(route), route.mode === 'ephemeral' ? ephemeralInvalid : state !== 'current', message);
  }
}

function exportControlForTarget(route, target) {
  if (!target || !mainElement()?.contains(target)) return null;
  if (target.closest('[data-study-lifecycle-ignore]')) return null;
  return candidateExportControls(route).find(control => control === target || control.contains(target)) || null;
}

function exportScopeForControl(route, control) {
  return route.exportScopes?.find(scope => scope.controlIds.some(id => document.getElementById(id) === control)) || null;
}

function handleExportClick(event) {
  const route = lifecycleState.route;
  if (!route || route.exportPolicy === 'controller-managed') return;
  const target = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
  const control = exportControlForTarget(route, target);
  if (!control) return;

  const scope = exportScopeForControl(route, control);
  const aggregate = route.mode === 'ephemeral'
    ? ephemeralAssessment(route)
    : aggregateAssessments(route, scope?.resultKeys || route.resultKeys);
  const blocked = route.mode === 'ephemeral'
    ? aggregate.ephemeralInvalid === true
    : aggregate.state !== 'current';
  if (!blocked) return;

  // Controllers may re-enable a button after their own render pass. The
  // capture-phase guard remains authoritative for anchors and such buttons,
  // and stops their exporter from seeing a stale or unknown result.
  gateControls([control], true, exportRefusal(aggregate));
  event.preventDefault();
  event.stopImmediatePropagation();
}

function ephemeralAssessment(route) {
  const main = mainElement();
  if (!main) return { state: null, assessments: [], ephemeralInvalid: false };
  const explicitRequired = route.requiredControlIds
    .map(id => document.getElementById(id))
    .filter(Boolean);
  const required = [...new Set([
    ...main.querySelectorAll('input:required,select:required,textarea:required'),
    ...explicitRequired,
  ])]
    .filter(element => !element.disabled && element.type !== 'hidden' && !element.closest('[hidden]'));
  const invalid = required.some(element => !element.checkValidity());
  const state = invalid ? 'incomplete' : lifecycleState.ephemeralDirty ? 'stale' : null;
  return { state, assessments: [], ephemeralInvalid: invalid || lifecycleState.ephemeralDirty };
}

function ephemeralInputFingerprint(route) {
  const main = mainElement();
  if (!main) return '';
  const forms = route.formIds.length
    ? route.formIds.map(id => document.getElementById(id)).filter(Boolean)
    : [main];
  return JSON.stringify(forms.flatMap(form => [...form.querySelectorAll('input,select,textarea,[contenteditable="true"]')]
    .filter(element => !element.disabled && element.type !== 'hidden' && !element.closest('[hidden]'))
    .map(element => ({
      id: element.id,
      name: element.name,
      type: element.type,
      value: element.type === 'checkbox' || element.type === 'radio' ? element.checked : element.value,
    }))));
}

function refreshStudyLifecycle() {
  if (!lifecycleState.route) return null;
  const aggregate = lifecycleState.route.mode === 'ephemeral'
    ? ephemeralAssessment(lifecycleState.route)
    : aggregateAssessments(lifecycleState.route);
  // With no project open there is no saved result to call unknown: say only
  // whether the studies run on this page still match its inputs.
  const quiet = lifecycleState.route.noticeNeedsResult && !aggregate.assessments.some(item => item.assessment?.present);
  const shown = lifecycleState.route.mode === 'ephemeral' || (hasNamedProjectContext() && !quiet)
    ? aggregate
    : summarizeStudyAssessments(aggregate.assessments
      .filter(({ assessment }) => assessment?.present && assessment.validity.state !== 'unevaluated'));
  renderBanner(lifecycleState.route, shown);
  if (lifecycleState.route.mode !== 'ephemeral') greyStaleResults(lifecycleState.route, aggregate.assessments);
  setExportEligibility(lifecycleState.route, aggregate);
  return aggregate;
}

function isPageInput(target) {
  if (!target || target.nodeType !== 1) return false;
  const main = mainElement();
  if (!main || !main.contains(target)) return false;
  if (SHELL_CONTROL_IDS.has(target.id) || target.closest('[data-study-lifecycle-ignore],.study-review-panel')) return false;
  if (target.matches('input[type="search"],input[id*="filter" i],select[id*="filter" i]')) return false;
  if (lifecycleState.route.inputScope === 'form'
      && lifecycleState.route.formIds.length
      && !lifecycleState.route.formIds.some(id => target.closest(`#${id}`))) return false;
  if (target.disabled || target.readOnly) return false;
  return target.matches('input,select,textarea,[contenteditable="true"]');
}

function resultKeysForInput(target, route) {
  const scope = route.inputScopes?.find(item => item.selectors.some(selector => target.closest(selector)));
  return scope?.resultKeys?.length ? scope.resultKeys : route.resultKeys;
}

let inputTrackingPaused = false;

/** Fill in page inputs without the result on the page reading as out of date. */
export function withoutInputTracking(change) {
  inputTrackingPaused = true;
  try {
    return change();
  } finally {
    inputTrackingPaused = false;
  }
}

/**
 * Studies whose result resultFreshness.js hides. A row that was removed, or a form filled in by a
 * button, changes inputs without an input event.
 */
const studiesWithHiddenResult = route => new Set(outdatedInputHosts().flatMap(host => resultKeysForInput(host, route)));

/** Whether an input was changed after a result of this page was worked out. */
export const haveStudyInputsChanged = () => lifecycleState.dirty || outdatedInputHosts().length > 0;

/** The studies of this page whose result belongs to earlier inputs. @returns {string[]} */
export function listChangedStudies() {
  const { route, dirtyByStudyKey } = lifecycleState;
  if (!route) return [];
  const hidden = studiesWithHiddenResult(route);
  return route.resultKeys.filter(studyKey => dirtyByStudyKey[studyKey] === true || hidden.has(studyKey));
}

/** Say that these studies' inputs were changed after their result, as typing in the form does. */
export function markStudyInputsChanged(studyKeys) {
  const { route } = lifecycleState;
  studyKeys.forEach(studyKey => {
    const scope = route?.inputScopes.find(item => item.resultKeys.includes(studyKey));
    const selectors = scope?.selectors || (route?.formIds.length ? route.formIds.map(id => `#${id}`) : ['main']);
    const fields = selectors.flatMap(selector => [...document.querySelectorAll(selector)])
      .flatMap(host => (host.matches('input,select,textarea') ? [host] : [...host.querySelectorAll('input,select,textarea')]));
    fields.find(field => (route ? isPageInput(field) : !field.disabled && !field.closest('[data-study-lifecycle-ignore],.study-review-panel')))
      ?.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/**
 * Say that the inputs of these studies are again those of their result, for a page that compares them itself: a value
 * typed back, or "Revert to last calculated inputs".
 * @param {string[]} studyKeys
 */
export function markStudyInputsRestored(studyKeys) {
  const marked = studyKeys.filter(studyKey => lifecycleState.dirtyByStudyKey[studyKey]);
  if (!marked.length) return;
  marked.forEach(studyKey => { lifecycleState.dirtyByStudyKey[studyKey] = false; });
  lifecycleState.dirty = Object.values(lifecycleState.dirtyByStudyKey).some(Boolean);
  // The bar, the exports and the line that offers to save a result all listen to this.
  document.dispatchEvent(new CustomEvent(RESULT_FRESHNESS_EVENT, { detail: { outdated: false } }));
}

// A form that is cleared changes its inputs without an input event.
const isClearedStudyForm = event => event.type === 'reset' && mainElement()?.contains(event.target)
  && !event.target.closest('.study-review-panel');

function handleInputChange(event) {
  // A part of the page with a result of its own that was never run, such as a tab of Inverter-Based Resources.
  if (event.target.closest?.('[data-study-part-not-run]')) return;
  if (inputTrackingPaused || !lifecycleState.route || !(isPageInput(event.target) || isClearedStudyForm(event))) return;
  if (lifecycleState.route.mode === 'ephemeral') {
    lifecycleState.ephemeralDirty = true;
    refreshStudyLifecycle();
    return;
  }
  lifecycleState.lastInputChangeAt = Date.now();
  const changedAt = lifecycleState.lastInputChangeAt;
  resultKeysForInput(event.target, lifecycleState.route).forEach(studyKey => {
    if (!getStudyAssessment(studyKey).present) return;
    lifecycleState.dirtyByStudyKey[studyKey] = true;
    lifecycleState.lastInputChangeAtByStudyKey[studyKey] = changedAt;
  });
  lifecycleState.dirty = Object.values(lifecycleState.dirtyByStudyKey).some(Boolean);
  refreshStudyLifecycle();
}

function handleResultFreshness(event) {
  if (event.detail.outdated && lifecycleState.route?.mode === 'ephemeral') lifecycleState.ephemeralDirty = true;
  refreshStudyLifecycle();
}

function handleEphemeralClick(event) {
  if (lifecycleState.route?.mode !== 'ephemeral' || !mainElement()?.contains(event.target)) return;
  const runControl = candidateRunControls(lifecycleState.route).find(control => control === event.target || control.contains(event.target));
  if (!runControl) {
    refreshStudyLifecycle();
    return;
  }
  lifecycleState.ephemeralRunFingerprint = ephemeralInputFingerprint(lifecycleState.route);
  refreshStudyLifecycle();
}

function handleEphemeralCompletion(event) {
  const route = lifecycleState.route;
  if (route?.mode !== 'ephemeral') return;
  const href = event.detail?.href;
  if (href && href !== route.href) return;
  // matchesInputs comes from resultFreshness.js, which has seen the result drawn from these inputs.
  if (!event.detail?.matchesInputs
      && lifecycleState.ephemeralRunFingerprint !== ephemeralInputFingerprint(route)) return;
  lifecycleState.ephemeralDirty = false;
  lifecycleState.ephemeralRunFingerprint = null;
  refreshStudyLifecycle();
}

function handleDataStoreChange(key, detail) {
  if (!lifecycleState.route) return;
  const projectKeys = new Set([
    STORAGE_KEYS.equipment,
    STORAGE_KEYS.loads,
    STORAGE_KEYS.panels,
    STORAGE_KEYS.cables,
    STORAGE_KEYS.trays,
    STORAGE_KEYS.conduits,
    STORAGE_KEYS.ductbanks,
    STORAGE_KEYS.oneLine,
    STORAGE_KEYS.projectMeta,
    STORAGE_KEYS.designBasis,
    STORAGE_KEYS.studies,
    'studySettings',
    'tccSettings',
    STORAGE_KEYS.trayHardwareCatalogCustomProducts,
  ]);
  if (key === STORAGE_KEYS.studyProvenance) {
    const nextProvenance = detail && typeof detail === 'object' ? detail : getStudyProvenance();
    const changedStudyKeys = [];
    lifecycleState.route.resultKeys.forEach(studyKey => {
      const previous = lifecycleState.lastProvenance?.[studyKey];
      const next = nextProvenance?.[studyKey];
      const fields = ['resultHash', 'projectSnapshotHash', 'inputFingerprint', 'optionsFingerprint', 'manualInputFingerprint', 'settingsFingerprint', 'dependencyFingerprint', 'scenario', 'capturedAt'];
      if (next && fields.some(field => next[field] !== previous?.[field])) {
        changedStudyKeys.push(studyKey);
      }
    });
    lifecycleState.lastProvenance = nextProvenance || {};
    changedStudyKeys.forEach(studyKey => {
      delete lifecycleState.fieldChanges[studyKey];
      if (!lifecycleState.dirtyByStudyKey[studyKey]) return;
      const capturedAt = Date.parse(nextProvenance?.[studyKey]?.capturedAt || '');
      const lastInputChangeAt = lifecycleState.lastInputChangeAtByStudyKey[studyKey] || 0;
      if (!lastInputChangeAt || !Number.isFinite(capturedAt) || capturedAt >= lastInputChangeAt) {
        lifecycleState.dirtyByStudyKey[studyKey] = false;
      }
    });
    lifecycleState.dirty = Object.values(lifecycleState.dirtyByStudyKey).some(Boolean);
    refreshStudyLifecycle();
  }
  if (projectKeys.has(key)) {
    refreshStudyLifecycle();
  }
}

export function inspectStudyLifecycleDom(route, root = typeof document !== 'undefined' ? document : null) {
  const host = root?.querySelector ? root : null;
  if (!route || !host) return { href: route?.href || null, missingForms: [], missingControls: [], runBindings: 0, exportBindings: 0 };
  const findById = id => host.getElementById?.(id) || [...host.querySelectorAll('[id]')].find(element => element.id === id) || null;
  const forms = route.formIds.filter(id => !findById(id));
  const controls = [...route.runControlIds, ...route.exportControlIds]
    .filter(id => !findById(id));
  const submitters = route.formIds.reduce((count, id) => {
    const form = findById(id);
    return count + (form ? form.querySelectorAll('button[type="submit"],input[type="submit"]').length : 0);
  }, 0);
  const exports = candidateExportControlsForRoot(route, host).length;
  const runBindings = route.runControlIds.filter(id => findById(id)).length + submitters;
  return { href: route.href, missingForms: forms, missingControls: controls, runBindings, exportBindings: exports };
}

function candidateExportControlsForRoot(route, host) {
  const controls = route.exportControlIds.map(id => host.getElementById?.(id) || [...host.querySelectorAll('[id]')].find(element => element.id === id)).filter(Boolean);
  host.querySelectorAll('button[id*="export"],button[id*="download"],a[data-study-export],a[id*="export"],a[id*="download"]')
    .forEach(element => controls.push(element));
  return [...new Set(controls)];
}

export function initStudyLifecycle() {
  if (typeof document === 'undefined') return null;
  initResultFreshness(pageFileName());
  lifecycleState.route = getStudyLifecycleRoute(pageFileName());
  lifecycleState.dirty = false;
  lifecycleState.dirtyByStudyKey = {};
  lifecycleState.lastInputChangeAtByStudyKey = {};
  lifecycleState.lastProvenance = getStudyProvenance() || {};
  if (!lifecycleState.route) return null;
  document.addEventListener('input', handleInputChange, true);
  document.addEventListener('change', handleInputChange, true);
  document.addEventListener('reset', handleInputChange, true);
  document.addEventListener(RESULT_FRESHNESS_EVENT, handleResultFreshness);
  document.addEventListener('click', handleEphemeralClick, true);
  document.addEventListener('click', handleExportClick, true);
  document.addEventListener('ctr:study-ephemeral-complete', handleEphemeralCompletion);
  ['ctr:project-saved', 'ctr:remote-applied'].forEach(eventName => {
    document.addEventListener(eventName, () => refreshStudyLifecycle());
  });
  const watchedKeys = new Set([
    STORAGE_KEYS.equipment, STORAGE_KEYS.loads, STORAGE_KEYS.panels, STORAGE_KEYS.cables,
    STORAGE_KEYS.trays, STORAGE_KEYS.conduits, STORAGE_KEYS.ductbanks, STORAGE_KEYS.oneLine,
    STORAGE_KEYS.projectMeta, STORAGE_KEYS.designBasis, STORAGE_KEYS.studies,
    STORAGE_KEYS.studyProvenance,
    'studySettings', 'tccSettings', STORAGE_KEYS.trayHardwareCatalogCustomProducts,
  ]);
  watchedKeys.forEach(key => onDataStoreChange(key, detail => handleDataStoreChange(key, detail)));
  onDataStoreChange('scenario', () => {
    lifecycleState.dirty = false;
    lifecycleState.dirtyByStudyKey = {};
    lifecycleState.lastInputChangeAtByStudyKey = {};
    lifecycleState.fieldChanges = {};
    refreshStudyLifecycle();
  });
  if (typeof window !== 'undefined') window.addEventListener('storage', () => refreshStudyLifecycle());
  refreshStudyLifecycle();
  // Page controllers can restore a saved result and re-enable their export
  // controls in a later DOMContentLoaded listener. Reconcile once the current
  // event dispatch has completed so the visual disabled state matches the
  // assessment as well as the capture-phase guard.
  if (typeof setTimeout === 'function') setTimeout(refreshStudyLifecycle, 0);
  return lifecycleState.route;
}

export function getStudyLifecycleState() {
  return {
    route: lifecycleState.route,
    dirty: lifecycleState.dirty,
    dirtyByStudyKey: { ...lifecycleState.dirtyByStudyKey },
    ephemeralDirty: lifecycleState.ephemeralDirty,
    banner: lifecycleState.banner,
  };
}
