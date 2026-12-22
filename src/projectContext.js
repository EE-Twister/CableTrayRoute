export function normalizeActiveProjectName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && name.toLowerCase() !== 'default' ? name : '';
}

export function resolveActiveProjectName(...candidates) {
  for (const candidate of candidates) {
    const name = normalizeActiveProjectName(candidate);
    if (name) return name;
  }
  return '';
}

export function recoverActiveProjectName({ hashName, currentProjectId, readStoredProjectName, onReadError } = {}) {
  let storedProjectName = '';
  try {
    storedProjectName = typeof readStoredProjectName === 'function' ? readStoredProjectName() : '';
  } catch (error) {
    if (typeof onReadError === 'function') onReadError(error);
  }
  return resolveActiveProjectName(hashName, currentProjectId, storedProjectName);
}

/**
 * `name`, or `name (2)`, `name (3)`, ... when a project already uses it.
 * Names are compared without regard to case, as the Save dialog does.
 * @param {string} name
 * @param {string[]} [existingNames]
 * @returns {string}
 */
export function uniqueProjectName(name, existingNames = []) {
  const used = new Set((existingNames || []).map(entry => String(entry).trim().toLocaleLowerCase()));
  if (!used.has(name.toLocaleLowerCase())) return name;
  let copy = 2;
  while (used.has(`${name} (${copy})`.toLocaleLowerCase())) copy += 1;
  return `${name} (${copy})`;
}

/**
 * Choose a project name for a file imported while no project is active:
 * the file name without its `.ctr.json` / `.json` extension, made unique
 * against existing saved projects with a " (2)", " (3)", ... suffix.
 * @param {string} fileName
 * @param {string[]} existingNames
 * @returns {string}
 */
export function importedProjectName(fileName, existingNames = []) {
  const stem = String(fileName || '')
    .replace(/^.*[\\/]/, '')
    .replace(/(\.ctr)?\.json$/i, '')
    .trim();
  return uniqueProjectName(normalizeActiveProjectName(stem) || 'Imported Project', existingNames);
}

/** Starts the address of a link that carries a whole project (src/projectShareLink.js). */
export const SHARE_LINK_PREFIX = '#project=';

/**
 * Whether an address's `#value` points at something on the page rather than
 * naming a project: an element, a validation benchmark (its element is added
 * after loading), or the cable or tray a field link opens.
 * @param {string} value
 * @returns {boolean}
 */
export function isPageAnchorHash(value) {
  if (!value || typeof document === 'undefined') return false;
  if (/^(cable|tray)=/.test(value)) return true;
  if (typeof location !== 'undefined' && /\/validation(\.html)?$/.test(location.pathname || '')) return true;
  try {
    if (document.getElementById?.(value)) return true;
    if (typeof document.querySelector === 'function' && typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return Boolean(document.querySelector(`[name="${CSS.escape(value)}"]`));
    }
  } catch { /* not a usable selector, so not an element */ }
  return false;
}

/**
 * The project the page's address names, or ''.
 * @returns {string}
 */
export function projectNameFromHash() {
  const hash = typeof location === 'undefined' ? '' : location.hash;
  if (!hash || hash === '#' || hash.startsWith(SHARE_LINK_PREFIX)) return '';
  try {
    const value = decodeURIComponent(hash.slice(1)).trim();
    return isPageAnchorHash(value) ? '' : value;
  } catch {
    return '';
  }
}
