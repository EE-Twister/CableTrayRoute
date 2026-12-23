/**
 * The site data strip: one line near the top of a page that says which wind, seismic, soil or ambient values the page
 * uses and where each comes from, with one place to change them for every page of the project.
 *
 *   const site = mountSiteDataStrip({
 *     before: document.querySelector('fieldset'),
 *     fields: { windSpeedMph: 'wind-speed', windExposure: 'exposure' },
 *     extra: ['windSpeedBasis'],
 *   });
 *   // ...the page restores its saved inputs...
 *   site.restored();
 *
 * `fields` maps a site value (analysis/siteDataFields.mjs) to the id of the page's own input, or to
 * { id, read(record), save(fieldValue) } when the field shows something else than the stored value, such as metres.
 * A list of ids shows one value in several fields. src/siteFieldMap.mjs has the map of every page.
 * An id of '' lists the value without a field. With no project open the strip fills this page only and stores nothing.
 */
import { getSiteData, hasNamedProjectContext, on, off, updateSiteData, STORAGE_KEYS, getProjectMeta, getDuctbanks, getOneLine } from '../../dataStore.mjs';
import { editSiteData, normalizeSiteData, siteValue } from '../../analysis/siteData.mjs';
import { readSiteValue, siteDataSuggestions, siteField, siteValueProblem } from '../../analysis/siteDataFields.mjs';
import { getUnitSystem } from '../../units.js';
import { formatMeasure, inUnits, onUnitsChange } from '../units/unitLayer.mjs';
import { createValueSourceTag, showValueSource } from './valueSourceTag.js';

/** Base units that change with the Units setting. The others are shown as they are stored. */
const CHANGING_UNITS = new Set(['mph', 'psf', 'in', 'ft']);

/**
 * The record of a value as the shared source tag takes it. A value of a saved result names the result and not the site data.
 * @param {any} value
 */
const tagRecord = value => (value.state === 'study' && !value.source ? { ...value, source: 'the saved result' } : value);

const make = (tag, className = '', text = '') => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
};

