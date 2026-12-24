import { getAuthRole, getProjectName } from '../../projectStorage.js';
import { mountProfileControl } from '../authProfileControl.js';
import { observeMojibake, repairMojibakeDocument } from '../textEncoding.js';
import { mountSiteHelp } from './siteHelp.js';
import './tableBox.js';
import './resultAnnouncer.js';
import './tabKeys.js';
import './resultAutoSummary.js';
import './commandPalette.js';
import { buildLink, buildMenu, wireMenus } from './navMenu.js';
import { NAV_ROUTES, groupRoutes } from './navRoutes.js';
import { searchTools } from './toolSearch.js';
import { mountProjectRail } from './projectRail.js';
import { pageFileName } from '../utils/pageName.js';

// The page list lives in navRoutes.js; importers of this module keep using it from here.
export { NAV_ROUTES };

function routeForPage(pageName) {
  return NAV_ROUTES.find(route => route.href === pageName);
}

/** Fill the page's breadcrumb from the page list, so it names the same place as the menu does. */
export function fillBreadcrumb(currentRoute, root = document) {
  const existing = root.querySelector('.breadcrumb-trail');
  if (!existing || !currentRoute || currentRoute.section === 'Home') return;
  const list = document.createElement('ol');
  list.className = 'breadcrumb-trail';
  const add = (text, href = '') => {
    const item = document.createElement('li');
    if (href) {
      const link = document.createElement('a');
      link.href = href;
      link.textContent = text;
      item.appendChild(link);
    } else {
      item.textContent = text;
    }
    list.appendChild(item);
    return item;
  };
  add('Home', 'index.html');
  [currentRoute.section, currentRoute.group].filter(Boolean).forEach(name => add(name));
  add(currentRoute.label).setAttribute('aria-current', 'page');
  existing.replaceWith(list);
}

function mountPageTransitions() {
  // Progress bar on every page load
  const bar = document.createElement('div');
  bar.className = 'nav-progress-bar';
  document.body.insertBefore(bar, document.body.firstChild);

  // Intercept nav link clicks: fade out, then navigate
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[href]');
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('http')) return;
    if (link.hasAttribute('download') || href.startsWith('blob:') || href.startsWith('data:')) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (link.target && link.target !== '_self') return;

    e.preventDefault();
    document.body.classList.add('page-exit');
    setTimeout(() => { window.location.href = href; }, 150);
  });
}

function buildBrand() {
  const brand = document.createElement('a');
  brand.href = 'index.html';
  brand.className = 'nav-brand';
  brand.setAttribute('aria-label', 'CableTrayRoute home');

  // A piece of ladder tray, in the text's own color.
  const logo = document.createElement('span');
  logo.className = 'nav-brand-logo';
  logo.setAttribute('aria-hidden', 'true');
  logo.innerHTML = '<svg viewBox="0 0 34 26" focusable="false"><path d="M2 5h30M2 21h30" stroke-width="3.4"/><path d="M9 5v16M17 5v16M25 5v16" stroke-width="2.2"/></svg>';

  const name = document.createElement('span');
  name.className = 'nav-brand-name';
  name.textContent = 'CableTrayRoute';

  brand.appendChild(logo);
  brand.appendChild(name);
  return brand;
}

let projectManagerLoadPromise = null;

async function ensureProjectManager() {
  const existing = globalThis.projectManager;
  if (existing && existing.__ctrLazyProjectManager !== true) return existing;
  if (!projectManagerLoadPromise) {
    // Keep the action-only project manager out of every page's initial
    // bundle. The build emits this shared entry beside each page bundle.
    projectManagerLoadPromise = import(new URL('dist/projectManager.js', document.baseURI).href)
      .then(() => globalThis.projectManager)
      .finally(() => { projectManagerLoadPromise = null; });
  }
  return projectManagerLoadPromise;
}

async function runProjectAction(actionName, ...args) {
  const manager = await ensureProjectManager();
  const action = manager?.[actionName];
  if (typeof action !== 'function') {
    throw new Error('Project manager is not available.');
  }
  return action(...args);
}

function wireProjectManagerButtons() {
  const actions = [
    ['new-project-btn', 'newProject'],
    ['save-project-btn', 'saveProject'],
    ['load-project-btn', 'loadProject']
  ];
  for (const [id, actionName] of actions) {
    const button = document.getElementById(id);
    if (!button || button.dataset.projectManagerWired === 'true') continue;
    button.dataset.projectManagerWired = 'true';
    button.addEventListener('click', () => {
      runProjectAction(actionName).catch(console.error);
    });
  }
}

