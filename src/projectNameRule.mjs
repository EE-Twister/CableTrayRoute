/**
 * The one rule for project names, for every place that names a project: New,
 * Save, Rename, imports, share links and the self-hosted server's /projects
 * routes. Spaces and accents are fine. The characters left out are the ones
 * the app or a file path gives another meaning.
 */
export const PROJECT_NAME_MAX_LENGTH = 100;

// ':' separates a scenario from its key in browser storage; '/' and '\'
// separate folders in the server's data folder and in web addresses.
const FORBIDDEN_CHARACTERS = /[:/\\]/;

function hasControlCharacter(text) {
  return [...text].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}

/**
 * Why `name` cannot be used, or '' when it can.
 * @param {unknown} name
 * @returns {string}
 */
export function describeProjectNameProblem(name) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return 'Project name is required.';
  if (trimmed.length > PROJECT_NAME_MAX_LENGTH) return `Project name can be at most ${PROJECT_NAME_MAX_LENGTH} characters.`;
  if (FORBIDDEN_CHARACTERS.test(trimmed) || hasControlCharacter(trimmed)) {
    return 'Project name cannot include ":", "/" or "\\".';
  }
  // "default" means no project, and #project=... is a share link.
  if (/^(default|\.{1,2}|project=.*)$/i.test(trimmed)) return `"${trimmed}" cannot be used as a project name.`;
  return '';
}

/**
 * A usable name made from text that came from elsewhere, such as a share link.
 * @param {unknown} text
 * @param {string} fallback
 * @returns {string}
 */
export function toProjectName(text, fallback) {
  const cleaned = [...(typeof text === 'string' ? text : '')]
    .map(char => (FORBIDDEN_CHARACTERS.test(char) || hasControlCharacter(char) ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    // Leaves room for the " (2)" added when the name is taken.
    .slice(0, PROJECT_NAME_MAX_LENGTH - 8)
    .trim();
  return describeProjectNameProblem(cleaned) ? fallback : cleaned;
}
