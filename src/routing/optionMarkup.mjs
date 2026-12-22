const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeText = value => `${value}`.replace(/[&<>"]/g, character => ESCAPES[character]);

/**
 * Option tags for a list box. A saved value that is not on the list, such as the size '3-#1/0 CU' from
 * an import, is offered too and stays selected; without it the browser shows the first choice instead.
 */
export function optionMarkup(options, selected) {
  const offered = !selected || options.includes(selected) ? options : [selected, ...options];
  return offered
    .map(option => `<option value="${escapeText(option)}" ${selected === option ? 'selected' : ''}>${escapeText(option)}</option>`)
    .join('');
}
