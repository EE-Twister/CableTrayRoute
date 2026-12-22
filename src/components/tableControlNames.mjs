// @ts-check
/**
 * Names for the fields in an editable table. A field in a cell has no label of
 * its own, so a screen reader said only "edit text"; it now says the column and
 * the row, such as "Voltage, row 3".
 */

/** @param {Element} cell */
const cellIndex = cell => Array.from(cell.parentElement?.children || []).indexOf(cell);

/**
 * Name the fields of a batch form, where a "change this" checkbox carries the
 * label and the field after it does not.
 * @param {Element} form
 * @param {string} what what the change applies to, such as "the selected loads"
 */
export function nameBatchFields(form, what) {
  form.querySelectorAll('[data-batch-toggle]').forEach(toggle => {
    const name = toggle.getAttribute('data-batch-toggle');
    const label = (toggle.closest('label')?.textContent || '').trim();
    if (label) form.querySelector(`[data-batch-field="${name}"]`)?.setAttribute('aria-label', `${label} for ${what}`);
  });
}

/**
 * Give every field in the table's body that has no name its column heading (or the
 * heading's data-label, for one that holds more than its name) and row number.
 * @param {Element|null|undefined} table a table, or its body
 */
export function nameTableControls(table) {
  const root = table?.closest('table') || table;
  if (!root) return;
  const headings = Array.from(root.querySelectorAll('thead tr:last-child > th'))
    .map(heading => heading.getAttribute('data-label') || heading.textContent || '');
  Array.from(root.querySelectorAll('tbody tr')).forEach((row, rowIndex) => {
    row.querySelectorAll('input, select, textarea').forEach(field => {
      if (field.closest('label') || field.getAttribute('aria-labelledby')) return;
      if (field.getAttribute('aria-label') && !field.hasAttribute('data-row-named')) return;
      const cell = /** @type {HTMLElement|null} */ (field.closest('td, th'));
      const heading = cell && (cell.dataset.label || headings[cellIndex(cell)] || '').trim().replace(/\s+/g, ' ');
      if (!heading) return;
      field.setAttribute('aria-label', `${heading}, row ${rowIndex + 1}`);
      field.setAttribute('data-row-named', '');
    });
  });
}
