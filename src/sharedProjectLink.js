/**
 * Project share links of the self-hosted server: /oneline.html?snapshotToken=...
 *
 * The page opens the shared project as a separate local project, so the
 * visitor's own projects stay as they are. A read-only link is a copy that
 * ends there. For an edit link a bar on the page sends the changes back; the
 * server refuses them when the shared project changed in the meantime.
 */
import { exportProject, getLastProjectImportError, getProjectSaveState, loadProject } from '../dataStore.mjs';
import {
  getProjectState,
  listSavedProjects,
  readProjectSessionValue,
  removeProjectSessionValue,
  removeSavedProject,
  writeProjectSessionValue,
  writeSavedProject
} from '../projectStorage.js';
import { openModal, showAlertModal } from './components/modal.js';

const TOKEN_PARAM = 'snapshotToken';
// Kept for this tab only: whoever holds the token can edit the shared project.
const LINK_KEY = 'ctrSharedProjectLink';

/** A name for the local copy that no saved project has yet. */
function availableName(project) {
  const taken = new Set(listSavedProjects().map(name => name.toLowerCase()));
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? `${project} (shared)` : `${project} (shared ${n})`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

async function requestShared(token, options) {
  let res;
  try {
    res = await fetch(`/shared/${encodeURIComponent(token)}`, options);
  } catch {
    return { ok: false, status: 0, error: 'The server could not be reached. Check your connection and try again.' };
  }
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body, error: typeof body?.error === 'string' ? body.error : `Server error ${res.status}` };
}

function confirmOpen({ name, project, link }) {
  const openProject = getProjectSaveState();
  const parts = [
    link.mode === 'edit'
      ? `"${project}" opens as a separate project named "${name}". Use "Send changes" on the One-Line page to put your changes into the shared project.`
      : `This is a copy of "${project}" as it was shared on ${new Date(link.createdAt).toLocaleString()}. It opens as a separate project named "${name}"; changes you make stay on this device.`
  ];
  if (openProject.state === 'unsaved') {
    parts.push(`Changes to "${openProject.projectName}" since its last save will be lost. Cancel and save it first to keep them.`);
  } else if (openProject.state === 'unnamed') {
    parts.push('Work you have not saved as a project will be lost. Cancel and save it first to keep it.');
  }
  return openModal({
    title: 'Open shared project?',
    message: parts.join(' '),
    primaryText: 'Open',
    secondaryText: 'Cancel',
    onSubmit: () => true
  });
}

/**
 * Open the project behind a share token as a new local project.
 * @returns {Promise<string>} the local project's name, or '' when nothing was opened.
 */
export async function openSharedProject(token, { confirm = confirmOpen, alert = showAlertModal } = {}) {
  const shared = await requestShared(token);
  if (!shared.ok) {
    await alert('Shared Project Unavailable', shared.error);
    return '';
  }
  const { snapshot: link, version, data } = shared.body;
  if (!link?.project || !data || typeof data !== 'object') {
    await alert('Shared Project Unavailable', 'The server sent no project for this link.');
    return '';
  }
  const name = availableName(link.project);
  if ((await confirm({ name, project: link.project, link })) !== true) return '';
  try {
    writeSavedProject(name, data, { replace: true });
    if (!loadProject(name)) throw new Error(getLastProjectImportError() || 'The shared project could not be read.');
  } catch (err) {
    console.error('Opening the shared project failed', err);
    try { removeSavedProject(name); } catch { /* it was never stored */ }
    await alert('Shared Project Unavailable', `The shared project could not be opened. ${err?.message || ''}`.trim());
    return '';
  }
  if (link.mode === 'edit') {
    writeProjectSessionValue(LINK_KEY, { token, name, project: link.project, version, expiresAt: link.expiresAt });
  } else {
    removeProjectSessionValue(LINK_KEY);
  }
  return name;
}

/** The edit link behind the project that is open in this tab, or null. */
export function getActiveSharedLink() {
  const link = readProjectSessionValue(LINK_KEY, null);
  if (!link?.token || link.name !== getProjectState()?.name) return null;
  return link;
}

/**
 * Put the open project into the shared project its edit link belongs to.
 * @returns {Promise<{ ok: boolean, ended?: boolean, message: string }>}
 */
export async function sendSharedChanges() {
  const link = getActiveSharedLink();
  if (!link) return { ok: false, ended: true, message: 'This project was not opened from an edit link.' };
  const reply = await requestShared(link.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: exportProject(), baseVersion: link.version })
  });
  if (reply.ok) {
    writeProjectSessionValue(LINK_KEY, { ...link, version: reply.body.version });
    return { ok: true, message: reply.body.unchanged ? 'The shared project already has these changes.' : `Your changes are in the shared project "${link.project}".` };
  }
  if (reply.status === 409) {
    return { ok: false, message: `"${link.project}" was changed by someone else after you opened it, so nothing was sent. Open the link again to get the current version. Your changes stay in "${link.name}".` };
  }
  if (reply.status === 404 || reply.status === 403) {
    removeProjectSessionValue(LINK_KEY);
    return { ok: false, ended: true, message: `${reply.error} Your changes stay in "${link.name}".` };
  }
  return { ok: false, message: reply.error };
}

function mountSharedProjectBar() {
  const link = getActiveSharedLink();
  const main = document.querySelector('main');
  if (!link || !main) return;
  const bar = document.createElement('div');
  bar.className = 'shared-project-bar';
  const text = document.createElement('span');
  text.setAttribute('role', 'status');
  text.textContent = `Shared project "${link.project}". Your changes stay here until you send them. The link ends ${new Date(link.expiresAt).toLocaleString()}.`;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn';
  button.textContent = 'Send changes';
  button.addEventListener('click', async () => {
    button.disabled = true;
    const result = await sendSharedChanges();
    text.textContent = result.message;
    button.disabled = false;
    if (result.ended) button.remove();
  });
  bar.append(text, button);
  main.prepend(bar);
}

async function start() {
  const url = new URL(window.location.href);
  const token = url.searchParams.get(TOKEN_PARAM);
  if (!token) {
    mountSharedProjectBar();
    return;
  }
  // The token gives access to the project: keep it out of history and links.
  url.searchParams.delete(TOKEN_PARAM);
  window.history.replaceState(null, '', url);
  const name = await openSharedProject(token);
  if (!name) return;
  window.location.hash = encodeURIComponent(name);
  window.location.reload();
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && window.location?.href) {
  // site.js opens the project named in the URL first, then sets this.
  if (window.__ctrProjectReady) start();
  else window.addEventListener('ctr:project-ready', () => { start(); }, { once: true });
}
