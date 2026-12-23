/**
 * Asks before a result goes back into the Cable Schedule: every change with the old and the new value and a tick box.
 *
 *   const outcome = await offerCableChanges({
 *     title: 'Send routed lengths to the Cable Schedule',
 *     results: [{ cable: 'CBL-101', values: { length: 132.4 } }],
 *   });
 *   if (outcome?.written.length) ...   // null when the user cancelled
 */
import { applyCableProposals, proposeCableChanges } from '../../analysis/scheduleProposals.mjs';
import * as projectStore from '../../dataStore.mjs';
import { openModal, showAlertModal } from './modal.js';

/** @param {string} tag @param {string} [text] @param {string} [className] */
function el(tag, text = '', className = '') {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const shown = (value, unit) => (String(value ?? '').trim() === '' ? 'Blank' : `${value}${unit ? ` ${unit}` : ''}`);
const plural = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** One sentence for the page after the dialog closed. */
export function proposalOutcomeText({ written, skipped, notes }) {
  const cables = new Set(written.map(change => change.id)).size;
  return [
    written.length ? `${plural(written.length, 'value')} written to ${plural(cables, 'cable')} in the Cable Schedule.` : 'Nothing was written to the Cable Schedule.',
    ...skipped.map(item => `Not written: ${item.reason}`),
    ...notes,
  ].join(' ');
}

function renderRows(body, rows, controls) {
  const all = el('input');
  all.type = 'checkbox';
  const allLabel = el('label', '', 'schedule-proposal__all');
  allLabel.append(all, ' Tick every change');
  const scroller = el('div', '', 'schedule-proposal__scroll');
  const table = el('table', '', 'schedule-proposal__table');
  const head = el('tr');
  ['Write', 'Cable', 'Value', 'Now', 'New'].forEach(label => { const cell = el('th', label); cell.scope = 'col'; head.append(cell); });
  const thead = el('thead');
  thead.append(head);
  const tbody = el('tbody');
  const boxes = rows.map(row => {
    const line = el('tr');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = row.ticked;
    box.setAttribute('aria-label', `Write ${row.label.toLowerCase()} of ${row.tag}: ${shown(row.before, row.unit)} becomes ${shown(row.after, row.unit)}`);
    const first = el('td');
    first.append(box);
    const next = el('td', '', 'schedule-proposal__new');
    next.append(el('strong', shown(row.after, row.unit)));
    if (row.note) next.append(el('small', row.note, 'field-hint'));
    line.append(first, el('td', row.tag), el('td', row.label), el('td', shown(row.before, row.unit)), next);
    tbody.append(line);
    return box;
  });
  const refresh = () => {
    const count = boxes.filter(box => box.checked).length;
    all.checked = count === boxes.length;
    all.indeterminate = count > 0 && count < boxes.length;
    controls.setPrimaryDisabled(count === 0);
    controls.setPrimaryText(count ? `Write ${plural(count, 'change')}` : 'Write changes');
  };
  all.addEventListener('change', () => { const on = all.checked; boxes.forEach(box => { box.checked = on; }); refresh(); });
  boxes.forEach(box => box.addEventListener('change', refresh));
  table.append(thead, tbody);
  scroller.append(table);
  body.append(allLabel, scroller);
  refresh();
  return () => rows.filter((_, index) => boxes[index].checked);
}

/**
 * @param {{
 *   results: Array<{ cable: any, values: Record<string, any>, note?: string }>,
 *   title?: string, description?: string, tick?: 'blank'|'all',
 *   store?: { getCables: () => any[], setCables: (cables: any[]) => any }
 * }} options
 * @returns {Promise<{ written: object[], skipped: object[], notes: string[], cables: any[] } | null>} null when nothing was
 *   there to change, the user cancelled or the project could not be saved
 */
export async function offerCableChanges({ results, title = 'Send to the Cable Schedule', description = 'Only what you tick is written. Other pages read these values from the Cable Schedule.', tick = 'blank', store = projectStore }) {
  const { rows, same, notFound } = proposeCableChanges(store.getCables(), results, { tick });
  const missing = notFound.length ? `Not in the Cable Schedule, or in it twice: ${notFound.join(', ')}.` : '';
  if (!rows.length) {
    await showAlertModal('Nothing to change', [same ? 'The Cable Schedule already has these values.' : 'There is no value to send.', missing].filter(Boolean).join(' '));
    return null;
  }
  const outcome = await openModal({
    title,
    description,
    primaryText: 'Write changes',
    secondaryText: 'Cancel',
    closeOnBackdrop: false,
    defaultWidth: 'wide',
    resizable: true,
    render: (body, controls) => {
      controls.accepted = renderRows(body, rows, controls);
      const more = [same ? `${plural(same, 'value')} already agree${same === 1 ? 's' : ''} and ${same === 1 ? 'is' : 'are'} not listed.` : '', missing].filter(Boolean).join(' ');
      if (more) body.append(el('p', more, 'field-hint'));
    },
    onSubmit: controls => {
      const applied = applyCableProposals(store.getCables(), controls.accepted());
      const saved = !applied.written.length || store.setCables(applied.cables) !== false;
      return { ...applied, saved };
    },
  });
  if (!outcome) return null;
  if (!outcome.saved) {
    await showAlertModal('Not saved', 'The Cable Schedule could not be saved. Open or create a project, then send the values again.');
    return null;
  }
  return outcome;
}
