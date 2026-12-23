/** Puts typed cables into the Cable Schedule, after showing which ones. Cables that are there already are left alone. */
import { getCables, setCables } from '../../dataStore.mjs';
import { cablesToAdd } from '../../analysis/typedTable.mjs';
import { countOf } from '../../analysis/answerModel.mjs';
import { openModal, renderModalHtml, showAlertModal } from '../components/modal.js';
import { escapeHtml } from '../htmlSafety.mjs';

/**
 * @param {any[]} cables rows in the columns of the Cable Schedule, each with a `tag`
 * @returns {Promise<string>} what was done, to show on the page; '' when it was cancelled
 */
export async function addTypedCables(cables) {
  const { add, already, untagged, twice } = cablesToAdd(cables, getCables());
  const left = [
    ...(untagged ? [`${countOf(untagged, 'rows')} ${untagged === 1 ? 'has' : 'have'} no tag.`] : []),
    ...(already.length ? [`Already in the Cable Schedule and left as ${already.length === 1 ? 'it is' : 'they are'}: ${already.join(', ')}.`] : []),
    ...(twice.length ? [`Typed twice, so only the first is taken: ${twice.join(', ')}.`] : []),
  ];
  if (!add.length) {
    await showAlertModal('Nothing to add', left.join(' ') || 'Type a cable first.');
    return '';
  }
  const accepted = await openModal({
    title: `Add ${countOf(add.length, 'cables')} to the Cable Schedule?`,
    render: renderModalHtml(`<ul>${add.map(cable => `<li><strong>${escapeHtml(cable.tag)}</strong>${cable.conductor_size ? ` ${escapeHtml(cable.conductor_size)}` : ''}${cable.from_tag || cable.to_tag ? `, ${escapeHtml(cable.from_tag || '?')} to ${escapeHtml(cable.to_tag || '?')}` : ''}</li>`).join('')}</ul>${left.map(text => `<p class="field-hint">${escapeHtml(text)}</p>`).join('')}`),
    primaryText: 'Add them', secondaryText: 'Cancel',
  });
  if (!accepted) return '';
  // Somebody may have added one of them in another tab while the question was open.
  const still = cablesToAdd(add, getCables()).add;
  setCables([...getCables(), ...still]);
  return `${countOf(still.length, 'cables')} added to the Cable Schedule.`;
}
