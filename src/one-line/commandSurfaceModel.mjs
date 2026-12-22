// @ts-check
// The One-Line command surface as data: which page controls move into the
// header's primary actions and Review menu, the Sheet menu, and the toolbar's
// Build / Insert / Arrange / View / Grid / Zoom / File menus, in what order,
// with what label and treatment. commandSurfaceView.mjs moves the controls.

/**
 * How a control is placed:
 * - `command`: restyled as a menu item (`command-menu-item`), relabelled;
 * - `primary`: restyled as a header button (`btn primary-command-btn`);
 * - `check`: its wrapping label becomes a menu checkbox row;
 * - `field`: its wrapping label is moved as is (a select or input row);
 * - `node`: the element is moved as is.
 *
 * Each entry names the control by `id` (or, for `node`, a CSS `selector`).
 *
 * @typedef {'command' | 'primary' | 'check' | 'field' | 'node'} EntryKind
 * @typedef {{ kind: EntryKind, id?: string, selector?: string, label?: string }} MenuEntry
 * @typedef {{ align?: 'right', wide?: boolean, icons?: boolean }} MenuOptions
 * A `field` entry with a `label` is a bare input row (Grid Size): its
 * wrapping label is restyled and given that caption.
 *
 * A menu with `summaryNodeId` shows that element (the live zoom level) in its
 * trigger after the menu's label.
 *
 * @typedef {{ key: string, label: string, options?: MenuOptions, className?: string, summaryNodeId?: string, entries: readonly MenuEntry[] }} MenuSpec
 */

/** @param {string} id @param {string} label @returns {MenuEntry} */
const command = (id, label) => ({ kind: 'command', id, label });
/** @param {string} id @returns {MenuEntry} */
const check = id => ({ kind: 'check', id });
/** @param {string} id @returns {MenuEntry} */
const field = id => ({ kind: 'field', id });
/** @param {{ id?: string, selector?: string }} target @returns {MenuEntry} */
const node = target => ({ kind: 'node', ...target });

/** The Sheet menu beside the sheet tabs. */
export const SHEET_MENU = Object.freeze({
  key: 'sheet',
  label: 'Sheet',
  entries: [
    command('add-sheet-btn', 'Add Sheet'),
    command('rename-sheet-btn', 'Rename Sheet'),
    command('delete-sheet-btn', 'Delete Sheet')
  ]
});

/**
 * The header's primary buttons, in order. Auto-Build is listed only when it
 * would change the diagram; see `primaryActionEntries`.
 */
const PRIMARY_ACTIONS = Object.freeze([
  { kind: 'primary', id: 'auto-build-oneline-btn', label: 'Auto-Build' },
  { kind: 'primary', id: 'validate-btn', label: 'Validate' },
  { kind: 'primary', id: 'reconcile-schedules-primary-btn', label: 'Review Schedule Changes' },
  { kind: 'primary', id: 'live-telemetry-btn', label: 'Live' }, { kind: 'primary', id: 'history-sidebar-toggle', label: 'Inspector' }
]);

export const AUTO_BUILD_BUTTON_ID = 'auto-build-oneline-btn';

/**
 * The header's primary buttons for this diagram.
 *
 * @param {boolean} autoBuildHasChanges
 * @returns {MenuEntry[]}
 */
export function primaryActionEntries(autoBuildHasChanges) {
  return /** @type {MenuEntry[]} */ (PRIMARY_ACTIONS.filter(entry => autoBuildHasChanges || entry.id !== AUTO_BUILD_BUTTON_ID));
}

/**
 * Whether Auto-Build would add anything: a source, or equipment and loads
 * missing from the drawing.
 *
 * @param {{ createsSource?: boolean, missingEquipment?: readonly unknown[], missingLoads?: readonly unknown[] }} plan
 */
export function autoBuildHasChanges(plan) {
  return Boolean(plan.createsSource
    || (plan.missingEquipment?.length ?? 0) > 0
    || (plan.missingLoads?.length ?? 0) > 0);
}

/** The Review menu at the end of the header's primary actions. */
export const REVIEW_MENU = Object.freeze({
  key: 'review',
  label: 'Review',
  options: { align: 'right' },
  entries: [
    command('scenario-duplicate-btn', 'Duplicate Scenario'),
    command('scenario-diff-btn', 'Scenario Diff'),
    command('scenario-compare-btn', 'Compare Scenarios'),
    command('revision-btn', 'Revisions'),
    command('studies-panel-btn', 'Studies'), command('transfer-study-btn', 'Transfer Study'),
    command('tour-btn', 'Tour'), command('shortcuts-btn', 'Keyboard Shortcuts')
  ]
});

