import { getAuthRole, getProjectState } from '../../projectStorage.js';
import { mountProfileControl } from '../authProfileControl.js';
import { observeMojibake, repairMojibakeDocument } from '../textEncoding.js';
import './resultAutoSummary.js';

export const NAV_ROUTES = [
  { href: 'index.html', label: 'Home', section: 'Home', icon: 'icons/route.svg' },
  { href: 'workflowdashboard.html', label: 'Project Dashboard', section: 'Workflow', group: 'Planning', icon: 'icons/toolbar/grid.svg' },
  { href: 'scenarios.html', label: 'Scenario Comparison', section: 'Workflow', group: 'Planning', icon: 'icons/toolbar/copy.svg' },
  { href: 'equipmentlist.html', label: 'Equipment List', section: 'Workflow', group: 'Planning', icon: 'icons/equipment.svg' },
  { href: 'equipmentarrangements.html', label: 'Equipment Arrangements', section: 'Workflow', group: 'Planning', icon: 'icons/equipment.svg' },
  { href: 'mcclineup.html', label: 'MCC Lineups', section: 'Workflow', group: 'Planning', icon: 'icons/components/MCC.svg' },
  { href: 'loadlist.html', label: 'Load List', section: 'Workflow', group: 'Planning', icon: 'icons/load.svg' },
  { href: 'oneline.html', label: 'One-Line', section: 'Workflow', group: 'Planning', icon: 'icons/oneline.svg' },
  { href: 'datamanager.html', label: 'One-Line Data Manager', section: 'Workflow', group: 'Planning', icon: 'icons/toolbar/grid.svg' },
  { href: 'switchingprocedures.html', label: 'Switching Procedures', section: 'Workflow', group: 'Planning', icon: 'icons/components/Breaker.svg' },
  { href: 'demandschedule.html', label: 'Demand Schedule', section: 'Studies', group: 'Equipment Sizing', icon: 'icons/load.svg' },
  { href: 'cableschedule.html', label: 'Cable Schedule', section: 'Workflow', group: 'Cable', icon: 'icons/cable.svg' },
  { href: 'panelschedule.html', label: 'Panel Schedule', section: 'Workflow', group: 'Cable', icon: 'icons/panel.svg' },
  { href: 'racewayschedule.html', label: 'Raceway Schedule', section: 'Workflow', group: 'Raceway', icon: 'icons/raceway.svg' },
  { href: 'ductbankroute.html', label: 'Ductbank', section: 'Workflow', group: 'Raceway', icon: 'icons/ductbank.svg' },
  { href: 'cabletrayfill.html', label: 'Tray Fill', section: 'Workflow', group: 'Raceway', icon: 'icons/tray.svg' },
  { href: 'conduitfill.html', label: 'Conduit Fill', section: 'Workflow', group: 'Raceway', icon: 'icons/conduit.svg' },
  { href: 'conduitbend.html', label: 'Conduit Bend Schedule', section: 'Workflow', group: 'Raceway', icon: 'icons/conduit.svg' },
  { href: 'supportspan.html', label: 'Support Span', section: 'Workflow', group: 'Raceway', icon: 'icons/toolbar/dimension.svg' },
  { href: 'seismicBracing.html', label: 'Seismic Bracing', section: 'Workflow', group: 'Structural', icon: 'icons/toolbar/validate.svg' },
  { href: 'cableFaultBracing.html', label: 'Fault Cable Bracing', section: 'Workflow', group: 'Cable', icon: 'icons/toolbar/validate.svg' },
  { href: 'trayhardwarebom.html', label: 'Tray Hardware BOM', section: 'Workflow', group: 'Raceway', icon: 'icons/raceway.svg' },
  { href: 'clashdetect.html', label: 'Clash Detection', section: 'Workflow', group: 'Validation', icon: 'icons/toolbar/validate.svg' },
  { href: 'designrulechecker.html', label: 'Design Rule Checker', section: 'Workflow', group: 'Validation', icon: 'icons/toolbar/validate.svg' },
  { href: 'designcoach.html', label: 'Design Coach', section: 'Workflow', group: 'Validation', icon: 'icons/toolbar/validate.svg' },
  { href: 'spoolsheets.html', label: 'Spool Sheets', section: 'Workflow', group: 'Deliverables', icon: 'icons/toolbar/copy.svg' },
  { href: 'windload.html', label: 'Wind Load', section: 'Workflow', group: 'Structural', icon: 'icons/toolbar/validate.svg' },
  { href: 'structuralcombinations.html', label: 'Combined Loads', section: 'Workflow', group: 'Structural', icon: 'icons/toolbar/validate.svg' },
  { href: 'seismicwindcombined.html', label: 'Seismic + Wind', section: 'Workflow', group: 'Structural', icon: 'icons/toolbar/validate.svg' },
  { href: 'loadcombinations.html', label: 'Load Combinations', section: 'Workflow', group: 'Structural', icon: 'icons/toolbar/validate.svg' },
  { href: 'optimalRoute.html', label: 'Optimal Route', section: 'Workflow', group: 'Optimization', icon: 'icons/route.svg' },
  { href: 'pullcards.html', label: 'Pull Cards', section: 'Workflow', group: 'Deliverables', icon: 'icons/toolbar/copy.svg' },
  { href: 'procurementschedule.html', label: 'Procurement Schedule', section: 'Workflow', group: 'Deliverables', icon: 'icons/toolbar/copy.svg' },
  { href: 'costestimate.html', label: 'Cost Estimate', section: 'Workflow', group: 'Deliverables', icon: 'icons/toolbar/grid-size.svg' },
  { href: 'submittal.html', label: 'Submittal Package', section: 'Workflow', group: 'Deliverables', icon: 'icons/toolbar/copy.svg' },
  { href: 'projectreport.html', label: 'Project Report', section: 'Workflow', group: 'Deliverables', icon: 'icons/toolbar/copy.svg' },
  { href: 'productconfig.html', label: 'Product Configurator', section: 'Workflow', group: 'Deliverables', icon: 'icons/toolbar/grid-size.svg' },
  { href: 'intlCableSize.html', label: 'Intl Cable Sizing', section: 'Studies', group: 'Cable', icon: 'icons/cable.svg' },
  { href: 'iec60287.html', label: 'IEC 60287 Ampacity', section: 'Studies', group: 'Cable', icon: 'icons/cable.svg' },
  { href: 'cablethermalenv.html', label: 'Cable Thermal Environment', section: 'Studies', group: 'Cable', icon: 'icons/cable.svg' },
  { href: 'directburial.html', label: 'Direct Burial Circuits', section: 'Studies', group: 'Cable', icon: 'icons/cable.svg' },
  { href: 'tcc.html', label: 'TCC', section: 'Studies', group: 'Protection', icon: 'icons/toolbar/validate.svg' },
  { href: 'harmonics.html', label: 'Harmonics', section: 'Studies', group: 'Power Quality', icon: 'icons/toolbar/grid-size.svg' },
  { href: 'capacitorbank.html', label: 'Capacitor Bank', section: 'Studies', group: 'Power Quality', icon: 'icons/toolbar/grid-size.svg' },
  { href: 'frequencyscan.html', label: 'Frequency Scan', section: 'Studies', group: 'Power Quality', icon: 'icons/toolbar/grid-size.svg' },
  { href: 'voltageflicker.html', label: 'Voltage Flicker', section: 'Studies', group: 'Power Quality', icon: 'icons/toolbar/grid-size.svg' },
  { href: 'busdust.html', label: 'Bus Duct Sizing', section: 'Studies', group: 'Equipment Sizing', icon: 'icons/toolbar/grid-size.svg' },
  { href: 'sustainability.html', label: 'Sustainability Footprint', section: 'Studies', group: 'Equipment Sizing', icon: 'icons/toolbar/validate.svg' },
  { href: 'battery.html', label: 'Battery / UPS Sizing', section: 'Studies', group: 'Equipment Sizing', icon: 'icons/components/UPS.svg' },
  { href: 'generatorsizing.html', label: 'Generator Sizing', section: 'Studies', group: 'Equipment Sizing', icon: 'icons/toolbar/validate.svg' },
  { href: 'ibr.html', label: 'IBR Modeling (PV/BESS)', section: 'Studies', group: 'Renewable', icon: 'icons/toolbar/validate.svg' },
  { href: 'derinterconnect.html', label: 'DER Interconnection', section: 'Studies', group: 'Renewable', icon: 'icons/toolbar/validate.svg' },
  { href: 'motorStart.html', label: 'Motor Start', section: 'Studies', group: 'Motor', icon: 'icons/Motor.svg' },
  { href: 'loadFlow.html', label: 'Load Flow', section: 'Studies', group: 'Power System', icon: 'icons/load.svg' },
  { href: 'quasidynamic.html', label: 'Quasi-Dynamic Load Flow', section: 'Studies', group: 'Power System', icon: 'icons/load.svg' },
  { href: 'optimalpowerflow.html', label: 'Optimal Power Flow / Economic Dispatch', section: 'Studies', group: 'Power System', icon: 'icons/load.svg' },
  { href: 'probabilisticloadflow.html', label: 'Probabilistic / Monte Carlo Load Flow', section: 'Studies', group: 'Power System', icon: 'icons/load.svg' },
  { href: 'sagtension.html', label: 'Conductor Sag-Tension', section: 'Studies', group: 'Structural', icon: 'icons/toolbar/validate.svg' },
  { href: 'substationlayout.html', label: 'Substation Layout Generator', section: 'Studies', group: 'Structural', icon: 'icons/toolbar/grid.svg' },
  { href: 'voltagestability.html', label: 'Voltage Stability', section: 'Studies', group: 'Power System', icon: 'icons/toolbar/validate.svg' },
  { href: 'shortCircuit.html', label: 'Short Circuit', section: 'Studies', group: 'Protection', icon: 'icons/components/Breaker.svg' },
  { href: 'iec60909.html', label: 'IEC 60909 Short-Circuit', section: 'Studies', group: 'Protection', icon: 'icons/components/Breaker.svg' },
  { href: 'arcFlash.html', label: 'Arc Flash', section: 'Studies', group: 'Protection', icon: 'icons/toolbar/connect.svg' },
  { href: 'dcshortcircuit.html', label: 'DC Short-Circuit & Arc Flash', section: 'Studies', group: 'Protection', icon: 'icons/components/Breaker.svg' },
  { href: 'differentialprotection.html', label: 'Differential Protection (87)', section: 'Studies', group: 'Protection', icon: 'icons/components/Breaker.svg' },
  { href: 'equipmentevaluation.html', label: 'Equipment Evaluation', section: 'Studies', group: 'Protection', icon: 'icons/toolbar/validate.svg' },
  { href: 'bessHazard.html', label: 'BESS Hazard / Thermal Runaway', section: 'Studies', group: 'Protection', icon: 'icons/components/Breaker.svg' },
  { href: 'hazareaclassification.html', label: 'Hazardous Area Classification', section: 'Studies', group: 'Protection', icon: 'icons/toolbar/validate.svg' },
  { href: 'insulationcoordination.html', label: 'Insulation Coordination (BIL/SIL)', section: 'Studies', group: 'Protection', icon: 'icons/toolbar/validate.svg' },
  { href: 'lighting.html', label: 'Egress Lighting', section: 'Studies', group: 'Safety & Compliance', icon: 'icons/toolbar/validate.svg' },
  { href: 'groundgrid.html', label: 'Ground Grid', section: 'Studies', group: 'Grounding', icon: 'icons/toolbar/validate.svg' },
  { href: 'lightningprotection.html', label: 'Lightning & Surge Protection', section: 'Studies', group: 'Grounding', icon: 'icons/toolbar/validate.svg' },
  { href: 'cathodicprotection.html', label: 'Cathodic Protection', section: 'Studies', group: 'Corrosion Control', icon: 'icons/toolbar/validate.svg' },
  { href: 'dissimilarmetals.html', label: 'Dissimilar Metals', section: 'Studies', group: 'Corrosion Control', icon: 'icons/toolbar/validate.svg' },
  { href: 'autosize.html', label: 'Auto-Size', section: 'Studies', group: 'Cable', icon: 'icons/toolbar/grid-size.svg' },
  { href: 'heattracesizing.html', label: 'Heat Trace Sizing', section: 'Studies', group: 'Equipment Sizing', icon: 'icons/toolbar/grid-size.svg' },
  { href: 'reliability.html', label: 'Reliability', section: 'Studies', group: 'Power System', icon: 'icons/toolbar/validate.svg' },
  { href: 'emf.html', label: 'EMF Analysis', section: 'Studies', group: 'Power System', icon: 'icons/toolbar/connect.svg' },
  { href: 'transientstability.html', label: 'Transient Stability', section: 'Studies', group: 'Power System', icon: 'icons/toolbar/validate.svg' },
  { href: 'contingency.html', label: 'N-1 Contingency', section: 'Studies', group: 'Power System', icon: 'icons/toolbar/validate.svg' },
  { href: 'voltagedropstudy.html', label: 'Voltage Drop', section: 'Studies', group: 'Cable', icon: 'icons/cable.svg' },
  { href: 'custom-components.html', label: 'Custom Components', section: 'Library', icon: 'icons/components/TextBox.svg' },
  { href: 'library.html', label: 'Library Manager', section: 'Library', icon: 'icons/toolbar/grid.svg' },
  { href: 'trustcenter.html', label: 'Trust Center', section: 'Support', icon: 'icons/toolbar/validate.svg' },
  { href: 'cybercompliance.html', label: 'Cyber Compliance', section: 'Studies', group: 'Protection', icon: 'icons/toolbar/validate.svg' },
  { href: 'fieldview.html', label: 'Field View', section: 'Support', icon: 'icons/toolbar/copy.svg' },
  { href: 'samplegallery.html', label: 'Sample Gallery', section: 'Support', icon: 'icons/toolbar/copy.svg' },
  { href: 'validation.html', label: 'Validation & Standards', section: 'Support', icon: 'icons/toolbar/validate.svg' },
  { href: 'help.html', label: 'Help', section: 'Support', icon: 'icons/toolbar/validate.svg' },
  { href: 'account.html', label: 'Account', section: 'Support', icon: 'icons/toolbar/grid.svg' },
  { href: 'admin.html', label: 'Admin', section: 'Support', icon: 'icons/toolbar/validate.svg', adminOnly: true }
];

