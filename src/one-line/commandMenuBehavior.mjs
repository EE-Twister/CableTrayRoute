// How the One-Line command menus open and close: one at a time, closed by a
// chosen command, an outside click or Escape. A menu that closes around the
// keyboard focus hands it to its trigger, or the next Tab would start at the
// top of the page.

import { KEEP_MENU_OPEN_IDS } from './commandSurfaceModel.mjs';

/** @param {any} menu a command menu's `<details>` */
function closeMenu(menu) {
  const active = menu.ownerDocument?.activeElement;
  if (active && active !== menu && menu.contains?.(active)) menu.querySelector('summary')?.focus?.({ preventScroll: true });
  menu.open = false;
}

/**
 * Close every open command menu except `except`.
 *
 * @param {Document} doc
 * @param {Element | null} [except]
 */
export function closeCommandMenus(doc, except = null) {
  doc.querySelectorAll('.command-menu[open]').forEach(menu => {
    if (menu !== except) closeMenu(menu);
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
      // Before the command runs, so a dialog it opens returns the focus to the trigger.
      button.addEventListener('click', () => {
        if (!KEEP_MENU_OPEN_IDS.includes(button.id)) closeMenu(menu);
      }, true);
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
