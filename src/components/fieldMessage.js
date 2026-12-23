/**
 * Messages beside the field they are about, in the field's own words.
 *
 * The calculations name their inputs in code ("systemKva must be greater than zero"). A person sees a
 * field called "Short-circuit kVA at PCC". showInputError() finds that field, writes the message under
 * it, opens a closed section around it and moves the focus there. A message that is not about one field
 * opens the usual window, still without code names.
 *
 *   try {
 *     result = runStudy(inputs);
 *   } catch (error) {
 *     showInputError(error, { title: 'Study not run', form });
 *     return;
 *   }
 *
 * A page that checks its own inputs names the control:
 *
 *   clearFieldMessages(form);
 *   if (!(inputs.lengthFt > 0)) return showFieldMessage(lengthInput, 'Enter a length above 0 ft.', { focus: true });
 *
 * A message goes away when the user changes the field.
 */
import { showAlertModal } from './modal.js';

const CONTROL = 'input, select, textarea';
let nextId = 0;

/* ------------------------------------------------------------------ messages */

const messageOf = control => (control?.dataset.fieldMessage ? document.getElementById(control.dataset.fieldMessage) : null);

export function clearFieldMessage(control) {
  const message = messageOf(control);
  if (!message) return;
  const described = String(control.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== message.id);
  if (described.length) control.setAttribute('aria-describedby', described.join(' '));
  else control.removeAttribute('aria-describedby');
  control.removeAttribute('aria-invalid');
  delete control.dataset.fieldMessage;
  message.remove();
}

/** @param {ParentNode} [root] the form, or the whole page */
export function clearFieldMessages(root = document) {
  root.querySelectorAll('[data-field-message]').forEach(clearFieldMessage);
}

/** Write `text` under a control and mark the control as wrong. */
export function showFieldMessage(control, text, { focus = false } = {}) {
  clearFieldMessage(control);
  const message = document.createElement('p');
  message.id = `field-message-${nextId += 1}`;
  message.className = 'field-message';
  message.setAttribute('role', 'alert');
  message.textContent = text;
  // A calculation writes its limits in base units, and the page shows the box in the chosen ones.
  if (control.dataset.baseUnit) message.dataset.unitsText = control.dataset.baseUnit;
  const label = control.closest('label');
  (label?.contains(control) ? label : control).insertAdjacentElement('afterend', message);
  control.dataset.fieldMessage = message.id;
  control.setAttribute('aria-invalid', 'true');
  control.setAttribute('aria-describedby', `${message.id} ${control.getAttribute('aria-describedby') || ''}`.trim());
  const clear = () => {
    control.removeEventListener('input', clear);
    control.removeEventListener('change', clear);
    if (control.dataset.fieldMessage === message.id) clearFieldMessage(control);
  };
  control.addEventListener('input', clear);
  control.addEventListener('change', clear);
  if (focus) {
    for (let section = control.closest('details'); section; section = section.parentElement?.closest('details')) section.open = true;
    control.focus();
  }
  return message;
}

/** Several messages at once; the focus goes to the first. @param {Array<[Element, string]>} list */
export function showFieldMessages(list) {
  list.forEach(([control, text]) => showFieldMessage(control, text));
  if (list.length) showFieldMessage(list[0][0], list[0][1], { focus: true });
  return list.length > 0;
}

/* ------------------------------------------------------------------ names */

const plain = text => String(text || '').replace(/\s+/g, ' ').trim();

/** What stands before the dash on a label: "V — Basic Wind Speed (mph)" gives "V". */
function symbolOf(control) {
  const label = control.labels?.[0] || (control.id ? document.querySelector(`label[for="${control.id}"]`) : null);
  return plain(label?.textContent).match(/^([^\s]{1,12})\s+[\u2014\u2013-]\s+/)?.[1] || '';
}

/** The words on a control's label: "V — Basic Wind Speed (mph) ?" gives "Basic Wind Speed (mph)". */
export function fieldName(control) {
  const label = control.labels?.[0] || control.closest('label')
    || (control.id ? document.querySelector(`label[for="${control.id}"]`) : null);
  let text = control.getAttribute('aria-label') || '';
  if (label) {
    const copy = label.cloneNode(true);
    copy.querySelectorAll(`button, ${CONTROL}, .field-hint, .hint, .field-message`).forEach(node => node.remove());
    text = copy.textContent;
  }
  return plain(text)
    .replace(/^[^\s]{1,12}\s+[\u2014\u2013-]\s+/, '')
    .replace(/\s*(?:[-\u2013\u2014]\s*optional|\(optional\)|[?*:])\s*$/i, '');
}

