/**
 * The quiet lines under a page's heading that say where the work on it goes:
 *  - with no project open, that it is kept in this browser, and "Save as a project";
 *  - with a project open, that work typed before it was opened is still here;
 *  - on calculator and study pages of a project, the "Quick calculation" switch.
 */
import { hasNamedProjectContext, saveQuickCalculation, scratch } from '../../dataStore.mjs';
import {
  clearWorkingCopy, getOutOfDateTabMessage, getProjectState, getProjectStorageDiagnostics, isWorkingCopyOutOfDate,
  readProjectSessionValue, writeProjectSessionValue
} from '../../projectStorage.js';
import { PROJECT_SAVE_STATE_EVENT } from '../projectSaveState.js';
import { QUICK_CALCULATION_EVENT, endQuickCalculation, hasQuickResults, isQuickCalculationOn, startQuickCalculation } from '../quickCalculation.mjs';
import { normalizeActiveProjectName } from '../projectContext.js';
import { pageFileName } from '../utils/pageName.js';
import { openModal, showAlertModal } from './modal.js';
import { NAV_ROUTES } from './navRoutes.js';

const SCHEDULE_PAGES = new Set(['equipmentlist.html', 'loadlist.html', 'cableschedule.html', 'racewayschedule.html', 'panelschedule.html']);
/** Calculators the menu lists outside "Studies". Pages that edit the project's own records are left out. */
const CALCULATOR_PAGES = new Set(['cabletrayfill.html', 'conduitfill.html', 'conduitbend.html', 'supportspan.html', 'cableFaultBracing.html']);
const HIDDEN_KEY = 'ctrKeptScratchHidden';
const HOST_ID = 'workspace-lines';
const KEPT_SCRATCH_STORAGE_KEY = 'CTR_SCRATCH_V1';

/** @param {string} page @returns {{schedule: boolean, calculator: boolean, offersKept: boolean, project: boolean}} */
export function describePage(page) {
  const route = NAV_ROUTES.find(entry => entry.href === page);
  const schedule = SCHEDULE_PAGES.has(page);
  return {
    schedule,
    calculator: route?.section === 'Studies' || route?.group === 'Structural' || CALCULATOR_PAGES.has(page),
    offersKept: schedule || page === 'index.html' || page === 'workflowdashboard.html',
    project: ['Home', 'Workflow', 'Studies'].includes(route?.section)
  };
}

/**
 * What the lines say. Kept apart from the page so it can be tested.
 * @param {{page: ReturnType<typeof describePage>, projectName: string, typed: {text: string}|null,
 *   kept: Array<{id: string, text: string}>, stores: boolean, quick: {on: boolean, waiting: boolean}}} now
 * @returns {Array<{kind: string, id?: string, text: string, actions: string[]}>}
 */
export function describeWorkspaceLines({ page, projectName, typed, kept, stores, quick }) {
  const lines = [];
  if (!projectName && page.project && (typed || page.schedule)) {
    if (!stores) {
      lines.push({ kind: 'scratch', text: 'Not in a project. This browser is not storing it, so it is lost when you leave this page. Use Export Project in Settings to keep it.', actions: [] });
    } else if (typed) lines.push({ kind: 'scratch', text: 'Not in a project. Kept in this browser.', actions: ['save', 'clear'] });
    else lines.push({ kind: 'scratch', text: 'Not in a project. What you enter is kept in this browser.', actions: [] });
  }
  if (page.offersKept) {
    kept.forEach(({ id, text }) => lines.push({
      kind: 'kept',
      id,
      text: `Typed with no project open and still kept in this browser: ${text}.`,
      actions: [...(!projectName && !typed ? ['bringBack'] : []), 'saveKept', 'delete', 'hide']
    }));
  }
  if (projectName && page.calculator) {
    lines.push(quick.on
      ? { kind: 'quick', text: `Nothing on this page is written to "${projectName}".${quick.waiting ? ' It is lost when you leave this page.' : ''}`, actions: ['quick', ...(quick.waiting ? ['saveQuick'] : [])] }
      : { kind: 'quick', text: `Results on this page go into "${projectName}".`, actions: ['quick'] });
  }
  return lines;
}