function button(text, onClick, className = 'btn secondary-btn') {
  const element = make('button', className, text);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

const sameValue = (a, b) => `${a}` === `${b}` || (`${a}`.trim() !== '' && `${b}`.trim() !== '' && Number(a) === Number(b));

/** Put a value in a field. A list keeps its choice when it has no such option. @returns {boolean} whether it now shows the value */
function writeField(element, value) {
  if (element.tagName === 'SELECT') {
    const option = [...element.options].find(item => sameValue(item.value, value));
    if (!option) return false;
    element.value = option.value;
    return true;
  }
  element.value = value;
  return true;
}

const announce = element => ['input', 'change'].forEach(type => element.dispatchEvent(new Event(type, { bubbles: true })));

const fieldSpec = spec => (typeof spec === 'string' ? { id: spec } : Array.isArray(spec) ? { id: spec[0], also: spec.slice(1) } : { id: '', ...spec });

/**
 * Show where one field's value comes from, for a field that the strip itself doesn't fill.
 * @param {HTMLInputElement | HTMLSelectElement | null} element
 * @param {{ state: string, source: string, detail: string, value?: any }} record
 */
export function showSiteTag(element, record) {
  if (element) showValueSource(element, tagRecord({ unit: '', href: '', ...record, value: element.value }));
}

const shortChoice = (field, value) => (field.options || []).find(option => sameValue(option.value, value))?.label.split(':')[0] || `${value}`;
const showValue = (field, value) => (value === null || value === '' ? 'not entered' : field.type === 'choice' ? shortChoice(field, value)
  : CHANGING_UNITS.has(field.unit) && Number.isFinite(Number(value)) ? formatMeasure(Number(value), field.unit) : `${value}${field.unit ? ` ${field.unit}` : ''}`);

export function mountSiteDataStrip({ before = null, container = null, fields = {}, extra = [], title = 'Site data' }) {
  const specs = Object.fromEntries(Object.entries(fields).map(([key, spec]) => [key, fieldSpec(spec)]));
  const keys = Object.keys(specs);
  const elementOf = key => (specs[key]?.id ? document.getElementById(specs[key].id) : null);
  const othersOf = key => (specs[key]?.also || []).map(id => document.getElementById(id)).filter(Boolean);
  const started = Object.fromEntries(keys.map(key => [key, elementOf(key)?.value ?? '']));
  /** What the strip itself put in a field, so that anything else in it was typed, restored or the page's own start. */
  const filled = {};
  const typed = new Set();
  let fromSavedResult = false;
  let applying = false;
  let pageRecord = normalizeSiteData(null);
  let open = false;
  let noticesFor = '';

  const inProject = () => hasNamedProjectContext();
  const record = () => (inProject() ? getSiteData() : pageRecord);
  const components = () => (keys.includes('frequencyHz') && inProject() ? (getOneLine().sheets || []).flatMap(sheet => sheet.components || []) : []);

  /** The project's value for a field, as the field shows it. */
  function projectValue(key) {
    const value = readSiteValue(record(), key, { components: components() });
    if (value.value === null) return value;
    const shown = specs[key]?.read?.(record());
    return shown ? { ...value, value: shown.value, detail: shown.note || value.detail } : value;
  }

  /** What the page uses now, with where it comes from. */
  function current(key) {
    const element = elementOf(key);
    const project = projectValue(key);
    if (!element) return project;
    const shown = element.value;
    const value = { ...project, value: shown === '' ? null : shown };
    if (project.value !== null && sameValue(shown, project.value) && shown !== '') return inProject() ? value : { ...value, state: 'typed', source: '' };
    if (typed.has(key)) return { ...value, state: shown === '' ? 'missing' : 'typed', source: '', detail: '' };
    if (shown === '') return { ...value, state: 'missing', source: '', detail: '' };
    if (!sameValue(shown, started[key])) return { ...value, state: fromSavedResult ? 'study' : 'typed', source: fromSavedResult ? 'the saved result' : '', detail: '' };
    return { ...value, state: 'default', source: '', detail: 'The starting value of this page. Nobody entered it.' };
  }

  /**
   * A field's number in the unit of the site data, which is what the strip shows. A field in °F or in metres holds
   * another number for the same temperature or height.
   */
  function inSiteUnits(key, shown) {
    const { save, fieldUnit } = specs[key] || {};
    if (!save || !fieldUnit || shown === null || `${shown}`.trim() === '') return shown;
    const project = projectValue(key).value;
    // The value of the project is shown as it was entered, not as it comes back from the field's rounding.
    if (project !== null && sameValue(shown, project)) return siteValue(record(), key) ?? shown;
    const value = save(`${shown}`)[key];
    return value === undefined || Number.isNaN(value) ? shown : value;
  }

  /** A value of the strip in words, with what the field beside it reads when that is another number. */
  function valueText(key, shown) {
    const field = siteField(key);
    const text = showValue(field, inSiteUnits(key, shown));
    const base = elementOf(key)?.dataset.baseUnit;
    const unit = specs[key]?.fieldUnit;
    if (field.type === 'choice' || shown === null || `${shown}`.trim() === '' || !Number.isFinite(Number(shown))) return text;
    const own = base ? formatMeasure(Number(shown), base.split('>')[0], { other: base.split('>')[1] }) : unit ? `${shown} ${unit}` : text;
    return own === text ? text : `${text} (${own})`;
  }

  function fill({ force = false, tell = false } = {}) {
    const changed = [];
    applying = true;
    try {
      keys.forEach(key => {
        const element = elementOf(key);
        if (!element || (typed.has(key) && !force)) return;
        const { value } = projectValue(key);
        const wanted = value === null && Object.hasOwn(filled, key) ? started[key] : value;
        if (wanted === null || sameValue(element.value, wanted) || !writeField(element, wanted)) {
          if (wanted !== null) typed.delete(key);
          return;
        }
        if (value === null) delete filled[key];
        else filled[key] = value;
        othersOf(key).forEach(other => { writeField(other, wanted); changed.push(other); });
        typed.delete(key);
        changed.push(element);
      });
      if (tell) changed.forEach(announce);
    } finally {
      applying = false;
    }
    return changed.length;
  }

  // ---- drawing ----
  const strip = make('section', 'site-strip');
  strip.setAttribute('aria-label', title);
  // The strip's own boxes are not inputs of the study on the page (src/components/resultFreshness.js).
  strip.dataset.studyLifecycleIgnore = 'true';
  const head = make('div', 'site-strip__head');
  const heading = make('strong', '', title);
  const scope = make('span', 'site-strip__scope');
  const edit = button('Edit site data', () => { open = !open; draw(); if (open) form.querySelector('input,select')?.focus?.(); });
  head.append(heading, scope, edit);
  const list = make('ul', 'site-strip__values');
  const notices = make('div', 'site-strip__notices');
  notices.setAttribute('role', 'status');
  const form = make('form', 'site-strip__form');
  form.noValidate = true;
  form.id = `site-strip-form-${keys[0] || 'values'}`;
  edit.setAttribute('aria-controls', form.id);
  strip.append(head, list, notices, form);

  function notice(text, ...actions) {
    const line = make('p', 'site-strip__notice', text);
    actions.forEach(action => line.append(' ', action));
    notices.append(line);
  }

  /** One message about what was just pressed. It goes with the next change. */
  function say(text) { notice(text); noticesFor = ''; }

  /** The notices are read aloud, so they are written again only when what they say or save has changed. */
  function drawNotices(values) {
    const now = JSON.stringify([values.map(({ key, state, detail }) => [key, state, state === 'project' ? detail : '', projectValue(key).value]), inProject(), getUnitSystem()]);
    if (now === noticesFor) return;
    noticesFor = now;
    const hadFocus = notices.contains(document.activeElement);
    notices.replaceChildren();
    if (hadFocus) edit.focus?.();
    const project = inProject();
    const named = list => list.map(value => siteField(value.key).short).join(', ');
    const differing = values.filter(value => elementOf(value.key) && ['typed', 'study'].includes(value.state) && projectValue(value.key).value !== null
      && !sameValue(value.value ?? '', projectValue(value.key).value));
    const own = values.filter(value => value.state === 'typed' && projectValue(value.key).value === null);
    if (project && differing.length) {
      const list = differing.map(value => `${siteField(value.key).short} ${valueText(value.key, projectValue(value.key).value)}`).join(', ');
      notice(`This page uses other values than the site data (${list}).`,
        button('Use site data', () => { fromSavedResult = false; fill({ force: true, tell: true }); draw(); }),
        button('Save to site data', () => saveFromFields(differing.map(value => value.key))));
    }
    if (project && own.length) {
      notice(`${named(own)} ${own.length === 1 ? 'is' : 'are'} typed on this page only.`, button('Save to site data', () => saveFromFields(own.map(value => value.key))));
    }
    values.filter(value => value.state === 'project' && value.detail && !/^From /.test(value.detail)).forEach(value => notice(`${siteField(value.key).label}: ${value.detail}`));
  }

  function suggestions() {
    if (!inProject()) return [];
    const wanted = new Set([...keys, ...extra]);
    return siteDataSuggestions(record(), { projectMeta: getProjectMeta(), components: components(), ductbanks: wanted.has('soilThermalKmW') ? getDuctbanks() : [] })
      .filter(item => wanted.has(item.key));
  }

  function editorRow(key) {
    const field = siteField(key);
    const row = make('div', 'site-strip__field');
    const label = make('label', '', field.unit && field.type === 'number' ? `${field.label} (${field.unit})` : field.label);
    const id = `site-data-${key}`;
    label.htmlFor = id;
    const input = make(field.type === 'choice' ? 'select' : 'input');
    input.id = id;
    input.name = key;
    const stored = siteValue(record(), key);
    if (field.type === 'choice') {
      const blank = make('option', '', 'Not entered');
      blank.value = '';
      input.append(blank, ...field.options.map(option => {
        const item = make('option', '', option.label);
        item.value = option.value;
        return item;
      }));
      input.value = stored === null ? '' : field.options.find(option => sameValue(option.value, stored))?.value ?? '';
    } else {
      input.type = 'number';
      input.step = 'any';
      input.value = stored ?? '';
      input.placeholder = 'Not entered';
      if (CHANGING_UNITS.has(field.unit)) input.dataset.baseUnit = field.unit;
    }
    input.dataset.stored = input.value;
    const error = make('p', 'site-strip__error');
    error.id = `${id}-error`;
    error.setAttribute('role', 'alert');
    const hint = make('p', 'field-hint', field.help || '');
    hint.id = `${id}-hint`;
    input.setAttribute('aria-describedby', field.help ? `${hint.id} ${error.id}` : error.id);
    row.append(label, input, ...(field.help ? [hint] : []), error);
    suggestions().filter(item => item.key === key).forEach(item => {
      const line = make('p', 'site-strip__found', `Found in this project: ${showValue(field, item.value)} (${item.from}). ${item.note}`);
      if (item.action === 'use') line.append(' ', button(`Use ${showValue(field, item.value)}`, () => { writeField(input, item.value); input.focus?.(); }));
      row.append(line);
    });
    return row;
  }

  function drawForm() {
    form.hidden = !open;
    if (!open) { form.replaceChildren(); return; }
    const note = make('p', 'site-strip__scope', inProject()
      ? 'Saved once for the whole project. Leave a value blank when you do not know it.'
      : 'No project is open, so these values are used on this page only.');
    const grid = make('div', 'site-strip__grid');
    grid.append(...[...keys, ...extra].map(editorRow));
    const save = make('button', 'btn primary-btn', inProject() ? 'Save site data' : 'Use on this page');
    save.type = 'submit';
    const actions = make('div', 'site-strip__actions');
    actions.append(save, button('Cancel', () => { open = false; draw(); edit.focus?.(); }));
    form.replaceChildren(note, grid, actions);
  }

  function drawValues() {
    const values = keys.map(current);
    scope.textContent = inProject() ? 'Entered once, used on every page of this project.' : 'No project open. Used on this page only.';
    edit.textContent = open ? 'Close' : 'Edit site data';
    edit.setAttribute('aria-expanded', String(open));
    list.replaceChildren(...values.map(value => {
      const item = make('li', 'site-strip__value');
      item.append(make('span', 'site-strip__name', siteField(value.key).short), ' ', make('b', '', valueText(value.key, value.value)));
      // A value that is only listed here, such as snow, is no gap in the page's inputs.
      if (value.state !== 'missing' || specs[value.key].id) item.append(' ', createValueSourceTag(tagRecord(value)));
      return item;
    }));
    values.forEach(value => showValueSource(elementOf(value.key), tagRecord(value)));
    drawNotices(values);
  }

  function draw() {
    drawValues();
    drawForm();
  }

  // ---- changes ----
  /** Store values in the project, or on this page when none is open. @returns {boolean} */
  function store(patch, from) {
    if (!inProject()) {
      pageRecord = editSiteData(pageRecord, patch, { from });
      return true;
    }
    return updateSiteData(patch, { from }) !== false;
  }

  function saveFromFields(list) {
    const patch = Object.assign({}, ...list.map(key => specs[key].save?.(elementOf(key).value) || { [key]: elementOf(key).value }));
    const problem = Object.entries(patch).map(([key, value]) => siteValueProblem(key, value)).find(Boolean);
    if (problem) { draw(); say(problem); return; }
    if (!store(patch, document.querySelector('h1')?.textContent.trim() || 'Entered')) { draw(); say('This browser could not store the site data. It may be out of space.'); return; }
    list.forEach(key => typed.delete(key));
    draw();
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    event.stopPropagation();
    const inputs = [...form.querySelectorAll('input,select')];
    let firstWrong = null;
    inputs.forEach(input => {
      const problem = siteValueProblem(input.name, input.value) || (input.validity?.badInput ? 'Enter a number.' : '');
      document.getElementById(`site-data-${input.name}-error`).textContent = inUnits(problem, 'mph psf in ft');
      input.setAttribute('aria-invalid', String(Boolean(problem)));
      if (problem) firstWrong ||= input;
    });
    if (firstWrong) { firstWrong.focus?.(); return; }
    const doubtful = new Set(Object.entries(record().values).filter(([, entry]) => entry.check).map(([key]) => key));
    const patch = Object.fromEntries(inputs.filter(input => input.value !== input.dataset.stored || (doubtful.has(input.name) && input.value !== '')).map(input => [input.name, input.value]));
    if (Object.keys(patch).length && !store(patch, 'Entered')) {
      say('This browser could not store the site data. It may be out of space.');
      return;
    }
    keys.filter(key => key in patch || (key === 'windSpeedMph' && 'windSpeedBasis' in patch)).forEach(key => typed.delete(key));
    open = false;
    fill({ tell: true });
    draw();
    edit.focus?.();
  });

  keys.forEach(key => elementOf(key)?.addEventListener('input', () => {
    if (!applying) typed.add(key);
    drawValues();
  }));
  keys.filter(key => elementOf(key)?.tagName === 'SELECT').forEach(key => elementOf(key).addEventListener('change', () => {
    if (!applying) typed.add(key);
    drawValues();
  }));
  // Undo, another page of the project in this tab, or a file that was opened.
  const refresh = () => { if (!open) { fill({ tell: true }); draw(); } };
  on(STORAGE_KEYS.siteData, refresh);
  const stopUnits = onUnitsChange(drawValues);

  if (before) before.insertAdjacentElement('beforebegin', strip);
  else container?.prepend(strip);
  fill();
  draw();

  return {
    element: strip,
    /** The value the page uses for a site key, as { value, unit, state, source, detail, href }. */
    read: current,
    /** The page put its saved inputs back: values that differ from the site data belong to the saved result. */
    restored() { fromSavedResult = true; drawValues(); },
    refresh,
    remove() { off(STORAGE_KEYS.siteData, refresh); stopUnits(); strip.remove(); },
  };
}

