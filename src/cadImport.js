import { openModal, showAlertModal } from './components/modal.js';
import { describeCadImport } from './importers/cadMerge.mjs';

/** Show what a CAD import adds and changes. Resolves to true to go ahead. */
async function confirmCadImport(plan) {
  const updates = plan.trays.updated.length + plan.conduits.updated.length;
  const confirmed = await openModal({
    title: 'Import CAD',
    description: updates
      ? 'This file changes raceways that are already in the project.'
      : 'This file adds raceways to the project.',
    primaryText: updates ? 'Import and change' : 'Import',
    render(body) {
      const list = body.ownerDocument.createElement('ul');
      describeCadImport(plan).forEach(line => {
        const item = body.ownerDocument.createElement('li');
        item.textContent = line;
        list.appendChild(item);
      });
      body.appendChild(list);
    }
  });
  return confirmed === true;
}

/**
 * Import a CAD file after showing what it changes.
 * @param {File} file
 * @param {(file: File, options: object) => Promise<object>} importFromCad The
 *   page's own dataStore function, so the page's copy of the store is used.
 * @returns {Promise<boolean>} Whether the project changed.
 */
export async function importCadFile(file, importFromCad) {
  let result;
  try {
    result = await importFromCad(file, { confirm: confirmCadImport });
  } catch (error) {
    console.error('CAD import failed', error);
    await showAlertModal('Import CAD', `The file could not be imported, and nothing was changed. ${error?.message || ''}`.trim());
    return false;
  }
  if (result.applied) return true;
  if (result.plan.isEmpty) {
    await showAlertModal('Import CAD', 'No trays or conduits were found in this file. Nothing was changed.');
  } else if (!result.plan.hasChanges) {
    await showAlertModal('Import CAD', ['Nothing was changed.', ...describeCadImport(result.plan)].join(' '));
  } else if (result.confirmed) {
    await showAlertModal('Import CAD', 'The raceways could not be stored in this browser. Nothing was changed.');
  }
  return false;
}
