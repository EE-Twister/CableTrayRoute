// A small Markdown reader for the guides in this folder: headings, paragraphs, lists, tables, code,
// quotes, links and pictures. Every piece of text is escaped, so a guide can never add markup or script.

const escapeHtml = text => String(text)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const headingId = text => text.toLowerCase().replace(/[`*_]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');

/** The address of a guide in this folder, or of the README beside it, as a page that can be read. */
export function guideAddress(href) {
  const match = /^(?:\.\/|\.\.\/)?(?:docs\/)?([\w.-]+)\.md(#.*)?$/.exec(href);
  return match ? `guide.html?doc=${match[1]}${match[2] || ''}` : href;
}

function linkAddress(href, base) {
  if (/^(https?:|mailto:|#)/i.test(href)) return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return '#'; // javascript: and the like
  if (/\.md(#.*)?$/.test(href)) return guideAddress(href);
  return `${base}${href}`;
}

function inline(text, base) {
  const kept = [];
  const keep = html => `\u0000${kept.push(html) - 1}\u0000`;
  return text
    .replace(/`([^`]+)`/g, (_, code) => keep(`<code>${escapeHtml(code)}</code>`))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, alt, src) => keep(`<img src="${escapeHtml(linkAddress(src, base))}" alt="${escapeHtml(alt)}" loading="lazy">`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_, label, href) => keep(`<a href="${escapeHtml(linkAddress(href, base))}">${inline(label, base)}</a>`))
    .split(/(\u0000\d+\u0000)/).map(part => (part.startsWith('\u0000') ? part : escapeHtml(part))).join('')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)]);
}

const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

/** Lines of one list, with nested lists by their indent. */
function list(lines, base) {
  const [, indent, mark] = lines[0].match(ITEM);
  const ordered = /\d/.test(mark);
  const items = [];
  for (const line of lines) {
    const match = line.match(ITEM);
    if (match && match[1].length <= indent.length + 1) items.push([match[3]]);
    else items.at(-1).push(line);
  }
  const body = items.map(([first, ...rest]) => {
    const nested = rest.findIndex(line => ITEM.test(line));
    const text = [first, ...rest.slice(0, nested < 0 ? undefined : nested).map(line => line.trim())].join(' ').trim();
    return `<li>${inline(text, base)}${nested < 0 ? '' : list(rest.slice(nested), base)}</li>`;
  }).join('');
  const start = ordered && Number.parseInt(mark, 10) !== 1 ? ` start="${Number.parseInt(mark, 10)}"` : '';
  return ordered ? `<ol${start}>${body}</ol>` : `<ul>${body}</ul>`;
}

/**
 * @param {string} markdown
 * @param {{ base?: string }} [options] base: put before the address of a picture or page beside the guide
 * @returns {string} safe HTML
 */
export function renderMarkdown(markdown, { base = '' } = {}) {
  const lines = String(markdown).replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const out = [];
  let index = 0;
  const take = test => {
    const taken = [];
    while (index < lines.length && test(lines[index], taken)) taken.push(lines[index++]);
    return taken;
  };
  while (index < lines.length) {
    const line = lines[index];
    let match;
    if (!line.trim()) index += 1;
    else if ((match = line.match(/^\s*(```|~~~)/))) {
      const fence = match[1];
      index += 1;
      const code = take(next => !next.trim().startsWith(fence));
      index += 1;
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
    } else if ((match = line.match(/^(#{1,6})\s+(.*?)\s*#*$/))) {
      index += 1;
      out.push(`<h${match[1].length} id="${escapeHtml(headingId(match[2]))}">${inline(match[2], base)}</h${match[1].length}>`);
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      index += 1;
      out.push('<hr>');
    } else if (line.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[index + 1] || '')) {
      const head = cells(line);
      index += 2;
      const rows = take(next => next.includes('|') && next.trim() !== '').map(cells);
      out.push(`<table><thead><tr>${head.map(cell => `<th scope="col">${inline(cell, base)}</th>`).join('')}</tr></thead><tbody>${
        rows.map(row => `<tr>${head.map((_, at) => `<td>${inline(row[at] || '', base)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
    } else if (/^\s*>/.test(line)) {
      out.push(`<blockquote>${renderMarkdown(take(next => /^\s*>/.test(next)).map(next => next.replace(/^\s*>\s?/, '')).join('\n'), { base })}</blockquote>`);
    } else if (ITEM.test(line)) {
      const taken = take((next, sofar) => ITEM.test(next) || (next.trim() !== '' && (/^\s{2,}/.test(next) || (sofar.length > 0 && !/^(#{1,6}\s|```|\||>)/.test(next.trim()))))
        || (next.trim() === '' && ITEM.test(lines[index + 1] || '')));
      out.push(list(taken.filter(next => next.trim()), base));
    } else {
      const text = take((next, sofar) => next.trim() !== '' && (sofar.length === 0 || !(/^\s*(#{1,6}\s|```|~~~|>)/.test(next) || ITEM.test(next))));
      out.push(`<p>${inline(text.map(next => next.trim()).join(' '), base)}</p>`);
    }
  }
  return out.join('\n');
}
