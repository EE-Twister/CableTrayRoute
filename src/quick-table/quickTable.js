/**
 * A small table to type in, or to paste into from a spreadsheet. It keeps nothing: the page reads the rows and works
 * with them. Values are in the base unit of each column, whatever unit is on the screen.
 *
 *   const table = mountQuickTable({ host, id: 'vd', name: 'Cables to check', columns, onChange: rows => check(rows) });
 *   table.rows();                 // filled rows only, each with `row`, its number on the screen
 *   table.say(2, 'length', 'Enter a length above 0.');
 */
import { escapeHtml } from '../htmlSafety.mjs';
import { isFilled, parsePastedRows, readNumber } from '../../analysis/typedTable.mjs';
import { shownUnit } from '../units/unitTable.mjs';
import { getUnitSystem } from '../../units.js';

const cellName = (id, key, row) => `${id}-${key}-${row}`;

function cellHtml(id, column, row, value) {
  const name = `${column.label}, row ${row}`;
  const attributes = `id="${cellName(id, column.key, row)}" data-quick-cell="${column.key}" aria-label="${escapeHtml(name)}"`;
  if (column.kind === 'list') {
    return `<select ${attributes}><option value=""></option>${column.options.map(option => `<option value="${escapeHtml(option.value)}"${option.value === value ? ' selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}</select>`;
  }
  return `<input ${attributes} type="${column.kind === 'number' ? 'number' : 'text'}"${column.kind === 'number' ? ` step="any"${column.signed ? '' : ' min="0"'} inputmode="${column.signed ? 'text' : 'decimal'}"` : ' autocomplete="off"'} class="quick-cell--${column.kind || 'text'}">`;
}

/**
 * @param {{ host: any, id: string, name: string, columns: any[], onChange: (rows: any[]) => void, example?: any[], hint?: string, blankRows?: number }} options
 */
export function mountQuickTable({ host, id, name, columns, onChange, example = [], hint = '', blankRows = 3 }) {
  host.classList.add('quick-entry');
  host.innerHTML = `<div class="quick-entry__scroll"><table class="quick-entry__table" id="${id}-table" aria-label="${escapeHtml(name)}">
      <thead><tr>${columns.map(column => `<th scope="col"${column.baseUnit ? ` data-base-unit="${column.baseUnit}"` : ''}>${escapeHtml(column.label)}${column.unit ? ` (${escapeHtml(column.unit)})` : ''}</th>`).join('')}<th scope="col"><span class="visually-hidden">Remove</span></th></tr></thead>
      <tbody></tbody></table></div>
    <ul class="quick-entry__messages" id="${id}-messages" role="status"></ul>
    <div class="quick-entry__actions">
      <button type="button" class="btn" data-quick-do="add">Add a row</button>
      <button type="button" class="btn" data-quick-do="paste" aria-expanded="false" aria-controls="${id}-paste">Paste from Excel</button>
      ${example.length ? '<button type="button" class="btn" data-quick-do="example">Fill in an example</button>' : ''}
      <button type="button" class="btn" data-quick-do="clear">Clear</button>
    </div>
    <div class="quick-entry__paste" id="${id}-paste" hidden>
      <label for="${id}-paste-text">Paste the cells here, with or without their headings</label>
      <textarea id="${id}-paste-text" rows="4" spellcheck="false"></textarea>
      <p class="field-hint">Order without headings: ${escapeHtml(columns.map(column => column.label.toLowerCase()).join(', '))}. You can also paste straight into a cell.</p>
      <button type="button" class="btn" data-quick-do="use-paste">Add these rows</button>
    </div>
    ${hint ? `<p class="field-hint">${escapeHtml(hint)}</p>` : ''}
    <p class="quick-entry__notes" role="status"></p>`;
  const body = host.querySelector('tbody');
  const notes = host.querySelector('.quick-entry__notes');
  const messages = host.querySelector('.quick-entry__messages');
  const pasteBox = host.querySelector('.quick-entry__paste');
  const lines = () => [...body.children];
  let told = [];
  /** Written only when they differ, because a screen reader reads each new writing aloud. */
  const writeMessages = () => {
    const html = told.map(text => `<li>${escapeHtml(text)}</li>`).join('');
    if (messages.dataset.shown === html) return;
    messages.dataset.shown = html;
    messages.innerHTML = html;
  };
  const cell = (line, key) => line.querySelector(`[data-quick-cell="${key}"]`);
  let next = 0;

  function addRow(values = {}) {
    next += 1;
    const line = document.createElement('tr');
    line.innerHTML = `${columns.map(column => `<td>${cellHtml(id, column, next, values[column.key] ?? column.start ?? '')}</td>`).join('')}<td><button type="button" class="quick-entry__remove" data-quick-do="remove" aria-label="Remove row ${next}" title="Remove this row">×</button></td>`;
    body.appendChild(line);
    fillRow(line, Object.fromEntries(columns.map(column => [column.key, values[column.key] ?? column.start ?? ''])));
    return line;
  }
  const fillRow = (line, values) => Object.entries(values).forEach(([key, value]) => { const field = cell(line, key); if (field) field.value = String(value ?? ''); });
  const readRow = line => Object.fromEntries(columns.map(column => [column.key, String(cell(line, column.key)?.value ?? '').trim()]));
  const rows = () => lines().map((line, index) => ({ line, row: index + 1, values: readRow(line) })).filter(({ values }) => isFilled(values, columns))
    .map(({ row, values }) => ({ row, ...Object.fromEntries(columns.map(column => [column.key, column.kind === 'number' ? readNumber(values[column.key]) : values[column.key]])) }));

  /** After a row is taken out the ones below it move up, so they are named by where they stand. The messages count the same way. */
  const nameRows = () => lines().forEach((line, index) => {
    columns.forEach(column => cell(line, column.key).setAttribute('aria-label', `${column.label}, row ${index + 1}`));
    line.querySelector('[data-quick-do="remove"]').setAttribute('aria-label', `Remove row ${index + 1}`);
  });

  let timer = 0;
  const changed = () => { clearTimeout(timer); timer = setTimeout(() => onChange(rows()), 120); };
  const now = () => { clearTimeout(timer); onChange(rows()); };

  function take(text, line, from) {
    const { rows: pasted, notes: said } = parsePastedRows(text, columns, { from, shownUnit: base => shownUnit(base, getUnitSystem()) });
    if (!pasted.length) { notes.textContent = 'There were no rows in what you pasted.'; return false; }
    let at = line ? lines().indexOf(line) : lines().findIndex(item => !isFilled(readRow(item), columns));
    if (at < 0) at = lines().length;
    pasted.forEach((values, index) => fillRow(lines()[at + index] || addRow(), values));
    notes.textContent = [`${pasted.length} ${pasted.length === 1 ? 'row' : 'rows'} pasted.`, ...said.slice(0, 5), ...(said.length > 5 ? [`And ${said.length - 5} more.`] : [])].join(' ');
    now();
    return true;
  }

  const actions = {
    add() { const line = addRow(); cell(line, columns[0].key).focus(); },
    remove(button) {
      const line = button.closest('tr');
      const at = lines().indexOf(line);
      line.remove();
      if (!body.children.length) addRow();
      nameRows();
      (lines()[Math.min(at, lines().length - 1)].querySelector('[data-quick-do="remove"]')).focus();
      now();
    },
    paste(button) { pasteBox.hidden = !pasteBox.hidden; button.setAttribute('aria-expanded', String(!pasteBox.hidden)); if (!pasteBox.hidden) pasteBox.querySelector('textarea').focus(); },
    'use-paste'() {
      const area = pasteBox.querySelector('textarea');
      if (!take(area.value, null, columns[0].key)) return;
      area.value = '';
      actions.paste(host.querySelector('[data-quick-do="paste"]'));
    },
    example() { setRows(example); notes.textContent = 'These are example numbers. Type over them.'; now(); },
    clear() { setRows([]); notes.textContent = ''; now(); },
  };
  function setRows(values) {
    body.replaceChildren();
    next = 0;
    values.forEach(row => addRow(row));
    while (body.children.length < Math.max(1, values.length ? 0 : blankRows)) addRow();
  }

  host.addEventListener('click', event => {
    const button = event.target.closest?.('[data-quick-do]');
    if (button) actions[button.dataset.quickDo](button);
  });
  ['input', 'change'].forEach(type => body.addEventListener(type, changed));
  body.addEventListener('paste', event => {
    const field = event.target.closest?.('[data-quick-cell]');
    const text = event.clipboardData?.getData('text') || '';
    // One value goes into its cell as usual.
    if (!field || !/[\t\n]/.test(text.trim())) return;
    event.preventDefault();
    take(text, field.closest('tr'), field.dataset.quickCell);
  });
  // Enter goes down, as in a spreadsheet, and makes a new row at the end.
  body.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !event.target.matches?.('input')) return;
    event.preventDefault();
    const at = lines().indexOf(event.target.closest('tr'));
    cell(lines()[at + 1] || addRow(), event.target.dataset.quickCell).focus();
  });
  setRows([]);
  return {
    rows,
    setRows(values) { setRows(values); now(); },
    /** A message for one cell, marked on the cell and written under the table. `row` is the number a row has in rows(). */
    say(row, key, text) {
      const field = cell(lines()[row - 1] || host, key);
      if (!field || !text) return;
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', `${id}-messages`);
      told.push(`Row ${row}: ${text}`);
      queueMicrotask(writeMessages);
    },
    clearMessages() {
      told = [];
      queueMicrotask(writeMessages);
      body.querySelectorAll('[aria-invalid]').forEach(field => { field.removeAttribute('aria-invalid'); field.removeAttribute('aria-describedby'); });
    },
  };
}
