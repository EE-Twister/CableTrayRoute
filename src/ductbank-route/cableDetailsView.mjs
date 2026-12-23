// The cable key beside the ductbank drawing, and the pop-up with a selected cable's properties.
// cableDetailsModel.mjs decides what they say.
import { escapeHtml } from '../htmlSafety.mjs';
import { cableKey, cableProperties } from './cableDetailsModel.mjs';
import { normalizeDuctbankId } from './issueModel.js';
import { formatDuctbankDiameter } from './unitDisplay.mjs';

const DRAWN_CABLE = '[data-ductbank-cable-tag]';
const KEY_CABLE = '[data-ductbank-cable-key-tag]';

function groupHtml({ conduitId, focused, open, cables }) {
  const items = cables.map(entry => `
   <button type="button" class="ductbank-cable-key-item" data-ductbank-cable-key-tag="${escapeHtml(entry.tag)}" aria-pressed="false">
    <span class="ductbank-cable-key-marker" aria-hidden="true">${entry.marker}</span>
    <span class="ductbank-cable-key-name">${escapeHtml(entry.tag)}</span>
    <span class="ductbank-cable-key-size">${formatDuctbankDiameter(entry.diameter)}</span>
   </button>
  `).join('');
  return `
   <details class="ductbank-cable-key-group${focused ? ' is-route-focus' : ''}" data-ductbank-cable-key-group="${escapeHtml(conduitId)}"${open ? ' open' : ''}>
    <summary>
     <span>${escapeHtml(conduitId)}</span>
     <small>${cables.length} cable${cables.length === 1 ? '' : 's'}</small>
    </summary>
    <div class="ductbank-cable-key-items">${items}</div>
   </details>
  `;
}

/**
 * @param {import('./crossSectionModel.mjs').CableKeyEntry[]} entries
 * @param {string} focusedConduitId the conduit opened from Routing Results, or ''
 */
export function showCableKey(entries, focusedConduitId) {
  const panel = document.getElementById('ductbankCableKey');
  const body = panel?.querySelector('[data-ductbank-cable-key-body]');
  const count = panel?.querySelector('[data-ductbank-cable-key-count]');
  if (!panel || !body || !count) return;
  const { summary, groups } = cableKey(entries, focusedConduitId);
  count.textContent = summary;
  body.innerHTML = groups.map(groupHtml).join('');
  panel.hidden = !groups.length;
}

function popoverHtml(cable, statuses) {
  const properties = cableProperties(cable, formatDuctbankDiameter(cable.diameter)).map(([label, value]) =>
    `<div class="ductbank-cable-popover-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`);
  const checks = statuses.map(({ tone, label, detail }) =>
    `<div class="ductbank-cable-popover-status ductbank-cable-popover-status--${escapeHtml(tone)}"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(detail)}</span></div>`);
  return `
  <div class="ductbank-cable-popover-header">
   <div>
    <span>Selected cable</span>
    <strong>${escapeHtml(cable.tag || 'Cable')}</strong>
   </div>
   <button type="button" class="row-icon-btn ductbank-cable-popover-close" data-ductbank-cable-popover-action="close" aria-label="Close cable quick properties">x</button>
  </div>
  <div class="ductbank-cable-popover-grid">
   ${properties.join('\n   ')}
  </div>
  <div class="ductbank-cable-popover-statuses">
   ${checks.join('\n   ')}
  </div>
  <div class="ductbank-cable-popover-actions">
   <button type="button" class="btn toolbar-btn" data-ductbank-cable-popover-action="find-row">Find row</button>
  </div>
 `;
}

