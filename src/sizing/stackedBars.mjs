// @ts-check
/**
 * Bars made of parts, one under the other: what a total is made of, before and after, or for two designs. Each part has
 * a number that the list below the bars explains, so the colors are never the only way to tell parts apart.
 */
import { withUnit, tidyNumber } from '../../analysis/answerModel.mjs';
import { drawAtWidth, drawing, escapeXml, h, label, line, rect, textWidth, toMarkup, wrapText } from '../components/svgKit.mjs';

const SMALL = 12;
const THICK = 26;
/**
 * @typedef {{
 *   title: string, unit: string, digits?: number, description?: string, parts: string[],
 *   rows: Array<{ label: string, values: number[] }>, limits?: Array<{ value: number, label: string }>,
 *   explain?: (name: string, values: number[]) => string
 * }} StackedModel `explain` words one part in the list below the bars
 */

/** @param {number[]} values */
const sum = values => values.reduce((total, value) => total + value, 0);

/** @param {StackedModel} model @param {{ width: number }} size */
export function stackedNode(model, { width }) {
  const { unit, digits } = model;
  const limits = model.limits || [];
  const totals = model.rows.map(row => sum(row.values));
  const words = totals.map(total => withUnit(total, unit, digits));
  const room = width - 4;
  const top = Math.max(...totals, ...limits.map(limit => limit.value), 1e-9);
  /** @param {number} value */
  const at = value => 2 + (value / top) * (room - 2);
  // The name of a limit stands over its line, inside the picture.
  const names = limits.map((limit, index) => {
    const half = textWidth(limit.label, SMALL) / 2;
    return label(Math.min(width - half - 2, Math.max(half + 2, at(limit.value))), 13 + index * 16, limit.label, { anchor: 'middle', size: SMALL });
  });
  const first = limits.length ? 8 + limits.length * 16 : 0;
  let y = first;
  /** Drawn last, over the line of the limit. @type {any[]} */
  const over = [];
  const bars = model.rows.map((row, index) => {
    const start = y + 20;
    y = start + THICK + 12;
    let done = 0;
    over.push(label(2, start - 6, `${row.label}, ${words[index]}`, { bold: true, halo: true }));
    return h('g', {},
      row.values.map((value, part) => {
        if (!(value > 0)) return null;
        const x = at(done);
        done += value;
        const wide = at(done) - x;
        const number = `${part + 1}`;
        if (wide > textWidth(number, SMALL, true) + 8) over.push(label(x + wide / 2, start + THICK / 2 + 4, number, { anchor: 'middle', size: SMALL, bold: true, halo: true }));
        return h('g', { class: `ck-series ck-series--${part % 4}` },
          h('title', {}, `${row.label}, ${model.parts[part]}: ${withUnit(value, unit, digits)}`),
          rect(x, start, Math.max(1, wide - 1.5), THICK, 'ck-bar'));
      }));
  });
  const barsEnd = y;
  const lines = model.parts.flatMap((name, part) => {
    const values = model.rows.map(row => row.values[part]);
    if (!values.some(value => value > 0)) return [];
    const text = model.explain ? model.explain(name, values) : `${name}: ${values.map(value => withUnit(value, unit, digits)).join(', ')}`;
    const wrapped = wrapText(text, width - 32, SMALL, 3);
    const start = y + 14;
    y += wrapped.length * 16 + 4;
    return [h('g', { class: `ck-series ck-series--${part % 4}` }, rect(3, start - 9, 5, 11, 'ck-bar')), label(12, start, `${part + 1}`, { size: SMALL, bold: true }),
      wrapped.map((item, index) => label(28, start + index * 16, item, { size: SMALL }))];
  });
  return drawing({
    width, height: y + 4, title: model.title, className: 'ck-chart',
    description: model.description || model.rows.map((row, index) => `${row.label} ${words[index]}`).join(', '),
  }, names, bars, limits.map(limit => line(at(limit.value), first - 2, at(limit.value), barsEnd - 6, 'ck-limit')), over, lines);
}

/** @param {any} host @param {StackedModel} model */
export function mountStackedBars(host, model) {
  const { unit, digits, parts, rows } = model;
  host.innerHTML = `<figure class="viz-figure"><figcaption><h3 class="study-chart__title">${escapeXml(model.title)}</h3></figcaption><div class="viz-figure__plot"></div>
    <details class="viz-numbers"><summary>Show the numbers</summary><div class="viz-numbers__box" tabindex="0" role="region" aria-label="${escapeXml(`${model.title}, numbers`)}"><table>
    <thead><tr><th scope="col">Part</th>${rows.map(row => `<th scope="col">${escapeXml(row.label)} (${escapeXml(unit)})</th>`).join('')}</tr></thead>
    <tbody>${parts.map((name, part) => `<tr><td>${escapeXml(name)}</td>${rows.map(row => `<td>${escapeXml(tidyNumber(row.values[part], digits))}</td>`).join('')}</tr>`).join('')}
    <tr><th scope="row">Together</th>${rows.map(row => `<td><strong>${escapeXml(tidyNumber(sum(row.values), digits))}</strong></td>`).join('')}</tr></tbody></table></div></details></figure>`;
  const plot = host.querySelector('.viz-figure__plot');
  return drawAtWidth(plot, width => { plot.innerHTML = toMarkup(stackedNode(model, { width })); });
}