function installProjectManagerBridge() {
  if (typeof window === 'undefined' || window.__ctrProjectManagerBridgeInstalled) return;
  window.__ctrProjectManagerBridgeInstalled = true;
  wireProjectManagerButtons();
  if (!window.projectManager) {
    window.projectManager = {
      __ctrLazyProjectManager: true,
      newProject: (...args) => runProjectAction('newProject', ...args),
      saveProject: (...args) => runProjectAction('saveProject', ...args),
      loadProject: (...args) => runProjectAction('loadProject', ...args),
      openProjectByName: (...args) => runProjectAction('openProjectByName', ...args),
      deleteProject: (...args) => runProjectAction('deleteProject', ...args),
      renameProject: (...args) => runProjectAction('renameProject', ...args),
      closeProject: (...args) => runProjectAction('closeProject', ...args),
      saveKeptScratch: (...args) => runProjectAction('saveKeptScratch', ...args),
      saveUnsavedStudies: (...args) => runProjectAction('saveUnsavedStudies', ...args),
    };
  }
  document.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
    const active = document.activeElement;
    if (active?.isContentEditable || active?.tagName === 'TEXTAREA') return;
    if (active?.matches?.('input,select')) return;
    event.preventDefault();
    runProjectAction('saveProject').catch(console.error);
  });
}

function buildProjectActionsControl(existingProjectDisplay) {
  const wrapper = document.createElement('div');
  wrapper.id = 'project-actions-control';
  wrapper.className = 'project-actions-control';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'project-actions-trigger';
  trigger.setAttribute('aria-haspopup', 'true');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-label', 'Project actions');
  trigger.setAttribute('title', 'Project actions');

  const icon = document.createElement('img');
  icon.src = 'icons/toolbar/folder.svg';
  icon.alt = '';
  icon.setAttribute('aria-hidden', 'true');
  icon.className = 'project-actions-icon';
  icon.loading = 'lazy';
  icon.decoding = 'async';

  const display = existingProjectDisplay || document.createElement('span');
  display.id = 'project-display';
  display.classList.add('project-display-chip');
  let projectName = display.textContent.replace(/^Project:\s*/i, '').trim();
  if (!projectName) {
    try {
      projectName = String(getProjectName() || '').trim();
    } catch {
      projectName = '';
    }
  }
  renderProjectDisplayName(display, projectName);

  // Local save state of the working copy (Saved / Unsaved changes / ...).
  // Hidden until the save-state tracker reports, so pages that do not track
  // saves never show a stale or invented status.
  const syncStatus = document.createElement('span');
  syncStatus.id = 'project-sync-status';
  syncStatus.className = 'project-sync-status project-sync-status--local';
  syncStatus.hidden = true;

  // Server/cloud sync state, shown only when there is one to report, so it
  // never overwrites what the local badge says.
  const cloudStatus = document.createElement('span');
  cloudStatus.id = 'project-cloud-status';
  cloudStatus.className = 'project-sync-status project-cloud-status';
  cloudStatus.hidden = true;

  trigger.append(icon, display, syncStatus, cloudStatus);

  const panel = document.createElement('div');
  panel.className = 'project-actions-panel';
  panel.setAttribute('role', 'menu');

  // Visible project identity inside the menu, chiefly for narrow screens where
  // the trigger collapses to an icon. Screen readers get the same text from
  // the trigger's aria-label, so this stays out of the menu's item list.
  const heading = document.createElement('p');
  heading.id = 'project-actions-heading';
  heading.className = 'project-actions-heading';
  heading.setAttribute('aria-hidden', 'true');
  panel.appendChild(heading);

  const actions = [
    { label: 'New Project', action: 'newProject' },
    { label: 'Save Project', action: 'saveProject' },
    { label: 'Load Project', action: 'loadProject' },
    { label: 'Close Project', action: 'closeProject' }
  ];

  for (const item of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'project-actions-item';
    button.setAttribute('role', 'menuitem');
    button.textContent = item.label;
    button.dataset.projectMenuAction = item.action;
    button.addEventListener('click', async () => {
      wrapper.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
      try {
        await runProjectAction(item.action);
      } catch (err) {
        console.error(err);
      }
    });
    panel.appendChild(button);
  }

  const dashboardLink = document.createElement('a');
  dashboardLink.href = 'workflowdashboard.html';
  dashboardLink.className = 'project-actions-item';
  dashboardLink.setAttribute('role', 'menuitem');
  dashboardLink.textContent = 'Project Dashboard';
  dashboardLink.addEventListener('click', () => {
    wrapper.classList.remove('open');
    trigger.setAttribute('aria-expanded', 'false');
  });
  panel.appendChild(dashboardLink);

  wrapper.append(trigger, panel);

  trigger.addEventListener('click', () => {
    const isOpen = wrapper.classList.toggle('open');
    trigger.setAttribute('aria-expanded', String(isOpen));
  });

  document.addEventListener('click', (event) => {
    if (!wrapper.contains(event.target)) {
      wrapper.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      wrapper.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
    }
  });

  return wrapper;
}