function currentPageName() {
  const raw = window.location.pathname.split('/').pop() || 'index.html';
  return raw || 'index.html';
}

function routeForPage(pageName) {
  return NAV_ROUTES.find(route => route.href === pageName);
}

function buildLink(route, currentRoute) {
  const link = document.createElement('a');
  link.href = route.href;

  const icon = document.createElement('img');
  icon.src = route.icon;
  icon.alt = '';
  icon.setAttribute('aria-hidden', 'true');
  icon.className = 'nav-link-icon';
  icon.loading = 'lazy';
  icon.decoding = 'async';

  const label = document.createElement('span');
  label.className = 'nav-link-label';
  label.textContent = route.label;

  link.appendChild(icon);
  link.appendChild(label);

  if (currentRoute && currentRoute.href === route.href) {
    link.classList.add('active');
    link.setAttribute('aria-current', 'page');
  }
  return link;
}

function buildDropdown(section, routes, currentRoute) {
  const wrapper = document.createElement('div');
  wrapper.className = 'nav-dropdown';

  const trigger = document.createElement('button');
  trigger.className = 'nav-dropdown-trigger';
  trigger.type = 'button';
  trigger.textContent = section;
  trigger.setAttribute('aria-haspopup', 'true');
  trigger.setAttribute('aria-expanded', 'false');

  if (currentRoute && currentRoute.section === section) {
    trigger.classList.add('active');
  }

  const menu = document.createElement('ul');
  menu.className = 'nav-dropdown-menu';
  menu.setAttribute('role', 'menu');
  const groupedRoutes = routes.reduce((acc, route) => {
    const key = route.group || 'General';
    if (!acc[key]) {
      acc[key] = [];
    }
    acc[key].push(route);
    return acc;
  }, {});
  const groupNames = Object.keys(groupedRoutes);
  const sectionGroupOrder = {
    Workflow: ['Planning', 'Cable', 'Raceway', 'Optimization', 'Structural', 'Validation', 'Deliverables'],
    Studies: ['Grounding', 'Corrosion Control', 'Cable', 'Protection', 'Power System', 'Power Quality', 'Equipment Sizing', 'Motor', 'Renewable']
  };
  const orderedGroupNames = [
    ...(sectionGroupOrder[section] || []).filter(groupName => groupNames.includes(groupName)),
    ...groupNames.filter(groupName => !(sectionGroupOrder[section] || []).includes(groupName))
  ];
  const hasGroups = groupNames.length > 1;
  if (!hasGroups && routes.length >= 12) {
    menu.dataset.cols = '2';
  }

  orderedGroupNames.forEach((groupName) => {
    if (hasGroups) {
      const heading = document.createElement('li');
      heading.className = 'nav-dropdown-group-heading';
      heading.textContent = groupName;
      heading.setAttribute('role', 'presentation');
      menu.appendChild(heading);
    }
    groupedRoutes[groupName].forEach(route => {
      const item = document.createElement('li');
      item.setAttribute('role', 'none');
      const link = buildLink(route, currentRoute);
      link.setAttribute('role', 'menuitem');
      item.appendChild(link);
      menu.appendChild(item);
    });
  });

  wrapper.appendChild(trigger);
  wrapper.appendChild(menu);

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = wrapper.classList.contains('open');
    document.querySelectorAll('.nav-dropdown.open').forEach(d => {
      if (d !== wrapper) {
        d.classList.remove('open');
        d.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
      }
    });
    wrapper.classList.toggle('open', !isOpen);
    trigger.setAttribute('aria-expanded', String(!isOpen));
  });

  return wrapper;
}

