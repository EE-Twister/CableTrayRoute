// The One-Line Label Prefixes dialog: a table with one text field per
// component subtype. It reuses a single #prefix-modal overlay, closes on
// Escape or a click outside, and hands the edited prefixes to onSave.
// Which subtypes are listed and how the form is read are in
// labelPrefixesModel.mjs; oneline.js owns the stored prefixes.

import { readPrefixEntries } from './labelPrefixesModel.mjs';

export const LABEL_PREFIXES_DIALOG = Object.freeze({
  title: 'Label Prefixes',
  help: 'Update the prefix used for auto-generated labels by subtype.',
  empty: 'No component prefixes available to edit'
});

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} text
 * @param {string} [className]
 */
function textElement(doc, tag, text, className) {
  const el = doc.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}

/**
 * @param {Document} doc
 * @param {string} scope
 * @param {string} text
 */
function headerCell(doc, scope, text) {
  const th = /** @type {HTMLTableCellElement} */ (textElement(doc, 'th', text));
  th.scope = scope;
  return th;
}

/**
 * Open the dialog for the given subtypes. valueFor gives the prefix shown for
 * a subtype; onSave receives the prefixes to store.
 *
 * @param {{
 *   doc: Document,
 *   subtypes: readonly string[],
 *   valueFor: (subtype: string) => string,
 *   onSave: (prefixes: Record<string, string>) => void
 * }} deps
 */
export function openLabelPrefixesDialog({ doc, subtypes, valueFor, onSave }) {
  /** @type {any} */
  let modal = doc.getElementById('prefix-modal');
  if (!modal) {
    modal = doc.createElement('div');
    modal.id = 'prefix-modal';
    modal.className = 'prop-modal';
    doc.body.appendChild(modal);
  }
  if (modal._outsideHandler) modal.removeEventListener('click', modal._outsideHandler);
  if (modal._keyHandler) doc.removeEventListener('keydown', modal._keyHandler);
  modal.innerHTML = '';

  const form = doc.createElement('form');
  form.id = 'prefix-form';

  /** @param {MouseEvent} e */
  const outsideHandler = e => { if (e.target === modal) closeModal(); };
  /** @param {KeyboardEvent} e */
  const keyHandler = e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeModal();
    }
  };
  function closeModal() {
    modal.classList.remove('show');
    modal.removeEventListener('click', outsideHandler);
    doc.removeEventListener('keydown', keyHandler);
    delete modal._outsideHandler;
    delete modal._keyHandler;
  }

  const header = doc.createElement('div');
  header.className = 'modal-header';
  header.appendChild(textElement(doc, 'h3', LABEL_PREFIXES_DIALOG.title));
  form.appendChild(header);
  form.appendChild(textElement(doc, 'p', LABEL_PREFIXES_DIALOG.help));

  const table = doc.createElement('table');
  table.className = 'prefix-table';
  const thead = doc.createElement('thead');
  const headRow = doc.createElement('tr');
  headRow.append(headerCell(doc, 'col', 'Subtype'), headerCell(doc, 'col', 'Prefix'));
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = doc.createElement('tbody');
  subtypes.forEach(sub => {
    const row = doc.createElement('tr');
    row.appendChild(headerCell(doc, 'row', sub));
    const inputCell = doc.createElement('td');
    const input = doc.createElement('input');
    input.type = 'text';
    input.value = valueFor(sub);
    input.dataset.subtype = sub;
    input.setAttribute('aria-label', `Label prefix for ${sub}`);
    inputCell.appendChild(input);
    row.appendChild(inputCell);
    tbody.appendChild(row);
  });
  table.appendChild(tbody);
  form.appendChild(table);

  const actions = doc.createElement('div');
  actions.className = 'modal-actions';
  const cancelBtn = /** @type {HTMLButtonElement} */ (textElement(doc, 'button', 'Cancel', 'btn secondary-btn'));
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', () => closeModal());
  const saveBtn = /** @type {HTMLButtonElement} */ (textElement(doc, 'button', 'Save', 'btn primary-btn'));
  saveBtn.type = 'submit';
  actions.append(cancelBtn, saveBtn);
  form.appendChild(actions);

  form.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = /** @type {HTMLInputElement[]} */ ([...form.querySelectorAll('input[data-subtype]')]);
    onSave(readPrefixEntries(inputs.map(input => [input.dataset.subtype, input.value])));
    closeModal();
  });

  modal.appendChild(form);
  modal.classList.add('show');
  modal._outsideHandler = outsideHandler;
  modal._keyHandler = keyHandler;
  modal.addEventListener('click', outsideHandler);
  doc.addEventListener('keydown', keyHandler);
  const firstInput = form.querySelector('input');
  if (firstInput) firstInput.focus();
  return modal;
}