/**
 * Render the active project name in the header chip. The visible text is the
 * name alone so it fits beside the save status at laptop widths; the
 * "Project:" prefix stays available to assistive technology, and the chip's
 * textContent keeps the historical "Project: <name>" form.
 * @param {HTMLElement} display The #project-display element.
 * @param {string} name Project name; blank renders "Untitled".
 */
export function renderProjectDisplayName(display, name) {
  if (!display) return;
  const label = String(name || '').trim() || 'Untitled';
  // Until the save state is known, a page with no project flashed "Untitled" as if one were open.
  if (!lastLocalSaveState) display.hidden = label === 'Untitled';
  if (typeof display.replaceChildren === 'function' && typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const prefix = document.createElement('span');
    prefix.className = 'sr-only';
    prefix.textContent = 'Project: ';
    const value = document.createElement('span');
    value.className = 'project-display-name';
    value.textContent = label;
    display.replaceChildren(prefix, value);
  } else {
    display.textContent = `Project: ${label}`;
  }
  refreshProjectActionsLabel();
}

/**
 * True when the local save state reports that no project is open. Only
 * "saved" and "unsaved" name an open project (see describeProjectSaveState).
 * @param {{state?: string}} [saveState]
 * @returns {boolean}
 */
export function isNoProjectSaveState(saveState) {
  return Boolean(saveState) && saveState.state !== 'saved' && saveState.state !== 'unsaved';
}

/**
 * Whether the cloud chip has anything of its own to say. "local" (synced
 * nowhere) and "dirty" ("Not saved yet": no local or cloud save recorded)
 * repeat what the local save badge already shows, and with no project open
 * there is nothing to sync.
 * @param {{state?: string, label?: string}} [syncDetail]
 * @param {{noProject?: boolean}} [options]
 * @returns {boolean}
 */
export function shouldShowCloudStatus(syncDetail, { noProject = false } = {}) {
  if (!syncDetail || !syncDetail.label || noProject) return false;
  const state = syncDetail.state || 'local';
  return state !== 'local' && state !== 'dirty';
}

let lastLocalSaveState = null;
let lastCloudSyncDetail = null;

function refreshProjectActionsLabel() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
  const trigger = document.querySelector('.project-actions-trigger');
  const status = document.getElementById('project-sync-status');
  if (!trigger || !status) return;
  const noProject = isNoProjectSaveState(lastLocalSaveState);
  const projectName = document.getElementById('project-display')?.textContent?.replace(/^Project:\s*/i, '').trim() || 'Untitled';
  const cloud = document.getElementById('project-cloud-status');
  const cloudShown = Boolean(cloud && !cloud.hidden && cloud.textContent);
  const localText = status.hidden ? '' : `${status.textContent}. ${status.title || ''}`.trim();
  const cloudText = cloudShown ? `Cloud: ${cloud.textContent}. ${cloud.title || ''}`.trim() : '';
  const statusText = [localText, cloudText].filter(Boolean).join(' ');
  trigger.dataset.projectState = noProject ? 'none' : 'open';
  const closeItem = document.querySelector('[data-project-menu-action="closeProject"]');
  if (closeItem) closeItem.style.display = noProject ? 'none' : '';
  if (noProject) {
    // One state, one label: the badge reads "No project", so the chip does
    // not also show the placeholder "Untitled" name.
    trigger.setAttribute('aria-label', ['Project actions.', statusText].filter(Boolean).join(' '));
    trigger.title = statusText || 'No project';
  } else {
    trigger.setAttribute('aria-label', [`Project actions for ${projectName}.`, statusText].filter(Boolean).join(' '));
    trigger.title = statusText ? `${projectName} — ${statusText}` : projectName;
  }
  const heading = document.getElementById('project-actions-heading');
  if (heading) {
    heading.textContent = [
      noProject ? '' : projectName,
      status.hidden ? '' : status.textContent,
      cloudShown ? cloud.textContent : ''
    ].filter(Boolean).join(' · ');
  }
}