function buildBreadcrumb(currentRoute) {
  const breadcrumb = document.createElement('nav');
  breadcrumb.className = 'breadcrumb-trail';
  breadcrumb.setAttribute('aria-label', 'Breadcrumb');

  const list = document.createElement('ol');
  list.className = 'breadcrumb-list';

  const homeItem = document.createElement('li');
  const homeLink = document.createElement('a');
  homeLink.href = 'index.html';
  homeLink.textContent = 'Home';
  homeItem.appendChild(homeLink);
  list.appendChild(homeItem);

  if (currentRoute && currentRoute.section !== 'Home') {
    const sectionItem = document.createElement('li');
    sectionItem.textContent = currentRoute.section;
    list.appendChild(sectionItem);
  }

  if (currentRoute && currentRoute.label !== 'Home') {
    const currentItem = document.createElement('li');
    currentItem.textContent = currentRoute.label;
    currentItem.setAttribute('aria-current', 'page');
    list.appendChild(currentItem);
  }

  breadcrumb.appendChild(list);
  return breadcrumb;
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

  const logo = document.createElement('img');
  logo.src = 'icons/route.svg';
  logo.alt = '';
  logo.setAttribute('aria-hidden', 'true');
  logo.className = 'nav-brand-logo';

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
  const needsProjectRequiredBridge = !window.projectManager;
  if (needsProjectRequiredBridge) {
    window.projectManager = {
      __ctrLazyProjectManager: true,
      newProject: (...args) => runProjectAction('newProject', ...args),
      saveProject: (...args) => runProjectAction('saveProject', ...args),
      loadProject: (...args) => runProjectAction('loadProject', ...args),
      openProjectByName: (...args) => runProjectAction('openProjectByName', ...args),
      deleteProject: (...args) => runProjectAction('deleteProject', ...args),
      renameProject: (...args) => runProjectAction('renameProject', ...args),
      saveUnsavedStudies: (...args) => runProjectAction('saveUnsavedStudies', ...args),
    };
  }
  if (needsProjectRequiredBridge && !window.__projectRequiredListenerWired) {
    window.__projectRequiredListenerWired = true;
    let projectPromptOpen = false;
    document.addEventListener('ctr:project-required', () => {
      if (projectPromptOpen) return;
      projectPromptOpen = true;
      runProjectAction('newProject')
        .catch(console.error)
        .finally(() => { projectPromptOpen = false; });
    });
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
  icon.src = 'icons/toolbar/grid.svg';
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
      projectName = String(getProjectState()?.name || '').trim();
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
    { label: 'Load Project', action: 'loadProject' }
  ];

  for (const item of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'project-actions-item';
    button.setAttribute('role', 'menuitem');
    button.textContent = item.label;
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

  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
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

  const pageName = currentPageName();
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
    const sectionRoutes = visibleRoutes.filter(r => r.section === section);
    if (section === 'Home') {
      navLinks.appendChild(buildLink(sectionRoutes[0], currentRoute));
    } else {
      navLinks.appendChild(buildDropdown(section, sectionRoutes, currentRoute));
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
    searchBtn.setAttribute('aria-label', 'Search commands');
    searchBtn.setAttribute('title', 'Search commands');
    searchBtn.innerHTML = '<span aria-hidden="true">&#8981;</span><span>Search tools</span><kbd>Ctrl K</kbd>';
    searchBtn.addEventListener('click', () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    topNav.appendChild(searchBtn);
  }

  const oldBreadcrumb = document.querySelector('.breadcrumb-trail');
  if (oldBreadcrumb) {
    oldBreadcrumb.remove();
  }

  const oldSidebar = document.querySelector('.app-sidebar-nav');
  if (oldSidebar) {
    oldSidebar.remove();
  }
  const sidebar = document.createElement('aside');
  sidebar.className = 'app-sidebar-nav';
  sidebar.id = 'app-sidebar-nav';
  sidebar.setAttribute('aria-label', 'Sidebar navigation');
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
  routeFilter.placeholder = 'Search navigation';
  routeFilter.autocomplete = 'off';
  searchLabel.appendChild(routeFilter);
  sidebar.appendChild(searchLabel);

  const scrollRegion = document.createElement('div');
  scrollRegion.className = 'sidebar-nav-scroll';
  sidebar.appendChild(scrollRegion);

  const sections = [...new Set(visibleRoutes.map(r => r.section))];
  sections.forEach(section => {
    const sectionRoutes = visibleRoutes.filter(r => r.section === section);
    const sectionGroup = document.createElement('details');
    sectionGroup.className = 'sidebar-section-group';
    sectionGroup.dataset.defaultOpen = String(section === currentRoute?.section || section === 'Home');
    sectionGroup.open = sectionGroup.dataset.defaultOpen === 'true';
    const sectionLabel = document.createElement('summary');
    sectionLabel.className = 'sidebar-section-label';
    sectionLabel.textContent = section;
    sectionGroup.appendChild(sectionLabel);
    const sectionList = document.createElement('ul');
    sectionList.className = 'sidebar-nav-list';
    sectionRoutes.forEach(route => {
      const item = document.createElement('li');
      item.appendChild(buildLink(route, currentRoute));
      sectionList.appendChild(item);
    });
    sectionGroup.appendChild(sectionList);
    scrollRegion.appendChild(sectionGroup);
  });

  routeFilter.addEventListener('input', () => {
    const query = routeFilter.value.trim().toLowerCase();
    scrollRegion.querySelectorAll('.sidebar-section-group').forEach(sectionGroup => {
      let matches = 0;
      sectionGroup.querySelectorAll('.sidebar-nav-list li').forEach(item => {
        const isMatch = !query || item.textContent.toLowerCase().includes(query);
        item.hidden = !isMatch;
        if (isMatch) matches += 1;
      });
      sectionGroup.hidden = matches === 0;
      sectionGroup.open = query ? matches > 0 : sectionGroup.dataset.defaultOpen === 'true';
    });
  });

  const utilities = document.createElement('div');
  utilities.className = 'sidebar-utility-actions';

  const searchAction = document.createElement('button');
  searchAction.type = 'button';
  searchAction.className = 'sidebar-utility-action';
  searchAction.textContent = 'Search commands';
  searchAction.addEventListener('click', () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    closeSidebar();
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

  function closeSidebar() {
    sidebar.classList.remove('sidebar-open');
    const backdrop = document.querySelector('.sidebar-backdrop');
    if (backdrop) backdrop.classList.remove('sidebar-open');
    const toggleBtn = topNav.querySelector('.sidebar-toggle-btn');
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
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
    });
  }

  const backdrop = document.querySelector('.sidebar-backdrop');
  if (backdrop && !backdrop.dataset.wired) {
    backdrop.dataset.wired = '1';
    backdrop.addEventListener('click', closeSidebar);
  }

  sidebar.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', closeSidebar);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar.classList.contains('sidebar-open')) {
      closeSidebar();
    }
  });

  // Close dropdowns on outside click
  document.addEventListener('click', () => {
    document.querySelectorAll('.nav-dropdown.open').forEach(d => {
      d.classList.remove('open');
      d.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
    });
  });

  // Close dropdowns on Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.nav-dropdown.open').forEach(d => {
        d.classList.remove('open');
        d.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
      });
    }
  });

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
    mountPageTransitions();
  });
}

export { mountPersistentNavigation };
