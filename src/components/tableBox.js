/**
 * Puts every wide table in its own sideways scrolling box, so the page itself
 * never moves sideways and no column is out of reach.
 *
 * It works on the tables in the page's HTML and on every table a page draws
 * later; pages do nothing. A table that already sits in a scrolling wrapper
 * keeps it. The box looks and acts like nothing at all while the table fits.
 * When it does not fit, the box scrolls, says so in words, takes the keyboard
 * focus (arrow keys scroll it) and keeps the first column in view.
 *
 * A page can opt a table or an area out with data-no-table-box.
 */
const SKIP = '[data-no-table-box], .synthesis-table, [role="presentation"], svg, [contenteditable="true"], .report-print-area';
/** Wrappers that pages already scroll sideways. A direct parent that scrolls counts too. */
const HOSTS = '.table-scroll, .table-scroll-x, .table-scroll-container, .table-scroll-wrapper, .table-viewport, .table-wrapper, '
  + '.overflow-x-auto, .dm-table-scroll, .ductbank-table-wrap, .corrosion-table-wrap, .quick-add-table-wrap, .report-scroll, .drc-coverage';
/** A pinned first column wider than this share of the box would leave too little to scroll. */
const MAX_PINNED_SHARE = 0.45;

const boxes = new WeakSet();
let resizeWatcher = null;

const scrollsSideways = element => typeof getComputedStyle === 'function'
  && /^(auto|scroll)$/.test(getComputedStyle(element)?.overflowX || '');

function hostOf(table) {
  const parent = table.parentElement;
  if (!parent) return null;
  if (parent.classList.contains('table-box')) return parent;
  const known = table.closest(HOSTS);
  if (known && (known === parent || known.querySelectorAll('table').length === 1)) return known;
  return scrollsSideways(parent) ? parent : null;
}

/** The words a screen reader gives the box: the table's own name, or the heading above it. */
export function tableBoxName(table) {
  const own = table.getAttribute('aria-label') || table.querySelector('caption')?.textContent;
  if (own?.trim()) return own.trim();
  const labelled = table.getAttribute('aria-labelledby');
  const label = labelled && table.ownerDocument.getElementById(labelled)?.textContent;
  if (label?.trim()) return label.trim();
  for (let area = table.parentElement; area && area.localName !== 'body'; area = area.parentElement) {
    const heading = area.querySelector('h1, h2, h3, h4, legend, summary');
    if (heading?.textContent?.trim()) return heading.textContent.trim();
  }
  return 'Table';
}

/** Whether the first column can stay in view: one plain cell per row, not too wide, and not pinned by the page itself. */
export function canPinFirstColumn(table, boxWidth) {
  if (table.classList.contains('sticky-table')) return false;
  const rows = [...table.querySelectorAll('tr')].slice(0, 200);
  const first = rows.map(row => row.cells?.[0]).filter(Boolean);
  if (!first.length || rows.some(row => (row.cells?.length || 0) > 1 && row.cells[0].hasAttribute('rowspan'))) return false;
  const plain = first.find(cell => !cell.hasAttribute('colspan'));
  return Boolean(plain) && plain.offsetWidth <= boxWidth * MAX_PINNED_SHARE;
}

function markEnds(box) {
  const left = box.scrollLeft || 0;
  box.classList.toggle('is-at-end', left + box.clientWidth >= box.scrollWidth - 2);
}

/** Work out whether the table fits its box, and set the box up for either case. */
export function measureTableBox(box) {
  const table = box.querySelector('table');
  if (!table) return;
  const left = box.scrollLeft;
  box.classList.remove('is-wide');
  const wide = box.clientWidth > 0 && Math.max(box.scrollWidth, table.offsetWidth) > box.clientWidth + 1;
  box.classList.toggle('is-wide', wide);
  table.classList.toggle('is-first-column-pinned', wide && canPinFirstColumn(table, box.clientWidth));
  if (wide) {
    if (left) box.scrollLeft = left;
    markEnds(box);
    if (!box.hasAttribute('tabindex')) { box.setAttribute('tabindex', '0'); box.dataset.tableBoxFocus = 'own'; }
    if (!box.hasAttribute('role')) {
      box.setAttribute('role', 'region');
      if (!box.hasAttribute('aria-label') && !box.hasAttribute('aria-labelledby')) {
        box.setAttribute('aria-label', `${tableBoxName(table)}. Scroll sideways for more columns.`);
      }
      box.dataset.tableBoxRole = 'own';
    }
  } else {
    if (box.dataset.tableBoxFocus === 'own') { box.removeAttribute('tabindex'); box.removeAttribute('data-table-box-focus'); }
    if (box.dataset.tableBoxRole === 'own') {
      box.removeAttribute('role');
      box.removeAttribute('aria-label');
      box.removeAttribute('data-table-box-role');
    }
  }
}

function watch(box, table) {
  if (!boxes.has(box)) {
    boxes.add(box);
    box.classList.add('table-box');
    box.addEventListener('scroll', () => markEnds(box), { passive: true });
    resizeWatcher?.observe(box);
  }
  resizeWatcher?.observe(table);
  measureTableBox(box);
}

/** Box one table. Returns its box, or null when the table is left alone. */
export function boxTable(table) {
  if (!table?.parentElement || table.closest(SKIP) || table.parentElement.closest('table')) return null;
  const host = hostOf(table);
  if (host) {
    watch(host, table);
    return host;
  }
  const document = table.ownerDocument;
  const focused = document.activeElement !== table && table.contains(document.activeElement) ? document.activeElement : null;
  const box = document.createElement('div');
  box.className = 'table-box table-box--own';
  table.parentElement.insertBefore(box, table);
  box.appendChild(table);
  focused?.focus?.({ preventScroll: true });
  watch(box, table);
  return box;
}

/** Box the tables on the page and every table added later. */
export function mountTableBoxes(document = globalThis.document) {
  if (typeof document?.querySelectorAll !== 'function' || !document.body?.dataset || document.body.dataset.tableBoxes === 'on') return;
  document.body.dataset.tableBoxes = 'on';
  if (typeof ResizeObserver === 'function') {
    resizeWatcher = new ResizeObserver(entries => {
      new Set(entries.map(({ target }) => target.closest?.('.table-box')).filter(Boolean)).forEach(measureTableBox);
    });
  }
  document.querySelectorAll('table').forEach(boxTable);
  if (typeof MutationObserver !== 'function') return;
  new MutationObserver(mutations => {
    for (const { addedNodes } of mutations) {
      for (const node of addedNodes) {
        if (node.nodeType !== 1 || node.ownerSVGElement || !node.isConnected) continue;
        if (node.localName === 'table') { if (!node.parentElement?.classList.contains('table-box--own')) boxTable(node); }
        else if (!node.classList?.contains('table-box--own')) node.querySelectorAll?.('table').forEach(table => { if (!table.closest('.table-box--own')) boxTable(table); });
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mountTableBoxes());
  else mountTableBoxes();
}