function renderStatusChip(element, { label, tone, detail }) {
  element.className = `${element.id === 'project-cloud-status' ? 'project-sync-status project-cloud-status' : 'project-sync-status'} project-sync-status--${tone}`;
  element.textContent = label;
  if (detail) element.title = detail; else element.removeAttribute('title');
}

function renderCloudStatus() {
  const cloud = document.getElementById('project-cloud-status');
  if (!cloud) return;
  const noProject = isNoProjectSaveState(lastLocalSaveState);
  cloud.hidden = !shouldShowCloudStatus(lastCloudSyncDetail, { noProject });
  if (!cloud.hidden) {
    renderStatusChip(cloud, {
      label: lastCloudSyncDetail.label,
      tone: lastCloudSyncDetail.state || 'local',
      detail: lastCloudSyncDetail.detail
    });
  }
}

// Local save state from src/projectSaveState.js.
function updateProjectSaveState(detail = {}) {
  const status = document.getElementById('project-sync-status');
  if (!status) return;
  lastLocalSaveState = detail;
  renderStatusChip(status, { label: detail.label || 'No project', tone: detail.tone || 'local', detail: detail.detail });
  status.hidden = false;
  const display = document.getElementById('project-display');
  if (display) display.hidden = isNoProjectSaveState(detail);
  renderCloudStatus();
  refreshProjectActionsLabel();
}

// Server/cloud sync results from the project manager, shown on their own
// chip only when they add something the local badge does not already say.
function updateProjectSyncStatus(detail = {}) {
  if (!document.getElementById('project-cloud-status')) return;
  lastCloudSyncDetail = detail;
  renderCloudStatus();
  refreshProjectActionsLabel();
}

function hasNavigationDomApi() {
  return typeof document !== 'undefined'
    && typeof document.querySelector === 'function'
    && typeof document.createElement === 'function'
    && typeof document.addEventListener === 'function';
}

function canMountPersistentNavigation() {
  return hasNavigationDomApi() && document.body;
}

