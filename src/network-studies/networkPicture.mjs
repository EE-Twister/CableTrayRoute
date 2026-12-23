// @ts-check
/**
 * A network as a tree of buses, drawn from the source down: each bus with its voltage and state, and on the line that
 * feeds it the cable or transformer with its current or loading. It reads the same on a phone as on a wide screen, so
 * the network studies use it for their results and the typed network uses it as its input picture.
 */
import { circle, drawAtWidth, drawing, fitText, h, label, line, textWidth, toMarkup } from '../components/svgKit.mjs';
import { part, symbol } from '../components/sketchParts.mjs';

/** @typedef {'pass' | 'warn' | 'fail' | 'na' | 'info'} PictureStatus */
/** @typedef {{ id: string, name: string, kind?: string, text?: string, status?: PictureStatus, fields?: string[] }} PictureNode */
/** @typedef {{ id: string, from: string, to: string, text?: string, status?: PictureStatus, fields?: string[] }} PictureLink */
/** @typedef {{ title: string, nodes: PictureNode[], links: PictureLink[], roots?: string[], most?: number }} NetworkPicture */
/** @typedef {{ node: PictureNode, depth: number, parent: number, link: PictureLink | null, ties: string[] }} PictureRow */

const SMALL = 12;
const LINK_ROW = 19;
const NODE_ROW = 34;
const MARKS = { pass: '✓', warn: '!', fail: '✕', na: '–', info: '' };
const RANK = { fail: 4, warn: 3, na: 2, info: 1, pass: 0 };

/**
 * The rows of the tree, source first. A bus that no line reaches starts a tree of its own, and a line that closes a loop
 * is named at the bus where it ends.
 * @param {NetworkPicture} picture @returns {{ rows: PictureRow[], hidden: number }}
 */
export function pictureRows({ nodes, links, roots = [], most = 60 }) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  /** @type {Map<string, PictureLink[]>} */
  const at = new Map(nodes.map(node => [node.id, []]));
  links.forEach(link => { if (byId.has(link.from) && byId.has(link.to)) { at.get(link.from)?.push(link); if (link.to !== link.from) at.get(link.to)?.push(link); } });
  /** @type {PictureRow[]} */
  const rows = [];
  const placed = new Map();
  const used = new Set();
  /** @param {PictureNode} node @param {number} depth @param {number} parent @param {PictureLink | null} link */
  const place = (node, depth, parent, link) => {
    const index = rows.length;
    const row = { node, depth, parent, link, ties: /** @type {string[]} */ ([]) };
    rows.push(row);
    placed.set(node.id, row);
    (at.get(node.id) || []).forEach(next => {
      if (used.has(next.id)) return;
      used.add(next.id);
      const other = byId.get(next.from === node.id ? next.to : next.from);
      if (!other) return;
      if (placed.has(other.id)) { if (other.id !== node.id) row.ties.push(`${next.text || next.id} to ${other.name}`); return; }
      place(other, depth + 1, index, next);
    });
  };
  [...roots.map(id => byId.get(id)), ...nodes].forEach(node => { if (node && !placed.has(node.id)) place(node, 0, -1, null); });
  if (rows.length <= most) return { rows, hidden: 0 };
  // The worst buses stay, each with its way back to the source.
  const kept = new Set();
  const keep = index => { for (let next = index; next >= 0; next = rows[next].parent) kept.add(next); };
  rows.map((row, index) => ({ index, rank: Math.max(RANK[row.node.status || 'pass'], RANK[row.link?.status || 'pass']) }))
    .sort((a, b) => b.rank - a.rank || a.index - b.index)
    .forEach(({ index }) => { if (kept.size < most) keep(index); });
  const order = [...kept].sort((a, b) => a - b);
  const placeOf = new Map(order.map((index, position) => [index, position]));
  return { rows: order.map(index => ({ ...rows[index], parent: rows[index].parent < 0 ? -1 : /** @type {number} */ (placeOf.get(rows[index].parent)) })), hidden: rows.length - order.length };
}

/** @param {PictureRow} row */
const rowWords = ({ node, link }) => `${link?.text ? `${link.text} to ` : ''}${node.name}${node.text ? `, ${node.text}` : ''}`;

