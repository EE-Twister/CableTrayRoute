/**
 * Arrow keys, Home and End move between the tabs of a page, as a person who works by keyboard expects of
 * role="tab". navigation.js loads it on every page. A page with keys of its own keeps them.
 */
const STEPS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** @param {KeyboardEvent} event */
export function moveBetweenTabs(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const tab = /** @type {HTMLElement} */ (event.target)?.closest?.('[role="tab"]');
  const list = tab?.closest('[role="tablist"]');
  if (!tab || !list || tab !== event.target) return;
  const upright = list.getAttribute('aria-orientation') === 'vertical';
  if ((upright ? /^Arrow(Left|Right)$/ : /^Arrow(Up|Down)$/).test(event.key)) return;
  const tabs = [...list.querySelectorAll('[role="tab"]')].filter(item => !item.disabled && !item.hidden && item.getAttribute('aria-disabled') !== 'true');
  const at = tabs.indexOf(tab);
  const to = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : STEPS[event.key] ? (at + STEPS[event.key] + tabs.length) % tabs.length : -1;
  if (to < 0 || to === at) return;
  event.preventDefault();
  tabs[to].focus();
  tabs[to].click();
}

globalThis.document?.addEventListener?.('keydown', moveBetweenTabs);