const LABELS = {
  save: 'Save as a project', clear: 'Clear', bringBack: 'Bring back', saveKept: 'Save as a project', delete: 'Delete', hide: 'Not now', saveQuick: 'Save to project'
};
let notice = '';

function readNow() {
  const page = describePage(pageFileName());
  const isNamed = hasNamedProjectContext();
  const projectName = normalizeActiveProjectName(getProjectState()?.name);
  const hidden = new Set(readProjectSessionValue(HIDDEN_KEY, []) || []);
  return {
    page,
    projectName,
    // The ?e2e pages have neither a project nor scratch work.
    skip: (isNamed && !projectName) || isWorkingCopyOutOfDate(),
    typed: scratch.describe(),
    kept: page.offersKept ? scratch.list().filter(entry => !hidden.has(entry.id)) : [],
    stores: getProjectStorageDiagnostics().persistentStorageAvailable,
    quick: { on: isQuickCalculationOn(), waiting: hasQuickResults() }
  };
}

async function confirmDelete(text) {
  return await openModal({
    title: `Delete ${text}?`,
    description: 'They were typed with no project open and are in no project. This cannot be undone.',
    primaryText: 'Delete',
    secondaryText: 'Cancel',
    closeOnBackdrop: false,
    onSubmit: () => true,
    render(_container, controls) {
      controls.primaryBtn.className = 'btn btn-danger';
      return controls.secondaryBtn;
    }
  }) === true;
}

/** Off with something unsaved: ask what becomes of it. */
async function leaveQuickCalculation(projectName) {
  if (!hasQuickResults()) {
    endQuickCalculation();
    return;
  }
  /** @type {''|'save'|'drop'} */
  let answer = '';
  await openModal({
    title: 'Keep this quick calculation?',
    description: `What you worked out on this page is not in "${projectName}". Save it there, or go back to what the project holds.`,
    primaryText: 'Save to project',
    secondaryText: 'Cancel',
    onSubmit() {
      answer = 'save';
      return true;
    },
    render(container, controls) {
      const drop = container.ownerDocument.createElement('button');
      drop.type = 'button';
      drop.className = 'btn btn-danger';
      drop.textContent = 'Do not keep';
      drop.addEventListener('click', () => {
        answer = 'drop';
        controls.close(true);
      });
      controls.primaryBtn.before(drop);
      return controls.primaryBtn;
    }
  });
  if (answer === 'save') await saveQuick(projectName);
  if (answer === 'drop') {
    endQuickCalculation();
    // The page still shows the quick inputs and result.
    location.reload();
  }
}

async function saveQuick(projectName) {
  const { saved, conflicts, reason } = saveQuickCalculation();
  if (!saved) {
    await showAlertModal('Not Saved', getOutOfDateTabMessage() || (reason && `${reason} Show the case this result belongs to, then calculate again.`) || `This browser has no room to store it in "${projectName}". It is still on this page.`);
    return;
  }
  notice = conflicts.length
    ? `Saved to "${projectName}", except for a list that was changed in another tab meanwhile. Check it there.`
    : `Saved to "${projectName}".`;
}

const ACTIONS = {
  save: () => window.projectManager.saveProject({ skipManual: true }),
  async clear(line, now) {
    if (!(await confirmDelete(now.typed.text))) return;
    clearWorkingCopy();
    location.reload();
  },
  async bringBack(line) {
    if (scratch.bringBack(line.id)) location.reload();
    else await showAlertModal('Not Brought Back', 'This browser could not open it. It is still kept. Try Save as a project instead.');
  },
  async saveKept(line) {
    const name = await window.projectManager.saveKeptScratch(line.id);
    if (name) notice = `Saved as the project "${name}". Open it with Load Project.`;
  },
  async delete(line, now) {
    const { text } = now.kept.find(entry => entry.id === line.id);
    if (await confirmDelete(text)) scratch.remove(line.id);
  },
  hide(line) {
    writeProjectSessionValue(HIDDEN_KEY, [...(readProjectSessionValue(HIDDEN_KEY, []) || []), line.id]);
  },
  quick: (line, now) => {
    notice = '';
    return isQuickCalculationOn() ? leaveQuickCalculation(now.projectName) : startQuickCalculation();
  },
  saveQuick: (line, now) => saveQuick(now.projectName)
};