/**
 * The drawing without its frame, as an input sketch takes it. `fields` of a bus or a line are the inputs it stands for:
 * the last one is where a click goes.
 * @param {NetworkPicture} picture @param {{ width: number }} size
 */
export function networkPictureParts(picture, { width }) {
  const { rows, hidden } = pictureRows(picture);
  const deepest = Math.max(1, ...rows.map(row => row.depth));
  const indent = Math.min(34, Math.max(9, (width * 0.36) / deepest));
  const size = Math.min(22, indent * 0.9 + 8);
  let y = 4;
  const places = rows.map(row => {
    const top = y;
    const linkY = top + 13;
    y += (row.link ? LINK_ROW : 0) + (row.ties.length ? LINK_ROW : 0);
    const middle = y + NODE_ROW / 2;
    y += NODE_ROW;
    return { x: 14 + row.depth * indent, middle, linkY, tieY: top + (row.link ? LINK_ROW : 0) + 13 };
  });
  const height = y + 4 + (hidden ? 20 : 0);
  const wrap = (fields, status, ...children) => (fields || []).reduceRight((inner, field) => part(field, inner), h('g', { class: `net-item net-item--${status || 'info'}` }, ...children));
  const parts = rows.map((row, index) => {
    const { x, middle, linkY, tieY } = places[index];
    const text = x + size / 2 + 8;
    const room = width - text - 4;
    const { node, link } = row;
    const mark = MARKS[node.status || 'info'];
    const markX = width - 10;
    const nameRoom = room - (mark ? 24 : 0);
    const name = fitText(node.name, node.text ? Math.max(nameRoom * 0.45, nameRoom - textWidth(node.text, SMALL) - 12) : nameRoom, 13, true);
    const nameWidth = textWidth(name, 13, true);
    const detail = node.text ? fitText(node.text, nameRoom - nameWidth - 12, SMALL) : '';
    const parent = row.parent >= 0 ? places[row.parent] : null;
    return h('g', {},
      h('title', {}, rowWords(row)),
      parent && link ? wrap(link.fields, link.status,
        line(parent.x, parent.middle + size * 0.42, parent.x, middle, 'net-line'), line(parent.x, middle, x - size / 2, middle, 'net-line'),
        link.text ? label(text, linkY, fitText(`${MARKS[link.status || 'info'] && link.status !== 'pass' ? `${MARKS[link.status || 'info']} ` : ''}${link.text}`, room, SMALL), { size: SMALL, className: 'sk-text--muted', title: link.text }) : null) : null,
      row.ties.length ? label(text, tieY, fitText(`Also ${row.ties.join(', ')}`, room, SMALL), { size: SMALL, className: 'sk-text--muted' }) : null,
      wrap(node.fields, node.status,
        node.kind ? symbol(node.kind, x, middle, size) : circle(x, middle, size * 0.3, 'net-dot'),
        label(text, middle + 4.5, name, { bold: true, title: node.name }),
        detail ? label(text + nameWidth + 12, middle + 4.5, detail, { size: SMALL }) : null,
        mark ? h('g', {}, circle(markX - 1, middle, 9, 'net-mark'), label(markX - 1, middle + 4.5, mark, { anchor: 'middle', size: SMALL, bold: true, className: 'net-mark__text' })) : null));
  });
  return {
    height, description: rows.map(rowWords).join('. ').slice(0, 2000),
    parts: [...parts, hidden ? label(4, height - 8, `${hidden} more ${hidden === 1 ? 'bus is' : 'buses are'} not drawn. All are in the table.`, { size: SMALL, className: 'sk-text--muted' }) : null],
  };
}

/** @param {NetworkPicture} picture @param {{ width: number }} size */
export function networkPictureNode(picture, { width }) {
  const { height, description, parts } = networkPictureParts(picture, { width });
  return drawing({ width, height, title: picture.title, className: 'net-picture', description }, ...parts);
}

/** Draws it in `host`, again when the width changes. @param {any} host @param {NetworkPicture} picture */
export function mountNetworkPicture(host, picture) {
  if (!host) return null;
  return drawAtWidth(host, width => { host.innerHTML = toMarkup(networkPictureNode(picture, { width })); }, { min: 280, max: 760 });
}