const UNITS = new Set(['kva', 'kvar', 'kw', 'kwh', 'kv', 'kva', 'mva', 'mvar', 'mw', 'v', 'a', 'ka', 'ma', 'ah', 'w', 'wh', 'hp', 'hz', 'pct', 'percent', 'pu',
  'ft', 'in', 'm', 'mm', 'cm', 'mm2', 'in2', 'm2', 'm3', 'lb', 'lbs', 'lbft', 'kg', 'kn', 'ohm', 'ohms', 'mh', 'deg', 'c', 'f', 's', 'sec', 'ms', 'min', 'hours', 'h', 'peak', 'rms',
  'cal', 'gal', 'years', 'value', 'the', 'of', 'per', 'at', 'and', 'an', 'id', 'input', 'field', 'number', 'count', 'total', 'select', 'opts']);
const SHORT = { temp: 'temperature', amps: 'current', volt: 'voltage', volts: 'voltage', cap: 'capacity', pf: 'powerfactor', freq: 'frequency', diam: 'diameter', dia: 'diameter', od: 'outerdiameter', res: 'residual', freqency: 'frequency' };

/** Lower-case words of a label or a code name: "sRated_kVA" gives s, rated, kva. */
function words(text) {
  return String(text)
    .replace(/(?:kVAR|kvar|kVA|MVAR|Mvar|MVA|kWh|kW|MW|kV|kA|Hz|Ah)(?![a-z])/g, unit => ` ${unit.toLowerCase()} `)
    .replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase().split(/[^a-z\d]+/).filter(Boolean);
}
const main = list => list.map(word => SHORT[word] || word).filter(word => !UNITS.has(word));
const alike = (a, b) => a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));

/** The control that a name from a calculation, or the first words of a message, is about. */
export function findField(name, root = document) {
  const wanted = String(name).toLowerCase().replace(/[^a-z\d]/g, '');
  if (!wanted) return null;
  const controls = [...root.querySelectorAll(CONTROL)].filter(control => control.type !== 'hidden' && control.type !== 'file' && !control.closest('[hidden]'));
  const names = control => [control.id, control.getAttribute('name'), control.dataset.field, control.dataset.key].filter(Boolean);
  const exact = controls.find(control => names(control).some(text => text.toLowerCase().replace(/[^a-z\d]/g, '') === wanted));
  if (exact) return exact;
  const need = main(words(name));
  if (!need.length) return null;
  const symbol = controls.filter(control => main(words(symbolOf(control))).join('') === need.join(''));
  if (symbol.length === 1) return symbol[0];
  let best = [];
  let bestScore = 0;
  for (const control of controls) {
    for (const text of [...names(control), fieldName(control).replace(/\([^)]*\)/g, ' ')]) {
      const have = main(words(text));
      if (!have.length || !need.every(word => have.some(other => alike(word, other)))) continue;
      const score = need.length / have.length;
      // One word is enough only as the thing itself: "current" is the load current, but "load" is not the
      // load power factor.
      if (need.length === 1 && score < 1 && have.at(-1) !== need[0]) continue;
      if (score > bestScore) { best = [control]; bestScore = score; }
      else if (score === bestScore && !best.includes(control)) best.push(control);
    }
  }
  return best.length === 1 && bestScore >= 0.3 ? best[0] : null;
}

/* ------------------------------------------------------------------ wording */