/** The toolbar menus, in the order they follow the Tools group. */
export const TOOLBAR_MENUS = Object.freeze([
  {
    key: 'build',
    label: 'Build',
    entries: [
      command('sample-diagram-btn', 'Load Sample'),
      command('auto-arrange-btn', 'Auto Arrange'),
      command('reconcile-schedules-btn', 'Review Shared Data')
    ]
  },
  {
    key: 'insert',
    label: 'Insert',
    entries: [
      command('repeat-last-symbol-btn', 'Repeat Last'), command('add-shape-btn', 'Add Shape'),
      command('layers-panel-toggle', 'Layers Panel'),
      command('protection-zones-panel-toggle', 'Protection Zones')
    ]
  },
  {
    key: 'arrange',
    label: 'Arrange',
    options: { icons: true },
    entries: [
      node({ id: 'align-left-btn' }),
      node({ id: 'align-right-btn' }),
      node({ id: 'align-top-btn' }),
      node({ id: 'align-bottom-btn' }),
      node({ id: 'distribute-h-btn' }),
      node({ id: 'distribute-v-btn' }),
      command('auto-space-equipment-btn', 'Auto Space Equipment')
    ]
  },
  {
    key: 'view',
    label: 'View',
    options: { wide: true },
    className: 'drawing-mode-menu',
    entries: [
      command('view-menu-btn', 'Component Fields'),
      field('drawing-mode-select'),
      field('datablock-format-select'),
      field('datablock-density-select'),
      field('data-state-overlay-select'),
      field('diagram-filter-select'),
      check('minimap-toggle'),
      check('toggle-energized'),
      check('toggle-protection-zones'),
      check('toggle-device-candidates'),
      check('toggle-haz-area'),
      node({ id: 'bg-image-input' }),
      command('bg-image-btn', 'Background Image')
    ]
  },
  {
    key: 'grid',
    label: 'Grid',
    entries: [
      check('grid-toggle'),
      { kind: 'field', id: 'grid-size', label: 'Grid Size' },
      check('orthogonal-routing-toggle'),
      check('alignment-guides-toggle')
    ]
  },
  {
    key: 'zoom',
    label: 'Zoom',
    options: { wide: true },
    className: 'drawing-mode-zoom-menu',
    summaryNodeId: 'zoom-display',
    entries: [
      node({ selector: '.zoom-controls' }),
      node({ selector: '.pan-controls' })
    ]
  },
  {
    key: 'file',
    label: 'File',
    entries: [
      node({ selector: '.export-group' }),
      node({ id: 'import-input' }),
      command('import-btn', 'Import Drawing'),
      command('diagram-export-btn', 'Export JSON'),
      node({ id: 'diagram-import-input' }),
      command('diagram-import-btn', 'Import JSON, DXF or PDF'),
      command('diagram-share-btn', 'Share'),
      command('export-oneline-data-btn', 'Export One-Line Data'),
      command('title-block-btn', 'Title Block')
    ]
  }
]);

/**
 * The classes for a menu's `<details>` and its panel.
 *
 * @param {MenuOptions} [options]
 */
export function commandMenuClasses(options = {}) {
  return {
    details: ['command-menu', options.align === 'right' ? 'command-menu-right' : ''].filter(Boolean).join(' '),
    panel: [
      'command-menu-panel',
      options.wide ? 'command-menu-panel-wide' : '',
      options.icons ? 'command-menu-panel-icons' : ''
    ].filter(Boolean).join(' ')
  };
}

/**
 * The text for a command that has no label of its own: its current text,
 * else its aria-label or title, else "Command".
 *
 * @param {{ text: string, ariaLabel: string | null, title: string | null }} button
 */
export function fallbackCommandLabel({ text, ariaLabel, title }) {
  return text.trim() ? text : (ariaLabel || title || 'Command');
}

/** Controls that a menu click must leave open (the export dropdown). */
export const KEEP_MENU_OPEN_IDS = Object.freeze(['export-btn']);

/** Elements that make a toolbar group worth keeping. */
export const INTERACTIVE_SELECTOR = 'button, input, select, form, details';
