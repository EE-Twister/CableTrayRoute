// @ts-check
/**
 * "Color by" over the canvas: one press for what the View menu's Color list chooses. The list stays the control, so
 * whatever sets it (a saved view, Engineering Print) shows here as well.
 */

const SELECT_ID = 'data-state-overlay-select';
/** The order for reading a diagram: results first, then checks. A choice that the list gains stands last. */
const ORDER = ['none', 'faultDuty', 'arcFlash', 'loadFlow', 'review', 'validation', 'operating'];

/** @param {Document} doc */
const strip = doc => /** @type {HTMLElement | null} */ (doc.querySelector('.color-strip'));

/**
 * The legend stands over the drawing, not on it, so it stays in view as the drawing scrolls.
 * @param {Document} doc
 */
function placeLegend(doc) {
  const legend = doc.getElementById('voltage-legend');
  const canvas = /** @type {HTMLElement | null} */ (doc.querySelector('.oneline-canvas-scroll'));
  if (!legend || !canvas) return;
  if (canvas.contains(legend)) canvas.after(legend);
  legend.style.marginTop = `${canvas.offsetTop}px`;
}

/** @param {Document} doc @param {HTMLSelectElement} select */
function buildStrip(doc, select) {
  const options = [...select.options].sort((a, b) => (ORDER.indexOf(a.value) + 1 || 99) - (ORDER.indexOf(b.value) + 1 || 99));
  const row = doc.createElement('div');
  row.className = 'color-strip';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Color devices by');
  options.forEach(option => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.dataset.color = option.value;
    button.textContent = option.value === 'none' ? 'No color' : option.textContent;
    button.addEventListener('click', () => {
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    row.appendChild(button);
  });
  return row;
}

/**
 * Say in the list and over the canvas which color is on. The first call draws the strip.
 * @param {Document} doc @param {string} mode
 */
export function syncColorStrip(doc, mode) {
  const select = /** @type {HTMLSelectElement | null} */ (doc.getElementById(SELECT_ID));
  if (!select) return;
  select.value = mode;
  const editor = doc.querySelector('.oneline-editor');
  if (!editor) return;
  if (!strip(doc)) editor.prepend(buildStrip(doc, select));
  strip(doc)?.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.color === select.value)));
  placeLegend(doc);
}
