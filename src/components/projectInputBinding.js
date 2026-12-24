import { VALUE_SOURCE_PAGES, projectValue, defaultValue, missingValue, typedValue } from '../../analysis/valueRecord.mjs';
import { removeValueSource, showValueSource } from './valueSourceTag.js';

const STYLE_ID = 'project-input-binding-styles';

/** The page name in a label such as 'Load List (10 loads)' or 'Motor Start · Pump'. */
const pageOf = label => String(label || '').split(/ \(| · /)[0];

/**
 * The value record of a bound field. A binding can say `state` itself: 'default' for a built-in number that the
 * project only repeats. Without it, a value that was filled in came from the project.
 */
function recordOf(element, binding, state) {
  const label = binding?.sourceLabel || '';
  const href = binding?.href ?? VALUE_SOURCE_PAGES[pageOf(label)] ?? '';
  const detail = binding?.detail || '';
  if (state === 'typed') return typedValue(element.value, '', label && label !== 'Manual input' ? `The project's value comes from ${label}.` : '');
  if (state === 'default') return defaultValue(element.value, '', detail || 'The number this page starts with. The project has none.', label === 'Manual input' ? '' : label, href);
  if (state === 'missing') return missingValue('', detail, label, href);
  return projectValue(element.value, '', label, detail, href);
}

/** What the project last had for a field, for the way back from a typed value. @type {WeakMap<Element, { value: any, back: () => void }>} */
const offered = new WeakMap();

function tagField(element, binding, state) {
  const offer = state === 'typed' ? offered.get(element) : null;
  return showValueSource(element, recordOf(element, binding, state), offer ? { label: 'Use project value', run: offer.back } : null);
}

function offerProjectValue(element, value, overrides, fieldName, binding) {
  offered.set(element, {
    value,
    back() {
      applyLinkedValue(element, value, overrides, fieldName, binding, { force: true });
      // The page recalculates on 'input', and the flag keeps that from counting as typing.
      element.dataset.projectApplying = 'true';
      ['input', 'change'].forEach(type => element.dispatchEvent?.(new Event(type, { bubbles: true })));
      delete element.dataset.projectApplying;
    },
  });
}
/** Is the field, or the group it is in, marked as optional on the page? */
const isOptional = element => /\boptional\b/i.test([globalThis.document?.querySelector(`label[for="${element.id}"]`), element.closest?.('label'), element.closest?.('fieldset')?.querySelector('legend')]
  .map(part => part?.textContent || '').join(' '));
const isBlank = value => value === null || value === undefined || value === '';

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    body.sleek .project-input-panel:not(.project-input-panel--missing){border:0;border-bottom:1px solid var(--row-divider-color);border-radius:0;padding:0 0 1rem;background:none}
    .project-input-panel{border:1px solid color-mix(in srgb,var(--primary-color,#2563eb) 38%,var(--border-color,#d1d5db));border-left:4px solid var(--primary-color,#2563eb);border-radius:8px;padding:.8rem 1rem;margin:0 0 1rem;background:color-mix(in srgb,var(--primary-color,#2563eb) 6%,var(--surface-color,#fff))}
    .project-input-panel__header{display:flex;align-items:flex-start;justify-content:space-between;gap:.75rem;flex-wrap:wrap}
    .project-input-panel__title{font-weight:700;margin:0}.project-input-panel__summary{margin:.2rem 0 0;font-size:.875rem;color:var(--muted-text,#596579)}
    .project-input-panel__sources{display:flex;flex-wrap:wrap;gap:.35rem;margin-top:.65rem}.project-input-chip{display:inline-flex;align-items:center;gap:.3rem;border:1px solid var(--border-color,#d1d5db);border-radius:999px;padding:.18rem .55rem;font-size:.75rem;background:var(--surface-color,#fff)}
    .project-input-chip[data-state="project"]::before,.project-input-chip[data-state="study"]::before{content:'✓';font-weight:700;color:var(--success-text)}.project-input-chip[data-state="default"]::before{content:'○';font-weight:700}.project-input-chip[data-state="missing"]{border-style:dashed}.project-input-chip[data-state="missing"]::before{content:'!';font-weight:700}.project-input-panel--missing{border-left-color:var(--warning-text)}.project-input-panel__missing{margin:.55rem 0 0;color:var(--warning-text);font-size:.82rem}
    [data-project-input-state="linked"]{border-left:3px solid var(--success-text)!important;background-image:linear-gradient(90deg,color-mix(in srgb,var(--success-text) 7%,transparent),transparent 35%)}
    [data-project-input-state="override"]{border-left:3px solid var(--warning-text)!important;background-image:linear-gradient(90deg,color-mix(in srgb,var(--warning-text) 8%,transparent),transparent 35%)}
  `;
  document.head.appendChild(style);
}

/**
 * One chip per source. A source is ticked only when a field took a value from it; before, the tick also stood on
 * sources that were empty.
 */
function uniqueSources(bindings = {}) {
  const strongest = ['missing', 'default', 'study', 'project'];
  const sources = new Map();
  Object.values(bindings).forEach(binding => {
    if (!binding?.sourceLabel || binding.sourceLabel === 'Manual input') return;
    const state = binding.state || '';
    const known = sources.get(binding.sourceLabel);
    if (known === undefined || strongest.indexOf(state) > strongest.indexOf(known)) sources.set(binding.sourceLabel, state);
  });
  return [...sources];
}
const CHIP_WORDS = { default: 'default, not entered in the project', missing: 'nothing entered' };

export function renderProjectInputPanel({ container, title = 'Using project data', summary = '', bindings = {}, missing = [], onRefresh = null } = {}) {
  if (!container || typeof document === 'undefined') return null;
  ensureStyles();
  const panel = document.createElement('section');
  panel.className = `project-input-panel${missing.length ? ' project-input-panel--missing' : ''}`;
  panel.setAttribute('aria-label', 'Project data sources');
  const header = document.createElement('div');
  header.className = 'project-input-panel__header';
  const copy = document.createElement('div');
  const heading = document.createElement('p');
  heading.className = 'project-input-panel__title';
  heading.textContent = title;
  const detail = document.createElement('p');
  detail.className = 'project-input-panel__summary';
  detail.textContent = summary || 'Linked values update from the current project. Editing a linked field creates a local study override.';
  copy.append(heading, detail);
  header.appendChild(copy);
  if (typeof onRefresh === 'function') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn secondary-btn';
    button.textContent = 'Refresh from project';
    button.addEventListener('click', onRefresh);
    header.appendChild(button);
  }
  panel.appendChild(header);
  const sources = document.createElement('div');
  sources.className = 'project-input-panel__sources';
  uniqueSources(bindings).forEach(([label, state]) => {
    const chip = document.createElement('span');
    chip.className = 'project-input-chip';
    if (state) chip.dataset.state = state;
    chip.textContent = CHIP_WORDS[state] ? `${label}: ${CHIP_WORDS[state]}` : label;
    sources.appendChild(chip);
  });
  if (sources.childElementCount) panel.appendChild(sources);
  if (missing.length) {
    const warning = document.createElement('p');
    warning.className = 'project-input-panel__missing';
    warning.textContent = `Missing project data: ${missing.join(' ')}`;
    panel.appendChild(warning);
  }
  container.prepend(panel);
  return panel;
}

export function bindProjectField(element, binding, overrides, fieldName) {
  if (!element || !binding) return;
  element.dataset.projectSource = binding.sourcePath || '';
  element.dataset.projectSourceLabel = binding.sourceLabel || '';
  element.dataset.projectInputState = overrides.has(fieldName) ? 'override' : 'linked';
  if (element.dataset.projectLinkedValueAssigned === undefined) {
    element.dataset.projectLinkedValueAssigned = 'false';
  }
  if (element.dataset.projectBindingReady === 'true') return;
  element.dataset.projectBindingReady = 'true';
  element.addEventListener('input', event => {
    if (event.currentTarget.dataset.projectApplying === 'true') return;
    overrides.add(fieldName);
    event.currentTarget.dataset.projectInputState = 'override';
    const { sourceLabel, sourcePath } = binding;
    event.currentTarget.title = sourceLabel === 'Manual input' ? '' : `Manual override; originally linked to ${sourceLabel || sourcePath}`;
    tagField(event.currentTarget, binding, 'typed');
  });
}

/** The tag of a field that applyLinkedValue filled. That call draws it already; this one stays for its callers. */
export function attachProjectSourceBadge(element, label) {
  if (!element || !label || typeof document === 'undefined') return null;
  element.dataset.projectSourceBadge = 'true';
  if (element.dataset.valueState) return null;
  return tagField(element, { sourceLabel: label }, 'project');
}

export function applyLinkedValue(element, value, overrides, fieldName, binding, { force = false } = {}) {
  if (!element) return false;
  bindProjectField(element, binding, overrides, fieldName);
  if (isBlank(value)) offered.delete(element);
  else offerProjectValue(element, value, overrides, fieldName, binding);
  if (overrides.has(fieldName) && !force) {
    // With nothing in the project there is no other value to speak of.
    tagField(element, isBlank(value) ? null : binding, 'typed');
    return false;
  }
  if (force) overrides.delete(fieldName);
  if (isBlank(value)) {
    // Preserve the authored/manual value until this field has actually been
    // populated from a project source.  This matters on an empty project:
    // the HTML form default remains a legitimate manual input.  Once a
    // linked value was assigned, however, a missing source must clear it so a
    // stale value cannot be captured against newer provenance.
    if (element.dataset.projectLinkedValueAssigned !== 'true') {
      if (binding && typeof binding === 'object') {
        binding.sourcePath = `manual.${fieldName}`;
        binding.sourceLabel = 'Manual input';
        binding.state = String(element.value ?? '').trim() ? 'default' : 'missing';
        // An empty box that is marked optional is no warning.
        if (binding.state === 'missing' && isOptional(element)) removeValueSource(element);
        else tagField(element, { detail: binding.detail }, binding.state);
      }
      element.dataset.projectInputState = 'manual';
      delete element.dataset.projectSource;
      delete element.dataset.projectSourceLabel;
      element.title = 'Manual value; no project source is currently available.';
      return false;
    }
    element.dataset.projectApplying = 'true';
    element.value = '';
    element.dataset.projectInputState = 'linked';
    delete element.dataset.projectApplying;
    if (binding) binding.state = 'missing';
    if (isOptional(element)) removeValueSource(element); else tagField(element, binding, 'missing');
    return false;
  }
  element.dataset.projectApplying = 'true';
  element.value = value;
  element.dataset.projectLinkedValueAssigned = 'true';
  element.dataset.projectInputState = 'linked';
  element.title = `Linked to ${binding?.sourceLabel || binding?.sourcePath || 'project data'}`;
  delete element.dataset.projectApplying;
  if (binding && !['default', 'study'].includes(binding.state)) binding.state = 'project';
  tagField(element, binding, binding?.state === 'default' ? 'default' : 'project');
  return true;
}

/**
 * Take a picked record out of the fields again: each goes back to what the page starts with, and what somebody typed for
 * that record goes with it.
 * @param {Record<string, string>} fields the id of each input @param {Set<string>} overrides
 * @returns {Record<string, any>} the bindings of a page where everything is typed
 */
export function releaseProjectFields(fields, overrides) {
  const bindings = {};
  Object.entries(fields).forEach(([name, id]) => {
    const element = document.getElementById(id);
    if (!element) return;
    overrides.delete(name);
    element.value = element.localName === 'select'
      ? (element.querySelector('option[selected]') || element.querySelector('option'))?.value ?? '' : element.getAttribute('value') ?? '';
    delete element.dataset.projectLinkedValueAssigned;
    bindings[name] = { sourcePath: '', sourceLabel: 'Manual input' };
    applyLinkedValue(element, null, overrides, name, bindings[name]);
    element.title = '';
    // Nothing is missing on a page where a person types what they know.
    if (isBlank(element.value)) removeValueSource(element);
  });
  return bindings;
}

/** One line under a field that says where its value comes from, or why there is none. */
export function showProjectValueNote(element, message) {
  if (!element || typeof document === 'undefined') return;
  const holder = element.closest('label') || element.parentElement;
  let note = holder?.querySelector(':scope > [data-project-value-note]');
  if (!note) {
    if (!message) return;
    note = document.createElement('span');
    note.className = 'field-hint';
    note.dataset.projectValueNote = 'true';
    note.setAttribute('role', 'status');
    note.id = `${element.id}-project-note`;
    element.setAttribute('aria-describedby', `${element.getAttribute('aria-describedby') || ''} ${note.id}`.trim());
    holder?.append(note);
  }
  note.textContent = message || '';
  // A page can blank a field after it was bound; the tag must not go on naming a value.
  if (message && element.dataset.valueState && isBlank(element.value)) showValueSource(element, missingValue());
}

const FIELD_WORDS = {
  averageLoadKw: ['Average load', 'kW'], peakLoadKw: ['Peak load', 'kW'], runtimeHours: ['Runtime', 'h'], chemistry: ['Battery type', ''],
  ambientTempC: ['Battery room temperature', '°C'], designMarginPct: ['Design margin', '%'], upsPowerFactor: ['UPS power factor', ''],
  sizingMethod: ['Sizing method', ''], rackLayoutInputs: ['The rack layout', ''], loads: ['The list of loads', ''],
  altitudeFt: ['Site elevation', 'ft'], ambientC: ['Ambient temperature', '°C'], motorHp: ['Largest motor', 'hp'],
  motorPf: ['Motor power factor', ''], motorEff: ['Motor efficiency', ''],
};
// A new name for the project or the system changes no result.
const NAMES_ONLY = ['systemLabel', 'projectLabel'];

/**
 * What a page's fields hold now that the saved run didn't, one sentence each.
 * @param {ReturnType<typeof import('../../analysis/projectIntegration.mjs').getStudyStaleness>} staleness
 */
export function staleFieldSentences(staleness) {
  if (!staleness?.stale) return [];
  if (!staleness.known) return ['The inputs of this page changed after the run.'];
  const sentences = staleness.changedFields.filter(field => !NAMES_ONLY.includes(field)).map(field => {
    const [name, unit] = FIELD_WORDS[field] || [];
    if (!name) return 'Another input on this page changed after the run.';
    const [before, after] = [staleness.before[field], staleness.after[field]];
    if ([before, after].some(value => typeof value === 'object' && value !== null)) return `${name} changed.`;
    const shown = value => (isBlank(value) ? 'blank' : `${value}${unit && unit !== '%' ? ' ' : ''}${unit}`);
    return `${name} went from ${shown(before)} to ${shown(after)}.`;
  });
  return [...new Set(sentences)];
}

/** `typed` adds a first choice for a person who only wants to type the values. onSelect gets '' for it. */
export function renderProjectScopeSelector({ container, title = 'Project scope', options = [], selectedValue = '', onSelect, typed = false } = {}) {
  if (!container || typeof document === 'undefined') return null;
  ensureStyles();
  const panel = document.createElement('section');
  panel.className = `project-input-panel${options.length ? '' : ' project-input-panel--missing'}`;
  panel.setAttribute('aria-label', title);
  const label = document.createElement('label');
  label.className = 'project-input-panel__title';
  label.textContent = title;
  const select = document.createElement('select');
  select.className = 'field-input';
  select.setAttribute('aria-label', title);
  select.style.margin = '.45rem 0 0';
  if (!options.length) {
    const option = document.createElement('option');
    option.textContent = 'No compatible project records';
    option.value = '';
    select.appendChild(option);
    select.disabled = true;
  } else {
    [...(typed ? [{ value: '', label: 'Nothing picked, type the values' }] : []), ...options].forEach(item => {
      const option = document.createElement('option');
      option.value = item.value;
      option.textContent = item.label;
      select.appendChild(option);
    });
    select.value = options.some(item => item.value === selectedValue) ? selectedValue : typed ? '' : options[0].value;
  }
  label.appendChild(select);
  panel.appendChild(label);
  const hint = document.createElement('p');
  hint.className = 'project-input-panel__summary';
  hint.textContent = options.length
    ? 'Pick what this calculation is for and its values fill the fields below. You can still change each of them.'
    : 'Add a compatible schedule record to enable project-linked inputs.';
  panel.appendChild(hint);
  select.addEventListener('change', () => onSelect?.(select.value, { force: true }));
  container.prepend(panel);
  return { panel, select, value: () => select.value };
}