const UNIT_WORD = /^(?:[kmM\u00b5c]?(?:VA|VAR|var|W|Wh|V|A|Ah|H|Hz|N|Pa|ohm)|pH|dB|cmil)$/;
const CODE_NAME = /(?<![\w./-])(?:[a-z][a-z\d]*[A-Z][a-zA-Z\d]*(?:_[a-zA-Z\d]+)*|[a-zA-Z][a-zA-Z\d]*(?:_[a-zA-Z\d]+)+)(?![\w(/.-]*\w\()/g;
const SPELLED = { pct: 'percent', temp: 'temperature', pf: 'power factor', ct: 'CT', kva: 'kVA', kw: 'kW', kwh: 'kWh', kv: 'kV', ka: 'kA', pu: 'per unit', hz: 'Hz', hp: 'hp', ft: 'ft', xr: 'X/R', rho: 'resistivity', mva: 'MVA' };
const spell = name => words(name).map(word => SPELLED[word] || word).join(' ');

function plainRule(text) {
  return text
    .replace(/\s*\(got [^)]*\)/gi, '')
    .replace(/must be (?:a )?(?:finite )?(?:number )?(?:\u2265|>=)\s*(\d+(?:\.\d+)?%?)/gi, 'must be $1 or more')
    .replace(/must be (?:a )?(?:finite )?(?:number )?(?:\u2264|<=)\s*(\d+(?:\.\d+)?)/gi, 'must be $1 or less')
    .replace(/must be (?:a )?(?:finite )?(?:number )?>\s*(\d+(?:\.\d+)?)/gi, 'must be more than $1')
    .replace(/must be in \((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)\]/gi, 'must be more than $1 and at most $2')
    .replace(/must be in \((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)\)/gi, 'must be between $1 and $2')
    .replace(/must be in \[(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)\]/gi, 'must be from $1 to $2')
    .replace(/must be (?:a )?(?:finite |valid )?(?:positive (?:finite )?(?:number|value)(?!s)|positive(?! (?:integer|whole))|greater than zero|greater than 0)/gi, 'must be more than 0')
    .replace(/must be (?:a )?positive integer/gi, 'must be a whole number, 1 or more')
    .replace(/must be (?:a )?(?:finite )?non-?negative(?: (?:finite )?(?:number|value))?/gi, 'must be 0 or more')
    .replace(/must be finite and (?:non-?negative|zero or greater)/gi, 'must be 0 or more')
    .replace(/must be finite and (?:positive|greater than zero)/gi, 'must be more than 0')
    .replace(/must be zero or greater/gi, 'must be 0 or more')
    .replace(/must be finite numbers/gi, 'must be numbers')
    .replace(/must be (?:a )?finite(?: number)?/gi, 'must be a number')
    .replace(/ and finite(?=[.\s]|$)/gi, '');
}

const sentence = text => {
  const tidy = plain(text);
  const upper = /^(?:kV|kW|kA|pH|X\/R)/.test(tidy) ? tidy : tidy.charAt(0).toUpperCase() + tidy.slice(1);
  return /[.!?]$/.test(upper) ? upper : `${upper}.`;
};

/**
 * The field a calculation error is about, and the message in plain words.
 *
 * @param {unknown} error an Error or a message
 * @param {{ form?: ParentNode, fields?: Record<string, string | Element> }} [options]
 *   fields: code name to control or control id, where the names cannot be matched
 * @returns {{ text: string, control: Element | null }}
 */
export function explainInputError(error, { form = document, fields = {} } = {}) {
  const raw = (plain(error instanceof Error ? error.message : error) || 'The calculation could not be run with these inputs.')
    .replace(/\b([a-z]\w*?)s?\[(\d+)\]\.(\w+)/g, (_, list, index, name) => `${spell(list)} ${Number(index) + 1}: ${spell(name)}`)
    .replace(/^(\w+) must be a non-empty array\b.*$/i, (_, list) => `Add at least one row under ${spell(list)}`);
  const lookUp = name => {
    const given = fields[name];
    if (given) return typeof given === 'string' ? document.getElementById(given) : given;
    return findField(name, form);
  };
  const subject = raw.match(/^(.{2,60}?)\s+(?:must|is required|is missing|cannot|can not|should|has to|needs)\b/)?.[1] || '';
  const control = subject && !/[.;:]\s/.test(subject) ? lookUp(subject) : null;
  const named = control && !subject.includes(' ') ? fieldName(control) : '';
  let text = (named ? named + raw.slice(subject.length) : raw).replace(CODE_NAME, name => {
    if (UNIT_WORD.test(name)) return name;
    const found = lookUp(name);
    return (found && fieldName(found)) || spell(name);
  });
  if (control && control.tagName !== 'SELECT' && control.value === '' && /\bmust\b/.test(text)) text = `${text.replace(/[.\s]+$/, '')}. It is empty now`;
  text = plainRule(text);
  // The calculation counts 0 to 1 where the field is a percentage.
  if (control && /%/.test(fieldName(control)) && !/pct|percent/i.test(subject)) {
    text = text.replace(/(between 0 and|from 0 to|at most) 1\b(?![\d.])/, '$1 100');
  }
  return { text: sentence(text), control };
}

/**
 * Show a calculation error beside its field, or in a window when it is not about one field.
 * `field`, a control or its id, names the field when the words of the message do not.
 * @returns {boolean} true when it is beside a field
 */
export function showInputError(error, { title = 'Check the inputs', form = document, fields = {}, field = null } = {}) {
  clearFieldMessages(form);
  const explained = explainInputError(error, { form, fields });
  const control = (typeof field === 'string' ? document.getElementById(field) : field) || explained.control;
  const { text } = explained;
  if (control) {
    showFieldMessage(control, text, { focus: true });
    return true;
  }
  showAlertModal(title, text, { variant: 'danger' });
  return false;
}
