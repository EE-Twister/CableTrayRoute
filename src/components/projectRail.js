/**
 * The left rail of a page with <body class="sleek">: the same header (brand, menus, project, settings, search) stood
 * on its side by src/styles/sleek.css, with the eight project steps between the brand and the menus. Below 1100 px it
 * is the usual header, and a phone gets a bar with the four main pages at the bottom.
 *
 * The steps' names and links are drawn at once. How far each one is needs the design rules and the studies, so
 * projectRailState.js brings that a moment later; until then a step says nothing about its state.
 */
import { projectScopedLink } from '../utils/projectLink.js';

/** Key, name and page of each step, as in analysis/workflowFlow.mjs. */
export const RAIL_STEPS = Object.freeze([
  ['equipmentList', 'Equipment', 'equipmentlist.html'],
  ['loadList', 'Loads', 'loadlist.html'],
  ['oneLineDiagram', 'One-Line', 'oneline.html'],
  ['cableSchedule', 'Cables', 'cableschedule.html'],
  ['racewaySchedule', 'Raceways', 'racewayschedule.html'],
  ['fillRouting', 'Routing', 'optimalRoute.html'],
  ['studies', 'Studies', 'workflowdashboard.html#studies-summary'],
  ['deliverables', 'Deliverables', 'projectreport.html'],
]);

/** Name, page and picture of each button of the phone's bar. */
const PHONE_PAGES = [
  ['Home', 'index.html', 'M4 11 12 4l8 7v9H4Z'],
  ['One-Line', 'oneline.html', 'M12 3v5M4 8h16M6 8v6M18 8v6M3 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
  ['Arc Flash', 'arcFlash.html', 'M13 3 6 13h6l-2 8 8-11h-6Z'],
  ['Cables', 'cableschedule.html', 'M4 5h16v14H4ZM4 10h16M4 14.500h16M10 5v14'],
];

/** The mark beside a step: a tick when done, a dashed ring with "!" when it needs work, an empty ring otherwise. */
export function stepMarkSvg(state) {
  const inside = state === 'done' ? '<path d="M7.500 12.500l3 3L16.500 9"/>' : state === 'partly' ? '<path d="M12 7v6M12 16.500v.2"/>' : '';
  return `<svg class="step-mark step-mark--${state || 'unknown'}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10.500"/>${inside}</svg>`;
}

/** The step that a page belongs to. @param {{ href: string, section: string } | undefined} route */
export function railStepOfPage(route) {
  if (!route) return '';
  const own = RAIL_STEPS.find(([, , href]) => href === route.href);
  if (own) return own[0];
  return route.section === 'Studies' ? 'studies' : '';
}

function buildSteps(currentKey, pageName) {
  const list = document.createElement('ol');
  list.className = 'rail-steps';
  list.setAttribute('aria-label', 'Project steps');
  RAIL_STEPS.forEach(([key, label, href]) => {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.className = 'rail-step';
    link.href = projectScopedLink(href);
    link.dataset.step = key;
    link.title = label;
    if (key === currentKey) link.setAttribute('aria-current', href === pageName ? 'page' : 'true');
    link.innerHTML = `${stepMarkSvg('')}<span class="rail-step__name">${label}</span><span class="rail-step__count"></span><span class="sr-only rail-step__state"></span>`;
    item.appendChild(link);
    list.appendChild(item);
  });
  return list;
}

/**
 * Say in the rail how far each step is.
 * @param {HTMLElement} list
 * @param {import('../../analysis/workflowFlow.mjs').FlowStep[]} steps
 */
export function drawRailSteps(list, steps) {
  // With nothing entered at all there is no project to report on: the names alone are the menu.
  const started = steps.some(step => step.total > 0);
  steps.forEach(step => {
    const link = list.querySelector(`[data-step="${step.key}"]`);
    if (!link) return;
    const state = started ? step.state : '';
    // The step's own name already says what is counted.
    const count = started ? step.count.replace(' studies', '') : '';
    const mark = document.createElement('span');
    mark.innerHTML = stepMarkSvg(state);
    link.querySelector('.step-mark').replaceWith(mark.firstChild);
    // On a low window the number stands beside the name, without its unit.
    const [, number, unit] = /^([\d,]+(?: of [\d,]+)?)(.*)$/.exec(count) || [null, count, ''];
    const units = document.createElement('span');
    units.className = 'rail-step__unit';
    units.textContent = unit;
    link.querySelector('.rail-step__count').replaceChildren(number, units);
    link.querySelector('.rail-step__state').textContent = started ? `. ${step.stateText}${step.next ? '. Next step' : ''}` : '';
    link.title = [step.label, count, started ? step.stateText : ''].filter(Boolean).join(', ');
  });
}

function buildPhoneBar(pageName) {
  const bar = document.createElement('nav');
  bar.className = 'phone-bar';
  bar.setAttribute('aria-label', 'Main pages');
  PHONE_PAGES.forEach(([label, href, icon]) => {
    const link = document.createElement('a');
    link.href = projectScopedLink(href);
    if (href === pageName) link.setAttribute('aria-current', 'page');
    link.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${icon}"/></svg><span>${label}</span>`;
    bar.appendChild(link);
  });
  return bar;
}

const whenIdle = work => (typeof requestIdleCallback === 'function' ? requestIdleCallback(work, { timeout: 2500 }) : setTimeout(work, 300));

/** Put the steps and the phone's bar into the page, if it has the new look. */
export function mountProjectRail(topNav, { route, pageName }) {
  if (!document.body.classList.contains('sleek') || topNav.querySelector('.rail-steps')) return;
  const steps = buildSteps(railStepOfPage(route), pageName);
  topNav.insertBefore(steps, topNav.querySelector('.nav-links'));
  // Search stands above the menus in the rail, so it comes before them for the keyboard too.
  const search = topNav.querySelector('.nav-search-btn');
  if (search) topNav.insertBefore(search, topNav.querySelector('.nav-links'));
  document.body.appendChild(buildPhoneBar(pageName));
  whenIdle(() => {
    import('../projectRailState.js')
      .then(({ showRailState }) => showRailState(flow => drawRailSteps(steps, flow)))
      .catch(error => console.error('The project steps could not say how far they are', error));
  });
}