function quickSwitch(on) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn secondary-btn';
  button.setAttribute('role', 'switch');
  button.setAttribute('aria-checked', String(on));
  button.setAttribute('aria-label', 'Quick calculation');
  button.title = 'Try numbers on this page without writing them to the project';
  button.textContent = `Quick calculation: ${on ? 'on' : 'off'}`;
  return button;
}

function actionButton(action, on) {
  if (action === 'quick') return quickSwitch(on);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = action === 'save' || action === 'saveQuick' ? 'btn' : 'btn secondary-btn';
  button.textContent = LABELS[action];
  return button;
}

function drawLine(line, now) {
  const row = document.createElement('div');
  row.dataset.workspaceLine = line.kind;
  // Work of another day stands in a quiet box of its own, apart from the page of the project that is open.
  row.style.cssText = `${line.kind === 'kept' ? 'padding:.5rem .75rem;border:1px solid var(--color-border);border-radius:var(--radius-sm);background:var(--color-surface);font-size:.875rem;' : ''}display:flex;flex-wrap:wrap;align-items:center;gap:.5rem .75rem;margin:.5rem 0`;
  const text = document.createElement('span');
  text.setAttribute('role', 'status');
  text.setAttribute('aria-live', 'polite');
  // A screen reader only reads out text that arrives in a status already on the page.
  if (line.kind === 'notice') setTimeout(() => { text.textContent = line.text; }, 0);
  else text.textContent = line.text;
  row.appendChild(text);
  line.actions.forEach(action => {
    const button = actionButton(action, now.quick.on);
    button.dataset.workspaceAction = action;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await ACTIONS[action](line, now);
      } catch (error) {
        console.error('Workspace action failed', action, error);
        await showAlertModal('Not Done', 'The project tools did not load. Check your connection and try again.');
      }
      button.disabled = false;
      drawWorkspaceLines();
    });
    row.appendChild(button);
  });
  return row;
}

let drawn = '';

export function drawWorkspaceLines() {
  const main = document.querySelector('main');
  if (!main) return;
  const now = readNow();
  const lines = now.skip ? [] : describeWorkspaceLines(now);
  if (notice) lines.push({ kind: 'notice', text: notice, actions: [] });
  let host = document.getElementById(HOST_ID);
  if (!lines.length) {
    host?.remove();
    drawn = '';
    return;
  }
  // Redrawing takes the focus off a button, so only when something changed.
  const next = JSON.stringify(lines);
  if (host && next === drawn) return;
  drawn = next;
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    host.className = 'no-print';
    // Not an input of the study, nor part of its result.
    host.setAttribute('data-study-lifecycle-ignore', '');
    const heading = main.querySelector('.page-header') || main.querySelector('h1');
    if (heading) heading.insertAdjacentElement('afterend', host);
    else main.prepend(host);
  }
  const focused = host.contains(document.activeElement) ? document.activeElement.dataset.workspaceAction : '';
  host.replaceChildren(...lines.map(line => drawLine(line, now)));
  if (focused) host.querySelector(`[data-workspace-action="${focused}"]`)?.focus();
}

export function initWorkspaceLine() {
  const draw = () => drawWorkspaceLines();
  window.addEventListener(PROJECT_SAVE_STATE_EVENT, draw);
  window.addEventListener('ctr:storageQuotaExceeded', draw);
  window.addEventListener('storage', event => { if (event.key === KEPT_SCRATCH_STORAGE_KEY) draw(); });
  document.addEventListener(QUICK_CALCULATION_EVENT, draw);
  // The page's own script has to open the project its address names first.
  setTimeout(draw, 0);
}