/** Puts the pop-up beside a point of the window, inside the part of the drawing that is in view. */
function placePopover(popover, point) {
  const wrapper = document.getElementById('gridWrapper');
  if (!wrapper) return;
  const rect = wrapper.getBoundingClientRect();
  const place = (at, scroll, room, size) => `${Math.max(scroll + 8, Math.min(at + scroll + 14, scroll + room - size - 12))}px`;
  popover.style.left = place(point.x - rect.left, wrapper.scrollLeft, wrapper.clientWidth, popover.offsetWidth);
  popover.style.top = place(point.y - rect.top, wrapper.scrollTop, wrapper.clientHeight, popover.offsetHeight);
}

function centerOf(element) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * The cable selected in the drawing or the key, and its pop-up.
 * @param {object} options
 * @param {(tag: string) => Record<string, any> | null} options.findCable
 * @param {(cable: Record<string, any>) => import('./cableDetailsModel.mjs').CableStatus[]} options.statuses
 * @param {(tag: string) => void} options.showRow goes to the cable's row in the table
 */
export function createCableSelection({ findCable, statuses, showRow }) {
  let selected = '';
  const popoverElement = () => document.getElementById('ductbank-cable-popover');
  const isSelected = tag => normalizeDuctbankId(tag) === selected;

  function closePopover() {
    const popover = popoverElement();
    if (!popover) return;
    popover.hidden = true;
    popover.innerHTML = '';
  }

  function mark(element, tag) {
    const on = Boolean(selected) && isSelected(tag);
    element.classList.toggle('is-selected', on);
    element.setAttribute('aria-pressed', String(on));
    return on;
  }

  /** Marks the selected cable after a redraw, and clears the selection when the cable is no longer drawn. */
  function sync() {
    const drawn = [...document.querySelectorAll('.ductbank-cable-marker')]
      .filter(marker => mark(marker, marker.dataset.ductbankCableTag));
    document.querySelectorAll(KEY_CABLE).forEach(item => mark(item, item.dataset.ductbankCableKeyTag));
    if (selected && !drawn.length) clear();
  }

  function clear() {
    closePopover();
    selected = '';
    sync();
  }

  function select(tag, point) {
    const cable = findCable(tag);
    if (!cable) return;
    selected = normalizeDuctbankId(tag);
    sync();
    const popover = popoverElement();
    if (!popover) return;
    popover.innerHTML = popoverHtml(cable, statuses(cable));
    popover.hidden = false;
    requestAnimationFrame(() => placePopover(popover, point));
  }

  function listen() {
    const svg = document.getElementById('grid');
    const popover = popoverElement();
    const key = document.getElementById('ductbankCableKey');
    if (!svg || !popover) return;
    svg.addEventListener('click', event => {
      const marker = event.target.closest(DRAWN_CABLE);
      if (!marker) return;
      event.preventDefault();
      event.stopPropagation();
      select(marker.dataset.ductbankCableTag, { x: event.clientX, y: event.clientY });
    });
    svg.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const marker = event.target.closest(DRAWN_CABLE);
      if (!marker) return;
      event.preventDefault();
      select(marker.dataset.ductbankCableTag, centerOf(marker));
    });
    popover.addEventListener('click', event => {
      const action = event.target.closest('[data-ductbank-cable-popover-action]')?.dataset.ductbankCablePopoverAction;
      if (!action) return;
      event.stopPropagation();
      if (action === 'close') clear();
      if (action === 'find-row') {
        showRow(selected);
        closePopover();
      }
    });
    key?.addEventListener('click', event => {
      const tag = event.target.closest(KEY_CABLE)?.dataset.ductbankCableKeyTag;
      if (tag === undefined) return;
      const marker = [...svg.querySelectorAll(DRAWN_CABLE)]
        .find(candidate => normalizeDuctbankId(candidate.dataset.ductbankCableTag) === normalizeDuctbankId(tag));
      if (!marker) return;
      marker.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      select(tag, centerOf(marker));
    });
    document.addEventListener('click', event => {
      if (!event.target.closest(`#ductbank-cable-popover,${DRAWN_CABLE},${KEY_CABLE}`)) clear();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') clear();
    });
  }

  return { isSelected, sync, clear, listen };
}
