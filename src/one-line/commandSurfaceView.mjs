// The One-Line command surface on screen: moves the page's controls into the
// header's Sheet menu, primary actions and Review menu, and the toolbar's
// command menus, following the layout in commandSurfaceModel.mjs. Also keeps
// at most one menu open and closes menus on outside clicks and Escape.

import {
  AUTO_BUILD_BUTTON_ID,
  INTERACTIVE_SELECTOR,
  KEEP_MENU_OPEN_IDS,
  REVIEW_MENU,
  SHEET_MENU,
  TOOLBAR_MENUS,
  commandMenuClasses,
  fallbackCommandLabel,
  primaryActionEntries
} from './commandSurfaceModel.mjs';

/**
 * A `<details>` menu with a trigger and an empty panel.
 *
 * @param {Document} doc
 * @param {string} label
 * @param {object} [options]
 */
export function createCommandMenu(doc, label, options = {}) {
  const classes = commandMenuClasses(options);
  const details = doc.createElement('details');
  details.className = classes.details;
  const summary = doc.createElement('summary');
  summary.className = 'btn command-menu-trigger';
  summary.textContent = label;
  const panel = doc.createElement('div');
  panel.className = classes.panel;
  details.append(summary, panel);
  return { details, summary, panel };
}

/** @param {Element | null | undefined} el */
function isElement(el) {
  return Boolean(el) && typeof el === 'object' && el.nodeType === 1;
}

/**
 * Restyle a button as a menu item and label it.
 *
 * @param {HTMLElement | null} button
 * @param {string} [label]
 */
export function normalizeCommandButton(button, label) {
  if (!isElement(button)) return null;
  button.className = 'command-menu-item';
  button.type = 'button';
  if (label) {
    button.textContent = label;
  } else if (!button.textContent.trim()) {
    button.textContent = fallbackCommandLabel({
      text: button.textContent,
      ariaLabel: button.getAttribute('aria-label'),
      title: button.getAttribute('title')
    });
  }
  return button;
}

/**
 * @param {HTMLElement | null} button
 * @param {string} [label]
 */
function normalizePrimaryButton(button, label) {
  if (!isElement(button)) return null;
  button.className = 'btn primary-command-btn';
  button.type = 'button';
  if (label) button.textContent = label;
  return button;
}

/** @param {HTMLElement | null | undefined} label */
function normalizeMenuCheck(label) {
  if (!isElement(label)) return null;
  label.classList.remove('icon-button');
  label.classList.add('command-menu-check');
  label.querySelector('img')?.remove();
  label.querySelector('input')?.classList.remove('hidden-input');
  return label;
}

/**
 * @param {Document} doc
 * @param {HTMLElement | null | undefined} label
 * @param {string} caption
 */
function normalizeMenuField(doc, label, caption) {
  if (!isElement(label)) return null;
  label.classList.remove('icon-button');
  label.classList.add('command-menu-field');
  label.querySelector('img')?.remove();
  const text = doc.createElement('span');
  text.textContent = caption;
  label.prepend(text);
  return label;
}

/**
 * The page element an entry places, restyled for its kind.
 *
 * @param {Document} doc
 * @param {{ kind: string, id?: string, selector?: string, label?: string }} entry
 */
function resolveEntry(doc, entry) {
  const target = entry.id ? doc.getElementById(entry.id) : doc.querySelector(entry.selector);
  switch (entry.kind) {
    case 'command': return normalizeCommandButton(target, entry.label);
    case 'primary': return normalizePrimaryButton(target, entry.label);
    case 'check': return normalizeMenuCheck(target?.closest('label'));
    case 'field': {
      const label = target?.closest('label');
      return entry.label ? normalizeMenuField(doc, label, entry.label) : label;
    }
    default: return target;
  }
}

/**
 * @param {Document} doc
 * @param {Element} parent
 * @param {readonly object[]} entries
 */
function placeEntries(doc, parent, entries) {
  entries.forEach(entry => {
    const node = resolveEntry(doc, entry);
    if (node) parent.appendChild(node);
  });
}

/**
 * @param {Document} doc
 * @param {{ label: string, options?: object, className?: string, summaryNodeId?: string, entries: readonly object[] }} spec
 */
function buildMenu(doc, spec) {
  const menu = createCommandMenu(doc, spec.label, spec.options);
  if (spec.className) menu.details.classList.add(spec.className);
  const summaryNode = spec.summaryNodeId ? doc.getElementById(spec.summaryNodeId) : null;
  if (summaryNode) {
    menu.summary.textContent = `${spec.label} `;
    menu.summary.appendChild(summaryNode);
  }
  placeEntries(doc, menu.panel, spec.entries);
  return menu;
}