function mountPersistentNavigation() {
  if (!canMountPersistentNavigation()) return;
  if (document.body?.dataset.navMounted === 'true') return;
  const topNav = document.querySelector('.top-nav');
  if (!topNav) return;

  // Ensure the primary nav landmark is labelled for WCAG 2.4.1 SC
  if (!topNav.getAttribute('aria-label')) {
    topNav.setAttribute('aria-label', 'Primary');
  }

  const pageName = pageFileName();
  const currentRoute = routeForPage(pageName);

  // Insert brand if not already present
  if (!topNav.querySelector('.nav-brand')) {
    topNav.insertBefore(buildBrand(), topNav.firstChild);
  }

  const existingSettingsBtn = document.getElementById('settings-btn');
  const existingProjectDisplay = document.getElementById('project-display');
  const existingProjectActions = document.getElementById('project-actions-control');
  const navLinks = document.createElement('div');
  navLinks.id = 'nav-links';
  navLinks.className = 'nav-links';
  const navActions = document.createElement('div');
  navActions.className = 'nav-actions';
  const isAdmin = getAuthRole() === 'admin';
  const visibleRoutes = NAV_ROUTES.filter(r => !r.adminOnly || isAdmin);
  const navSections = [...new Set(visibleRoutes.map(r => r.section))];
  navSections.forEach(section => {
    if (section === 'Home') {
      navLinks.appendChild(buildLink(visibleRoutes.find(r => r.section === section), currentRoute));
    } else {
      navLinks.appendChild(buildMenu(section, visibleRoutes, currentRoute));
    }
  });

  if (existingProjectActions) {
    navActions.appendChild(existingProjectActions);
  } else {
    navActions.appendChild(buildProjectActionsControl(existingProjectDisplay));
  }

  if (existingSettingsBtn) {
    navActions.appendChild(existingSettingsBtn);
  }

  topNav.querySelectorAll('.nav-links').forEach(node => node.remove());
  topNav.querySelectorAll('.nav-actions').forEach(node => node.remove());
  topNav.appendChild(navLinks);
  topNav.appendChild(navActions);
  mountProfileControl();

  // Keep tool search visible alongside the navigation; Ctrl+K remains the shortcut.
  if (!topNav.querySelector('.nav-search-btn')) {
    const searchBtn = document.createElement('button');
    searchBtn.className = 'nav-search-btn';
    searchBtn.type = 'button';
    searchBtn.setAttribute('aria-label', 'Search tools');
    searchBtn.setAttribute('title', 'Search tools and commands (Ctrl+K)');
    searchBtn.innerHTML = '<span aria-hidden="true">&#8981;</span><span>Search tools</span><kbd>Ctrl K</kbd>';
    searchBtn.addEventListener('click', () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    topNav.appendChild(searchBtn);
  }

  mountProjectRail(topNav, { route: currentRoute, pageName });
  fillBreadcrumb(currentRoute);

  const oldSidebar = document.querySelector('.app-sidebar-nav');
  if (oldSidebar) {
    oldSidebar.remove();
  }
  const sidebar = document.createElement('aside');
  sidebar.className = 'app-sidebar-nav';
  sidebar.id = 'app-sidebar-nav';
  sidebar.setAttribute('aria-label', 'Sidebar navigation');
  sidebar.tabIndex = -1;
  const heading = document.createElement('h2');
  heading.className = 'sidebar-title';
  heading.textContent = 'Navigate';
  sidebar.appendChild(heading);

  const searchLabel = document.createElement('label');
  searchLabel.className = 'sidebar-filter-label';
  searchLabel.setAttribute('for', 'sidebar-route-filter');
  searchLabel.textContent = 'Find a page';
  const routeFilter = document.createElement('input');
  routeFilter.id = 'sidebar-route-filter';
  routeFilter.className = 'sidebar-route-filter';
  routeFilter.type = 'search';
  routeFilter.placeholder = 'Try wire size or NEC 392';
  routeFilter.autocomplete = 'off';
  searchLabel.appendChild(routeFilter);
  sidebar.appendChild(searchLabel);

  const scrollRegion = document.createElement('div');
  scrollRegion.className = 'sidebar-nav-scroll';
  const noMatches = document.createElement('p');
  noMatches.className = 'sidebar-no-matches';
  noMatches.setAttribute('role', 'status');
  noMatches.textContent = 'No page matches. Try another word, or clear the box to see every page.';
  noMatches.hidden = true;
  scrollRegion.appendChild(noMatches);
  sidebar.appendChild(scrollRegion);

  const sections = [...new Set(visibleRoutes.map(r => r.section))];
  sections.forEach(section => {
    const sectionGroup = document.createElement('details');
    sectionGroup.className = 'sidebar-section-group';
    sectionGroup.dataset.defaultOpen = String(section === currentRoute?.section || section === 'Home');
    sectionGroup.open = sectionGroup.dataset.defaultOpen === 'true';
    const sectionLabel = document.createElement('summary');
    sectionLabel.className = 'sidebar-section-label';
    sectionLabel.textContent = section;
    sectionGroup.appendChild(sectionLabel);
    const groups = groupRoutes(section, visibleRoutes);
    groups.forEach(({ name, routes }) => {
      const block = document.createElement('div');
      block.className = 'sidebar-nav-block';
      const sectionList = document.createElement('ul');
      sectionList.className = 'sidebar-nav-list';
      if (groups.length > 1) {
        const groupHeading = document.createElement('p');
        groupHeading.id = `sidebar-group-${section}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        groupHeading.className = 'sidebar-group-heading';
        groupHeading.textContent = name;
        sectionList.setAttribute('aria-labelledby', groupHeading.id);
        block.appendChild(groupHeading);
      }
      routes.forEach(route => {
        const item = document.createElement('li');
        item.dataset.href = route.href;
        item.appendChild(buildLink(route, currentRoute));
        sectionList.appendChild(item);
      });
      block.appendChild(sectionList);
      sectionGroup.appendChild(block);
    });
    scrollRegion.appendChild(sectionGroup);
  });

  routeFilter.addEventListener('input', () => {
    const query = routeFilter.value.trim();
    const found = new Set(searchTools(query, visibleRoutes).map(route => route.href));
    scrollRegion.querySelectorAll('.sidebar-section-group').forEach(sectionGroup => {
      let matches = 0;
      sectionGroup.querySelectorAll('.sidebar-nav-block').forEach(block => {
        let blockMatches = 0;
        block.querySelectorAll('li').forEach(item => {
          item.hidden = !found.has(item.dataset.href);
          if (!item.hidden) blockMatches += 1;
        });
        block.hidden = blockMatches === 0;
        matches += blockMatches;
      });
      sectionGroup.hidden = matches === 0;
      sectionGroup.open = query ? matches > 0 : sectionGroup.dataset.defaultOpen === 'true';
    });
    noMatches.hidden = found.size > 0;
  });

  const utilities = document.createElement('div');
  utilities.className = 'sidebar-utility-actions';

  const searchAction = document.createElement('button');
  searchAction.type = 'button';
  searchAction.className = 'sidebar-utility-action';
  searchAction.textContent = 'Search tools and commands';
  searchAction.addEventListener('click', () => {
    // Closed first, so that search gives the focus back to a button that is still on screen.
    closeSidebar({ restoreFocus: true });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  });
  utilities.appendChild(searchAction);

  if (existingSettingsBtn) {
    const settingsAction = document.createElement('button');
    settingsAction.type = 'button';
    settingsAction.className = 'sidebar-utility-action';
    settingsAction.textContent = 'Settings';
    settingsAction.addEventListener('click', () => {
      existingSettingsBtn.click();
      closeSidebar();
    });
    utilities.appendChild(settingsAction);
  }

  sidebar.appendChild(utilities);

  document.body.appendChild(sidebar);

  // Mobile sidebar toggle button
  if (!topNav.querySelector('.sidebar-toggle-btn')) {
    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'sidebar-toggle-btn';
    toggleBtn.setAttribute('aria-label', 'Toggle sidebar navigation');
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.setAttribute('aria-controls', 'app-sidebar-nav');
    toggleBtn.innerHTML = '<img src="icons/toolbar/grid.svg" alt="" aria-hidden="true" class="control-icon"><span class="sidebar-toggle-label">Menu</span>';
    topNav.insertBefore(toggleBtn, topNav.firstChild);
  }

  // Mobile backdrop
  if (!document.querySelector('.sidebar-backdrop')) {
    const backdrop = document.createElement('div');
    backdrop.className = 'sidebar-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    document.body.appendChild(backdrop);
  }

  function closeSidebar({ restoreFocus = false } = {}) {
    sidebar.classList.remove('sidebar-open');
    const backdrop = document.querySelector('.sidebar-backdrop');
    if (backdrop) backdrop.classList.remove('sidebar-open');
    const toggleBtn = topNav.querySelector('.sidebar-toggle-btn');
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggleBtn?.focus?.();
  }

  const toggleBtn = topNav.querySelector('.sidebar-toggle-btn');
  if (toggleBtn && !toggleBtn.dataset.wired) {
    toggleBtn.dataset.wired = '1';
    toggleBtn.addEventListener('click', () => {
      const isOpen = sidebar.classList.contains('sidebar-open');
      sidebar.classList.toggle('sidebar-open', !isOpen);
      const backdrop = document.querySelector('.sidebar-backdrop');
      if (backdrop) backdrop.classList.toggle('sidebar-open', !isOpen);
      toggleBtn.setAttribute('aria-expanded', String(!isOpen));
      // The side menu is last on the page, so Tab would go through the whole page first.
      if (!isOpen) sidebar.focus?.();
    });
  }

  const backdrop = document.querySelector('.sidebar-backdrop');
  if (backdrop && !backdrop.dataset.wired) {
    backdrop.dataset.wired = '1';
    backdrop.addEventListener('click', () => closeSidebar());
  }

  sidebar.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', () => closeSidebar());
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar.classList.contains('sidebar-open')) {
      closeSidebar({ restoreFocus: true });
    }
  });

  wireMenus(document);

  if (!window.__projectSyncStatusListenerWired) {
    window.__projectSyncStatusListenerWired = true;
    window.addEventListener('ctr:project-sync-status', event => {
      updateProjectSyncStatus(event.detail || {});
    });
    window.addEventListener('ctr:project-save-state', event => {
      updateProjectSaveState(event.detail || {});
    });
  }
  if (window.__ctrProjectSaveState) updateProjectSaveState(window.__ctrProjectSaveState);

  document.body.dataset.navMounted = 'true';
  repairMojibakeDocument(document);
  if (!window.__mojibakeObserver) {
    window.__mojibakeObserver = observeMojibake(document.body);
  }
}

if (typeof window !== 'undefined' && hasNavigationDomApi()) {
  installProjectManagerBridge();
  window.addEventListener('DOMContentLoaded', () => {
    wireProjectManagerButtons();
    mountPersistentNavigation();
    mountSiteHelp();
    mountPageTransitions();
  });
}

export { mountPersistentNavigation };
