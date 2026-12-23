// @ts-check
/** The raw text of the Library Manager and its icon rows, without the page around them. */

/** @typedef {{ key: string, path: string }} IconRow */

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The line of a JSON error, or 0 when the browser doesn't say. @param {string} text @param {any} error */
function errorLine(text, error) {
  const message = String(error?.message || '');
  const line = message.match(/line (\d+)/i);
  if (line) return Number(line[1]);
  const position = message.match(/position (\d+)/i);
  if (position) return text.slice(0, Number(position[1])).split('\n').length;
  return /end of (JSON input|data)/i.test(message) ? text.split('\n').length : 0;
}

/**
 * @param {string} text
 * @param {string} name what the box holds, for the message
 * @returns {{ value: any, problem: string }}
 */
function parseBox(text, name) {
  try {
    return { value: JSON.parse(text), problem: '' };
  } catch (error) {
    const line = errorLine(text, error);
    return { value: null, problem: `The ${name} text can't be read${line ? `, near line ${line}` : ''}. Look for a missing comma, quote or bracket. The lists above keep the last version that could be read.` };
  }
}

/** Categories and components as typed. @param {string} text */
export function readComponentText(text) {
  const { value, problem } = parseBox(text, 'component');
  if (problem) return { data: null, problem };
  const lists = isRecord(value) && Array.isArray(value.components) && Array.isArray(value.categories);
  return lists ? { data: value, problem: '' } : { data: null, problem: 'The component text needs a list called "categories" and a list called "components".' };
}

/** Icon names and paths as typed. @param {string} text */
export function readIconText(text) {
  const { value, problem } = parseBox(text, 'icon');
  if (problem) return { data: null, problem };
  return isRecord(value) ? { data: value, problem: '' } : { data: null, problem: 'The icon text needs names and paths between braces.' };
}

/** One row for each icon, so that a name can change without its row changing places. @param {any} icons @returns {IconRow[]} */
export const iconRows = icons => Object.entries(isRecord(icons) ? icons : {}).map(([key, path]) => ({ key, path: String(path ?? '') }));

/** @param {IconRow[]} rows */
export const iconsFromRows = rows => Object.fromEntries(rows.map(({ key, path }) => [key, path]));

/** @param {IconRow[]} rows @param {number} index */
export function iconKeyProblem(rows, index) {
  const key = rows[index]?.key;
  if (!key) return 'Required.';
  return rows.some((row, other) => other !== index && row.key === key) ? 'Another icon has this name.' : '';
}
