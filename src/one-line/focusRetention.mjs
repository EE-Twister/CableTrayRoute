// Keeps the keyboard focus where it was when part of the editor is drawn
// again. Every redraw replaces the elements, and a removed element drops the
// focus to the page, so the next Tab started at the top (WCAG 2.4.3).

/** Data attributes that describe the drawing, not which element it is. */
const CHANGING_DATA = new Set(['side']);

function dataOf(element) {
  return JSON.stringify(Object.entries(element.dataset || {}).filter(([key]) => !CHANGING_DATA.has(key)).sort());
}

function pathFrom(root, element) {
  const path = [];
  for (let node = element; node && node !== root; node = node.parentNode) path.unshift(Array.from(node.parentNode.children).indexOf(node));
  return path;
}

function describe(root, element) {
  return {
    id: element.id || '',
    tag: element.tagName,
    kind: String(element.getAttribute('class') || '').split(/\s+/)[0],
    data: dataOf(element),
    label: element.getAttribute('aria-label') || element.getAttribute('name') || '',
    text: element.tagName === 'BUTTON' ? element.textContent : '',
    path: pathFrom(root, element),
    range: typeof element.selectionStart === 'number' ? [element.selectionStart, element.selectionEnd] : null
  };
}

/** The element drawn in place of the described one, or null. */
function findAgain(root, held, { sameThingOnly }) {
  const alike = Array.from(root.querySelectorAll(held.tag)).filter(element => (
    held.id ? element.id === held.id
      : String(element.getAttribute('class') || '').split(/\s+/)[0] === held.kind && dataOf(element) === held.data
  ));
  if (held.id || (alike.length === 1 && held.data !== '[]')) return alike[0] || null;
  const named = alike.filter(element => (element.getAttribute('aria-label') || element.getAttribute('name') || '') === held.label
    && (element.tagName !== 'BUTTON' || element.textContent === held.text));
  if (named.length === 1) return named[0];
  if (sameThingOnly) return named[0] || null;
  const samePlace = held.path.reduce((node, index) => node?.children?.[index], root);
  return samePlace?.tagName === held.tag ? samePlace : named[0] || null;
}

/**
 * Run `draw`, which may replace anything inside `root`, and put the focus back
 * on the element that stands for the one that had it. A focus that `draw` set
 * itself is left alone.
 *
 * @param {Element | null} root
 * @param {() => T} draw
 * @param {{ sameThingOnly?: boolean, fallback?: () => (HTMLElement | null | undefined) }} [options]
 *   `sameThingOnly`: never settle for another element in the same place.
 *   `fallback`: takes the focus when the element is gone.
 * @returns {T}
 * @template T
 */
export function keepFocusThrough(root, draw, { sameThingOnly = false, fallback = () => null } = {}) {
  const doc = root?.ownerDocument;
  const active = doc?.activeElement;
  if (!active || active === root || !root.contains(active)) return draw();
  const held = describe(root, active);
  const result = draw();
  const now = doc.activeElement;
  if (now && now !== doc.body && now !== active) return result;
  if (now === active && root.contains(active)) return result;
  const target = findAgain(root, held, { sameThingOnly }) || fallback();
  target?.focus?.({ preventScroll: true });
  if (held.range && target?.setSelectionRange && target.value !== undefined) {
    try { target.setSelectionRange(...held.range); } catch { /* not a text field */ }
  }
  return result;
}
