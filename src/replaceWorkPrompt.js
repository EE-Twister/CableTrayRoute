import { createNewProject, getConduits, getDuctbanks, getLastProjectImportError, getTrays, saveProject } from '../dataStore.mjs';
import { getProjectState, listSavedProjects } from '../projectStorage.js';
import { normalizeActiveProjectName, uniqueProjectName } from './projectContext.js';
import { confirmLeaveOpenProject } from './unsavedProjectPrompt.js';
import { openModal, showAlertModal } from './components/modal.js';

/** @typedef {[number, string]} RowCount a number of rows and what one of them is, as in [14, 'cable'] */

/**
 * "14 cables, 6 trays and 1 conduit", leaving out what there is none of.
 * @param {RowCount[]} counts
 * @returns {string}
 */
export function describeRows(counts) {
  const parts = counts.filter(([count]) => count > 0).map(([count, name]) => `${count} ${name}${count === 1 ? '' : 's'}`);
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/**
 * The raceways of the open project. A conduit in a ductbank is stored in its ductbank and in the
 * list of conduits, and counts once.
 * @returns {RowCount[]}
 */
export function projectRacewayCounts() {
  const ductbanks = getDuctbanks();
  const parent = conduit => String(conduit.ductbankTag || conduit.ductbank_tag || '').trim();
  const conduits = ductbanks.reduce((sum, ductbank) => sum + (ductbank.conduits?.length || 0), 0)
    + getConduits().filter(conduit => !parent(conduit)).length;
  return [[getTrays().length, 'tray'], [conduits, 'conduit'], [ductbanks.length, 'ductbank']];
}

/**
 * Ask before a button replaces or deletes rows that are not its own. Nothing is asked when there are
 * no rows to lose. The focus starts on Cancel, so Enter changes nothing.
 *
 * @param {{ rows: RowCount[], action?: string, detail: string, practice?: boolean }} question
 *   `action` is the verb of the title and the button; `detail` says what happens; `practice` offers
 *   the sample as a project of its own.
 * @returns {Promise<'go'|'practice'|'cancel'>}
 */
export async function askBeforeLosingRows({ rows, action = 'Replace', detail, practice = false }) {
  const list = describeRows(rows);
  if (!list) return 'go';
  /** @type {'go'|'practice'|'cancel'} */
  let answer = 'cancel';
  await openModal({
    title: `${action} ${list}?`,
    description: detail,
    primaryText: action,
    secondaryText: 'Cancel',
    closeOnBackdrop: false,
    defaultWidth: 'medium',
    onSubmit() {
      answer = 'go';
      return true;
    },
    render(container, controls) {
      controls.primaryBtn.className = 'btn btn-danger';
      if (practice) {
        const open = container.ownerDocument.createElement('button');
        open.type = 'button';
        open.className = 'btn secondary-btn';
        open.dataset.replaceChoice = 'practice';
        open.textContent = 'Open as a practice project';
        open.addEventListener('click', () => {
          answer = 'practice';
          controls.close(true);
        });
        controls.primaryBtn.before(open);
      }
      return controls.secondaryBtn;
    }
  });
  return answer;
}

/**
 * Put sample rows in a new project of their own and open it. The project that was open keeps its
 * saved copy; unsaved work is asked about first.
 *
 * @param {string} name a name for the project; a number is added when it is taken
 * @param {{ cables?: object[], trays?: object[], conduits?: object[], ductbanks?: object[] }} rows
 * @param {{ store?: () => void }} [options] `store` adds what is not a schedule of cables or raceways
 * @returns {Promise<boolean>} whether it was opened
 */
export async function openPracticeProject(name, rows, { store } = {}) {
  if (!(await confirmLeaveOpenProject('open the practice project'))) return false;
  const projectName = uniqueProjectName(name, [...listSavedProjects(), normalizeActiveProjectName(getProjectState()?.name)].filter(Boolean));
  if (!createNewProject(projectName, rows)) {
    await showAlertModal('Practice Project Not Created', `${getLastProjectImportError() || 'It could not be stored in this browser.'} Your own project was not changed.`);
    return false;
  }
  if (store) {
    store();
    saveProject(projectName);
  }
  history.replaceState(null, '', `${location.pathname}${location.search}#${encodeURIComponent(projectName)}`);
  // The page still shows the rows of the project it was opened with.
  location.reload();
  return true;
}
