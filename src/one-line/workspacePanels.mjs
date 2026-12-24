// @ts-check
/**
 * What stands around the One-Line's drawing. With devices on it, the drawing gets the width: the palette is a slim
 * strip of its sections and the inspector is closed, with what it has to say on two buttons over the canvas. An empty
 * sheet opens with both, because placing a device is the next step. What a person opens or closes stays that way.
 */

/**
 * @typedef {(key: string, fallback: any) => any} ReadSetting
 * @typedef {{ ok: boolean }} Check
 */

/** @param {Document} doc @param {string} query */
const matches = (doc, query) => doc.defaultView?.matchMedia?.(query)?.matches === true;
/** @param {Document} doc */
const isPhone = doc => matches(doc, '(max-width: 600px)');

/** @param {Document} doc @param {string} tag @param {string} className @param {string} [text] */
function make(doc, tag, className, text = '') {
  const element = doc.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

/**
 * Two rows of controls instead of four: the title takes the main buttons and the search beside it, and the zoom stands
 * on the canvas. A phone keeps the rows as they are, because there they wrap.
 * @param {Document} doc
 */
export function arrangeCommandRows(doc) {
  const main = doc.getElementById('main-content');
  const heading = main?.querySelector('h1');
  const editor = doc.querySelector('.oneline-editor');
  if (!main || !heading || !editor || doc.querySelector('.oneline-topline') || !matches(doc, '(min-width: 901px)')) return;
  const line = make(doc, 'div', 'oneline-topline');
  main.prepend(line);
  /** @param {Element | null} element */
  const put = element => { if (element) line.appendChild(element); };
  put(heading);
  put(main.querySelector(':scope > .workflow-step-nav'));
  put(doc.querySelector('.find-toolbar-group'));
  put(doc.querySelector('.primary-action-group'));
  const row = doc.querySelector('.sheet-controls');
  const toolbar = doc.querySelector('.toolbar.refined-toolbar');
  if (row && toolbar) {
    const both = make(doc, 'div', 'oneline-toolrow');
    row.before(both);
    both.append(toolbar, row);
  }
  const zoom = doc.querySelector('.drawing-mode-zoom-menu');
  if (!zoom) return;
  const bar = make(doc, 'div', 'zoom-bar');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Zoom');
  const [out, into, fit] = ['zoom-out-btn', 'zoom-in-btn', 'zoom-fit-btn'].map(id => doc.getElementById(id));
  bar.append(...[out, zoom, into, fit].filter(element => element !== null));
  editor.appendChild(bar);
}

/**
 * @param {Document} doc
 * @param {{ read: ReadSetting, write: (key: string, value: any) => void, hasDrawing: () => boolean, showTab: (tab: string) => void }} deps
 */
export function createWorkspacePanels(doc, { read, write, hasDrawing, showTab }) {
  /** @type {HTMLButtonElement | null} */
  let sizeButton = null;
  /** @type {HTMLElement | null} */
  let state = null;
  /** @type {{ checks: readonly Check[], alerts: number }} */
  let last = { checks: [], alerts: 0 };

  /** The drawing stays where it is on the screen while a panel beside it opens or closes. @param {() => void} change */
  const keepDrawingStill = change => {
    const canvas = doc.querySelector('.oneline-canvas-scroll');
    const before = canvas?.getBoundingClientRect().left || 0;
    change();
    if (canvas) canvas.scrollLeft += canvas.getBoundingClientRect().left - before;
  };

  /** @param {boolean} slim */
  const setPalette = slim => keepDrawingStill(() => {
    doc.querySelector('.workspace')?.classList.toggle('palette-slim', slim);
    if (!sizeButton) return;
    sizeButton.setAttribute('aria-expanded', String(!slim));
    sizeButton.title = slim ? 'Show all components' : 'Close to a slim strip';
  });

  /** @param {boolean} open */
  const setInspector = open => {
    doc.getElementById('history-sidebar-toggle')?.setAttribute('aria-expanded', String(open));
    doc.getElementById('history-sidebar')?.classList.toggle('hidden', !open);
    doc.querySelector('.workspace')?.classList.toggle('history-collapsed', !open);
    if (state) state.hidden = open;
  };

  /** @param {string} tab @param {{ remember?: boolean }} [how] a cable that was pressed opens it for now only */
  const openInspector = (tab, { remember = false } = {}) => {
    if (!isPhone(doc)) setInspector(true);
    if (remember) write('inspectorOpen', true);
    showTab(tab);
  };

  const buildSizeButton = () => {
    const palette = doc.getElementById('component-buttons');
    if (!palette || sizeButton) return;
    sizeButton = /** @type {HTMLButtonElement} */ (make(doc, 'button', 'palette-size', 'Components'));
    sizeButton.type = 'button';
    sizeButton.id = 'palette-size-btn';
    sizeButton.setAttribute('aria-controls', 'component-buttons');
    sizeButton.addEventListener('click', () => {
      const slim = !doc.querySelector('.workspace')?.classList.contains('palette-slim');
      setPalette(slim);
      write('paletteSlim', slim);
    });
    palette.prepend(sizeButton);
    // In the strip a section has no room for its devices, so a press on it opens the palette there.
    palette.querySelectorAll('.palette-section > summary').forEach(summary => summary.addEventListener('click', event => {
      if (isPhone(doc) || !doc.querySelector('.workspace')?.classList.contains('palette-slim')) return;
      event.preventDefault();
      setPalette(false);
      write('paletteSlim', false);
      const section = /** @type {HTMLDetailsElement} */ (summary.parentElement);
      section.open = true;
      section.scrollIntoView?.({ block: 'nearest' });
    }));
  };

  const buildState = () => {
    const editor = doc.querySelector('.oneline-editor');
    if (!editor || state) return;
    state = make(doc, 'div', 'drawing-state');
    [['properties', 'drawing-state__checks'], ['alerts', 'drawing-state__alerts']].forEach(([tab, className]) => {
      const button = /** @type {HTMLButtonElement} */ (make(doc, 'button', className));
      button.type = 'button';
      button.hidden = true;
      button.addEventListener('click', () => { setInspector(true); openInspector(tab, { remember: true }); });
      state?.appendChild(button);
    });
    editor.appendChild(state);
  };

  const showState = () => {
    const [checksButton, alertsButton] = /** @type {HTMLButtonElement[]} */ ([...(state?.children || [])]);
    if (!checksButton || !alertsButton) return;
    const { checks, alerts } = last;
    const done = checks.filter(check => check.ok).length;
    checksButton.hidden = !checks.length || !hasDrawing();
    checksButton.dataset.status = done === checks.length ? 'done' : 'open';
    checksButton.textContent = `${done} of ${checks.length} checks done`;
    alertsButton.hidden = !alerts;
    alertsButton.textContent = `${alerts} ${alerts === 1 ? 'alert' : 'alerts'}`;
  };

  return {
    openInspector,
    bind() {
      buildSizeButton();
      buildState();
      showState();
      const drawn = hasDrawing();
      setPalette(Boolean(read('paletteSlim', null) ?? drawn));
      setInspector(!isPhone(doc) && Boolean(read('inspectorOpen', null) ?? !drawn));
      doc.getElementById('history-sidebar-toggle')?.addEventListener('click', event => {
        const open = /** @type {Element} */ (event.currentTarget).getAttribute('aria-expanded') !== 'true';
        setInspector(open);
        write('inspectorOpen', open);
      });
      // What Validate finds is listed in the inspector.
      doc.getElementById('validate-btn')?.addEventListener('click', () => {
        if (doc.getElementById('history-sidebar')?.classList.contains('hidden')) openInspector('validation');
      });
    },
    /** What the closed inspector has to say. @param {{ checks: readonly Check[], alerts: number }} now */
    tell(now) {
      last = now;
      showState();
    },
  };
}
