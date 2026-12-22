// @ts-check
/**
 * Where a value comes from, in the shape every page shares:
 *   { value, unit, state: 'project' | 'study' | 'typed' | 'default' | 'missing', source, detail, href }
 * This is a stand-in for the shared source tag, which takes the same record.
 */

import { escapeHtml } from '../htmlSafety.mjs';

/** @typedef {{ value: any, unit?: string, state: 'project' | 'study' | 'typed' | 'default' | 'missing', source?: string, detail?: string, href?: string }} ValueRecord */

const MARKS = { project: '↳', study: '↳', typed: '✎', default: '○', missing: '?' };

/** @param {ValueRecord} record */
export const sourceTagText = ({ state, source }) => (state === 'missing' ? 'Missing' : state === 'default' ? 'Default' : state === 'typed' ? 'Typed here' : `From ${source}`);

/** @param {ValueRecord} record */
export function sourceTagHtml(record) {
  const text = escapeHtml(sourceTagText(record));
  const inside = `<span aria-hidden="true">${MARKS[record.state]}</span> ${record.href ? `<a href="${escapeHtml(record.href)}">${text}</a>` : text}`;
  return `<span class="source-tag source-tag--${record.state}"${record.detail ? ` title="${escapeHtml(record.detail)}"` : ''}>${inside}</span>`;
}
