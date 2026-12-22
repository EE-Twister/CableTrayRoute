// The notice above the drawing when symbols are gone but their schedule rows
// are not, and the dialog that asks which rows to remove. The rows and the
// wording are in orphanScheduleRows.mjs.

import { orphanRowsMessage } from './orphanScheduleRows.mjs';

const NOTICE_ID = 'orphan-rows-notice';

function button(doc, text, onClick) {
  const element = doc.createElement('button');
  element.type = 'button';
  element.className = 'btn';
  element.textContent = text;
  element.addEventListener('click', onClick);
  return element;
}

/**
 * @param {{
 *   doc: Document,
 *   orphans: import('./orphanScheduleRows.mjs').OrphanRow[],
 *   openModal: (options: Record<string, any>) => Promise<any>,
 *   onSettle: (orphans: any[], removeKeys: Set<string>) => void
 * }} deps
 */
export function renderOrphanRowsNotice({ doc, orphans, openModal, onSettle }) {
  const existing = doc.getElementById(NOTICE_ID);
  if (!orphans.length) {
    existing?.remove();
    return;
  }
  const workspace = doc.querySelector('.oneline-card .workspace');
  if (!workspace) return;
  const notice = existing || doc.createElement('div');
  if (!existing) {
    notice.id = NOTICE_ID;
    notice.className = 'oneline-notice';
    notice.setAttribute('role', 'status');
    workspace.before(notice);
  }
  const text = doc.createElement('span');
  text.textContent = orphanRowsMessage(orphans);
  notice.replaceChildren(
    text,
    button(doc, 'Remove Rows…', () => openOrphanRowsDialog({ doc, orphans, openModal, onSettle })),
    button(doc, 'Keep Rows', () => onSettle(orphans, new Set()))
  );
}

/**
 * Lists every row with a box. Rows the One-Line made are ticked; a row with
 * anything entered in a schedule is not.
 */
export async function openOrphanRowsDialog({ doc, orphans, openModal, onSettle }) {
  const boxes = new Map();
  const confirmed = await openModal({
    title: 'Remove Schedule Rows',
    description: 'These rows have no symbol on the One-Line any more. Ticked rows are removed; the others stay in their schedule.',
    primaryText: 'Apply',
    secondaryText: 'Cancel',
    render(container, controller) {
      const group = doc.createElement('fieldset');
      const legend = doc.createElement('legend');
      legend.textContent = 'Rows to remove';
      group.appendChild(legend);
      orphans.forEach(row => {
        const label = doc.createElement('label');
        label.className = 'orphan-row-choice';
        const box = doc.createElement('input');
        box.type = 'checkbox';
        box.checked = row.made;
        boxes.set(row.key, box);
        const text = doc.createElement('span');
        text.textContent = `${row.tag} (${row.detail})${row.made ? '' : ': may hold values entered in the schedule'}`;
        label.append(box, text);
        group.appendChild(label);
      });
      container.appendChild(group);
      controller?.setInitialFocus?.(boxes.values().next().value);
      return null;
    }
  });
  if (!confirmed) return;
  onSettle(orphans, new Set([...boxes].filter(([, box]) => box.checked).map(([key]) => key)));
}
