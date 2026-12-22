// @ts-check
// The one source for the page shell every app page carries: the top navigation
// bar and the settings menu. scripts/generatePageShell.mjs writes it into each
// page between <!-- page-shell --> markers; `npm run lint` fails if a page's
// copy differs. At runtime navigation.js fills the links and site.js groups the
// settings controls into sections, so this markup only supplies the controls.

/**
 * @typedef {object} PageShellOptions
 * @property {boolean} [navToggle] mobile navigation toggle (default true)
 * @property {string} [navStyle] inline style for the nav element (Field View's bare header)
 * @property {boolean} [settings] settings button and menu (default true)
 * @property {boolean} [compact] Compact Mode toggle (default true)
 * @property {boolean} [units] Units select (default true)
 * @property {boolean} [help] Site Help button (default true)
 * @property {'all' | 'save-load' | 'none'} [project] project buttons (default 'all')
 */

/** Option keys and the values a marker may set. */
export const PAGE_SHELL_OPTION_TYPES = Object.freeze({
  navToggle: 'boolean',
  navStyle: 'string',
  settings: 'boolean',
  compact: 'boolean',
  units: 'boolean',
  help: 'boolean',
  project: ['all', 'save-load', 'none']
});

const icon = (src, indent) => `${indent}<img src="icons/toolbar/${src}" alt="" aria-hidden="true" class="control-icon" loading="lazy" decoding="async">`;

function iconButton(id, title, iconSrc, label, indent, extraAttrs = '') {
  return [
    `${indent}<button id="${id}"${extraAttrs} title="${title}">`,
    icon(iconSrc, `${indent}  `),
    `${indent}  <span>${label}</span>`,
    `${indent}</button>`
  ];
}

const PROJECT_BUTTONS = [
  ['new-project-btn', 'Start a new project', 'copy.svg', 'New Project', ['all']],
  ['save-project-btn', 'Save current project', 'export.svg', 'Save Project', ['all', 'save-load']],
  ['load-project-btn', 'Load an existing project', 'import.svg', 'Load Project', ['all', 'save-load']],
  ['export-project-btn', 'Export project data', 'export.svg', 'Export Project', ['all']],
  ['import-project-btn', 'Import project data', 'import.svg', 'Import Project', ['all']]
];

/**
 * Render the shell. `indent` is the leading whitespace of the marker line;
 * `extras.nav` and `extras.settings` are page-specific markup kept verbatim
 * (including their own slot markers) at the start of the nav bar and the end of
 * the settings menu.
 *
 * @param {PageShellOptions} [options]
 * @param {{ nav?: string, settings?: string }} [extras]
 * @param {string} [indent]
 * @returns {string[]} lines
 */
export function renderPageShell(options = {}, extras = {}, indent = '  ') {
  const {
    navToggle = true,
    navStyle = '',
    settings = true,
    compact = true,
    units = true,
    help = true,
    project = 'all'
  } = options;
  const i1 = `${indent}  `;
  const i2 = `${indent}    `;
  const lines = [`${indent}<nav class="top-nav" aria-label="Primary"${navStyle ? ` style="${navStyle}"` : ''}>`];
  if (extras.nav) lines.push(extras.nav);
  if (navToggle) {
    lines.push(
      `${i1}<button id="nav-toggle" class="nav-toggle" aria-label="Toggle navigation" aria-controls="nav-links" aria-expanded="false" title="Toggle navigation">`,
      icon('grid.svg', i2),
      `${i1}</button>`
    );
  }
  lines.push(
    `${i1}<div id="nav-links" class="nav-links" role="list">`,
    `${i2}<!-- Populated dynamically by navigation.js -->`,
    `${i1}</div>`
  );
  if (settings) {
    lines.push(
      `${i1}<button id="settings-btn" class="settings-btn" aria-label="Settings" aria-expanded="false" title="Settings">`,
      icon('settings.svg', i2),
      `${i1}</button>`
    );
  }
  lines.push(`${indent}</nav>`);
  if (!settings) return lines;

  lines.push(
    '',
    `${indent}<div id="settings-menu" class="settings-menu">`,
    `${i1}<label for="theme-select">Theme`,
    `${i2}<select id="theme-select">`,
    `${i2}  <option value="system">System</option>`,
    `${i2}  <option value="light">Light</option>`,
    `${i2}  <option value="dark">Dark</option>`,
    `${i2}  <option value="high-contrast">High Contrast</option>`,
    `${i2}</select>`,
    `${i1}</label>`
  );
  if (compact) lines.push(`${i1}<label><input type="checkbox" id="compact-toggle" aria-label="Enable compact table mode"> Compact Mode</label>`);
  if (units) {
    lines.push(
      `${i1}<label for="unit-select">Units`,
      `${i2}<select id="unit-select">`,
      `${i2}  <option value="imperial">Imperial</option>`,
      `${i2}  <option value="metric">Metric</option>`,
      `${i2}</select>`,
      `${i1}</label>`
    );
  }
  if (help) lines.push(...iconButton('help-btn', 'Help for this page', 'help.svg', 'Site Help', i1, ' class="btn" aria-expanded="false"'));
  for (const [id, title, iconSrc, label, sets] of PROJECT_BUTTONS) {
    if (sets.includes(project)) lines.push(...iconButton(id, title, iconSrc, label, i1));
  }
  if (project === 'all') lines.push(`${i1}<input type="file" id="import-project-input" accept=".ctr.json" class="hidden" title="Select project file">`);
  if (extras.settings) lines.push(extras.settings);
  lines.push(`${indent}</div>`);
  return lines;
}
