/**
 * Header menus. A section with groups opens as a panel as wide as the header, with one block
 * per group, so every tool of the section shows at once. Links stay ordinary links: Tab and
 * Enter work as anywhere, the arrow keys move between links, and Escape closes the menu and
 * puts the focus back on its button. Below 961 px the sidebar takes the menus' place.
 */
import { groupRoutes } from './navRoutes.js';

export function buildLink(route, currentRoute) {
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

/**
 * The menu of one section: its button and its panel.
 * @param {string} section
 * @param {object[]} routes every page this user may see
 * @param {object | undefined} currentRoute
 */
export function buildMenu(section, routes, currentRoute) {
  const groups = groupRoutes(section, routes);
  const hasGroups = groups.length > 1;
  const idBase = `nav-menu-${section.toLowerCase()}`;

  const wrapper = document.createElement('div');
  wrapper.className = hasGroups ? 'nav-dropdown nav-dropdown--wide' : 'nav-dropdown';

  const trigger = document.createElement('button');
  trigger.className = 'nav-dropdown-trigger';
  trigger.type = 'button';
  trigger.textContent = section;
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', idBase);
  if (currentRoute?.section === section) trigger.classList.add('active');

  const menu = document.createElement('div');
  menu.id = idBase;
  menu.className = 'nav-dropdown-menu';
  menu.setAttribute('role', 'group');
  menu.setAttribute('aria-label', `${section} pages`);

  // The columns sit inside the scrolling box, so a long menu scrolls down and never sideways.
  const columns = document.createElement('div');
  columns.className = 'nav-menu-columns';
  groups.forEach(({ name, routes: groupPages }, index) => {
    const block = document.createElement('div');
    block.className = 'nav-menu-group';
    const list = document.createElement('ul');
    if (hasGroups) {
      const heading = document.createElement('p');
      heading.id = `${idBase}-${index}`;
      heading.className = 'nav-dropdown-group-heading';
      heading.textContent = name;
      list.setAttribute('aria-labelledby', heading.id);
      block.appendChild(heading);
    }
    groupPages.forEach(route => {
      const item = document.createElement('li');
      item.appendChild(buildLink(route, currentRoute));
      list.appendChild(item);
    });
    block.appendChild(list);
    columns.appendChild(block);
  });
  menu.appendChild(columns);

  wrapper.appendChild(trigger);
  wrapper.appendChild(menu);

  // The click goes on to the document, where it closes any other open header panel.
  trigger.addEventListener('click', () => {
    setMenuOpen(wrapper, !wrapper.classList.contains('open'));
  });
  return wrapper;
}

function setMenuOpen(wrapper, open) {
  if (open) {
    document.querySelectorAll('.nav-dropdown.open').forEach(other => {
      if (other !== wrapper) setMenuOpen(other, false);
    });
  }
  wrapper.classList.toggle('open', open);
  wrapper.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', String(open));
}

/**
 * Where an arrow key goes from one link of a menu.
 * Up and down follow the list and wrap round. Left and right go to the same row of the group
 * before or after, or to its last link when it is shorter.
 * @param {string} key
 * @param {number} index position of the focused link in the whole menu, or -1 for the button
 * @param {number[]} groupSizes links in each group, in order
 * @returns {number} position to focus, or -1 when the key does nothing
 */
export function nextMenuIndex(key, index, groupSizes) {
  const total = groupSizes.reduce((sum, size) => sum + size, 0);
  if (!total) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  if (key === 'ArrowDown') return (index + 1) % total;
  if (key === 'ArrowUp') return index <= 0 ? total - 1 : index - 1;
  if ((key !== 'ArrowLeft' && key !== 'ArrowRight') || index < 0 || groupSizes.length < 2) return -1;
  let group = 0;
  let start = 0;
  while (index >= start + groupSizes[group]) {
    start += groupSizes[group];
    group += 1;
  }
  const target = (group + (key === 'ArrowRight' ? 1 : -1) + groupSizes.length) % groupSizes.length;
  const targetStart = groupSizes.slice(0, target).reduce((sum, size) => sum + size, 0);
  return targetStart + Math.min(index - start, groupSizes[target] - 1);
}

function onMenuKey(event, wrapper) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const trigger = wrapper.querySelector('.nav-dropdown-trigger');
  const onTrigger = event.target === trigger;
  const isOpen = wrapper.classList.contains('open');
  if (onTrigger && !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  if (!onTrigger && !isOpen) return;

  const links = [...wrapper.querySelectorAll('.nav-dropdown-menu a')];
  const groupSizes = [...wrapper.querySelectorAll('.nav-menu-group')].map(group => group.querySelectorAll('a').length);
  const next = nextMenuIndex(event.key, onTrigger ? -1 : links.indexOf(event.target.closest?.('a')), groupSizes);
  if (next < 0) return;
  event.preventDefault();
  if (!isOpen) setMenuOpen(wrapper, true);
  links[next].focus();
}

/** Wire what closes the menus and moves through them, once for the page. */
export function wireMenus(doc) {
  const openMenu = () => doc.querySelector('.nav-dropdown.open');

  doc.querySelectorAll('.nav-dropdown').forEach(wrapper => {
    wrapper.addEventListener('keydown', event => onMenuKey(event, wrapper));
    wrapper.addEventListener('focusout', event => {
      if (event.relatedTarget && !wrapper.contains(event.relatedTarget)) setMenuOpen(wrapper, false);
    });
  });
  doc.addEventListener('click', event => {
    const wrapper = openMenu();
    if (wrapper && !wrapper.contains(event.target)) setMenuOpen(wrapper, false);
  });
  doc.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const wrapper = openMenu();
    if (!wrapper) return;
    setMenuOpen(wrapper, false);
    wrapper.querySelector('.nav-dropdown-trigger')?.focus();
  });
}