/** @param {Element | null} group */
function removeIfEmpty(group) {
  if (group && !group.querySelector(INTERACTIVE_SELECTOR)) group.remove();
}

/**
 * Rearrange the One-Line header and toolbar into the command layout. Runs
 * once per page; later calls do nothing.
 *
 * @param {Document} doc
 * @param {{ autoBuildHasChanges: () => boolean }} deps
 */
export function refineCommandSurface(doc, { autoBuildHasChanges }) {
  const sheetControls = doc.querySelector('.sheet-controls');
  const toolbar = doc.querySelector('.toolbar');
  if (!sheetControls || !toolbar || sheetControls.dataset.commandUi === 'refined') return;
  sheetControls.dataset.commandUi = 'refined';
  sheetControls.classList.add('oneline-command-header');
  toolbar.classList.add('refined-toolbar');

  const scenarioControls = doc.querySelector('.scenario-controls');
  scenarioControls?.classList.add('command-context');

  const sheetTabs = doc.getElementById('sheet-tabs');
  const sheetActions = doc.querySelector('.sheet-action-group');
  if (sheetTabs) {
    const sheetSwitcher = doc.createElement('div');
    sheetSwitcher.className = 'sheet-switcher';
    const label = doc.createElement('span');
    label.className = 'command-label';
    label.textContent = 'Sheet';
    const sheetMenu = buildMenu(doc, SHEET_MENU);
    sheetSwitcher.append(label, sheetTabs, sheetMenu.details);
    sheetControls.insertBefore(sheetSwitcher, sheetActions || scenarioControls?.nextSibling || null);
  }

  const primaryActions = doc.createElement('div');
  primaryActions.className = 'primary-action-group';
  const showAutoBuild = autoBuildHasChanges();
  const autoBuildButton = doc.getElementById(AUTO_BUILD_BUTTON_ID);
  if (autoBuildButton) autoBuildButton.hidden = !showAutoBuild;
  placeEntries(doc, primaryActions, primaryActionEntries(showAutoBuild));
  primaryActions.appendChild(buildMenu(doc, REVIEW_MENU).details);
  sheetControls.appendChild(primaryActions);

  const editGroup = toolbar.querySelector('.toolbar-group[aria-label="Edit"]');
  if (editGroup) {
    editGroup.classList.add('compact-tool-group');
    const label = editGroup.querySelector('.toolbar-group-label');
    if (label) label.textContent = 'Tools';
  }

  const menus = TOOLBAR_MENUS.map(spec => buildMenu(doc, spec).details);

  const findGroup = toolbar.querySelector('.toolbar-group[aria-label="Find devices"]');
  if (findGroup) {
    findGroup.classList.add('find-toolbar-group');
    findGroup.querySelector('.toolbar-group-label')?.remove();
  }

  if (editGroup) editGroup.after(...menus);
  else toolbar.prepend(...menus);
  if (findGroup) toolbar.appendChild(findGroup);

  removeIfEmpty(sheetActions);
  removeIfEmpty(doc.querySelector('.scenario-action-group'));
  toolbar.querySelectorAll('.toolbar-group').forEach(removeIfEmpty);
}

/**
 * Close every open command menu except `except`.
 *
 * @param {Document} doc
 * @param {Element | null} [except]
 */
export function closeCommandMenus(doc, except = null) {
  doc.querySelectorAll('.command-menu[open]').forEach(menu => {
    if (menu !== except) menu.open = false;
  });
}

/**
 * Start every command menu closed; opening one closes the others; choosing a
 * command closes its menu; outside clicks and Escape close them all.
 *
 * @param {Document} doc
 */
export function setupCommandMenus(doc) {
  const menus = Array.from(doc.querySelectorAll('.command-menu'));
  menus.forEach(menu => { menu.open = false; });
  menus.forEach(menu => {
    menu.addEventListener('toggle', () => {
      if (menu.open) closeCommandMenus(doc, menu);
    });
    menu.querySelectorAll('.command-menu-panel button').forEach(button => {
      button.addEventListener('click', () => {
        if (!KEEP_MENU_OPEN_IDS.includes(button.id)) menu.open = false;
      });
    });
  });
  doc.addEventListener('click', event => {
    const target = event.target;
    if (target && typeof target.closest === 'function' && target.closest('.command-menu')) return;
    closeCommandMenus(doc);
  });
  doc.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeCommandMenus(doc);
  });
}
