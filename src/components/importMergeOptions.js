/** The questions a merge import asks, and its preview. Shared by the schedule import dialogs. */

function createSelect(labelText, id, choices, onChange) {
  const label = document.createElement('label');
  label.className = 'modal-form-field';
  label.textContent = labelText;
  const select = document.createElement('select');
  select.id = id;
  choices.forEach(([value, text]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.appendChild(option);
  });
  select.value = choices[0][0];
  select.addEventListener('change', onChange);
  label.appendChild(select);
  return { label, select };
}

/**
 * @param {() => void} onChange
 * @returns {{ elements: HTMLElement[], setMode: (mode: string) => void, read: () => { overwriteConflicts: boolean, clearBlanks: boolean } }}
 */
export function createImportMergeOptions(onChange) {
  const conflicts = createSelect('When the file and the schedule differ', 'import-conflict-mode', [
    ['keep', 'Keep the value on the schedule'],
    ['file', 'Use the value from the file']
  ], onChange);
  const blanks = createSelect('Blank cells in the file', 'import-blank-mode', [
    ['ignore', 'Leave the schedule as it is'],
    ['clear', 'Clear the value on the schedule']
  ], onChange);
  const elements = [conflicts.label, blanks.label];
  return {
    elements,
    setMode(mode) { elements.forEach(element => { element.hidden = mode !== 'merge'; }); },
    read: () => ({ overwriteConflicts: conflicts.select.value === 'file', clearBlanks: blanks.select.value === 'clear' })
  };
}

const counted = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const shown = value => (Array.isArray(value) ? value.join(', ') : String(value ?? ''));

/**
 * @param {ReturnType<typeof import('../../analysis/scheduleWorkflow.mjs').previewRecordImport>} preview
 * @param {(field: string) => string} labelOf column label of a field
 * @returns {string[]} the lines to show, first the totals
 */
export function describeImportPreview(preview, labelOf = field => field) {
  const lines = [
    `Preview: ${preview.creates} create, ${preview.updates} update, ${preview.conflicts} conflict, ${preview.unchanged} unchanged.`,
    `${counted(preview.preserved, 'existing row')} not in the file stay${preview.preserved === 1 ? 's' : ''}${preview.removed ? `, ${preview.removed} removed by replace mode` : ''}.`
  ];
  if (preview.repeated) lines.push(`${counted(preview.repeated, 'row')} repeat${preview.repeated === 1 ? 's' : ''} a new ID from the file and will be merged into one row.`);
  if (preview.replacedValues) lines.push(`${counted(preview.replacedValues, 'value')} on the schedule will be replaced by the file.`);
  if (preview.clearedValues) lines.push(`${counted(preview.clearedValues, 'value')} on the schedule will be cleared.`);
  const kept = preview.details.flatMap(detail => (detail.conflicts || []).map(conflict => ({ ...conflict, identity: detail.identity })));
  if (kept.length) {
    lines.push(`${counted(kept.length, 'value')} in the file differ${kept.length === 1 ? 's' : ''} and will not be used:`);
    kept.slice(0, 5).forEach(({ identity, field, current, incoming }) => lines.push(`${identity.toUpperCase()}, ${labelOf(field)}: ${shown(current)} stays, not ${shown(incoming)}`));
    if (kept.length > 5) lines.push(`and ${kept.length - 5} more.`);
  }
  return lines;
}

/** @param {HTMLElement} panel @param {string[]} lines */
export function showImportPreview(panel, lines) {
  panel.innerHTML = '';
  lines.forEach(line => {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    panel.appendChild(paragraph);
  });
}
