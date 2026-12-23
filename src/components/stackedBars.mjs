// @ts-check
/**
 * Bars made of parts, one bar for each row: demand by source split by load type, a reel split into its cuts, the
 * height of an MCC section. The numbers stand in the row, so the bar is only a picture of them.
 *
 *   stackedBarsHtml([{ label: 'MCC-102', parts: [{ name: 'Motor', value: 96 }], limit: 200, valueText: '96 kVA' }], { label: 'Demand by source' })
 */
import { escapeText, statusBadgeHtml } from './resultViz.mjs';

/** @typedef {{ name: string, value: number, text?: string, tone?: 'rest' | 'bad' }} BarPart `tone` is for a part that is no series: what is left over, or lost */
/** @typedef {{ label: string, href?: string, parts: BarPart[], limit?: number | null, limitText?: string, valueText: string, note?: string, status?: 'pass' | 'warn' | 'fail' | 'na', statusText?: string }} StackedRow */

const MOST_SERIES = 5;

/** The named series in the order of their totals; from the sixth on they are one "Other". @param {StackedRow[]} rows */
function seriesOf(rows) {
  const totals = new Map();
  rows.forEach(row => row.parts.filter(part => !part.tone).forEach(part => totals.set(part.name, (totals.get(part.name) || 0) + part.value)));
  const names = [...totals].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return names.length > MOST_SERIES ? { shown: names.slice(0, MOST_SERIES - 1), other: true } : { shown: names, other: false };
}

/**
 * @param {StackedRow[]} rows
 * @param {{ label: string, max?: number | null, partText?: boolean, legend?: boolean }} options `label` names the picture; `max` fixes the scale, else the
 *   longest bar or limit does; `partText` writes each part's text in it; `legend: false` when each part is named in the bar
 */
export function stackedBarsHtml(rows, { label, max = null, partText = false, legend = true }) {
  if (!rows.length) return '';
  const { shown, other } = seriesOf(rows);
  const scale = Math.max(max || 0, ...rows.map(row => Math.max(row.limit || 0, row.parts.reduce((sum, part) => sum + part.value, 0)))) || 1;
  /** @param {BarPart} part */
  const tone = part => (part.tone ? `stack-part--${part.tone}` : !legend ? 'stack-part--1' : `stack-part--${shown.includes(part.name) ? shown.indexOf(part.name) + 1 : 6}`);
  const bars = rows.map(row => {
    const parts = [...row.parts].filter(part => part.value > 0);
    const sorted = legend ? parts.sort((a, b) => (a.tone ? 1 : 0) - (b.tone ? 1 : 0) || shown.indexOf(a.name) - shown.indexOf(b.name)) : parts;
    const words = parts.map(part => `${part.name} ${part.text ?? part.value}`).join(', ');
    return `<li class="stack-row">
      <span class="stack-row__label">${row.href ? `<a href="${escapeText(row.href)}">${escapeText(row.label)}</a>` : escapeText(row.label)}</span>
      <span class="stack-row__track" role="img" aria-label="${escapeText(words || 'nothing')}">${sorted.map(part => {
    const width = (part.value / scale) * 100;
    return `<span class="stack-part ${tone(part)}" style="width:${width.toFixed(2)}%" title="${escapeText(`${part.name}: ${part.text ?? part.value}`)}">${partText && width > 7 ? `<span>${escapeText(part.text ?? part.name)}</span>` : ''}</span>`;
  }).join('')}${row.limit ? `<span class="stack-row__limit" style="left:${Math.min(100, (row.limit / scale) * 100).toFixed(2)}%" title="${escapeText(row.limitText || `Limit ${row.limit}`)}"></span>` : ''}</span>
      <span class="stack-row__value">${escapeText(row.valueText)}</span>
      ${row.note || row.status ? `<span class="stack-row__note">${row.status ? `${statusBadgeHtml(row.status, row.statusText)} ` : ''}${escapeText(row.note || '')}</span>` : ''}
    </li>`;
  }).join('');
  const names = legend ? [...shown.map((name, index) => `<li><span class="stack-key stack-part--${index + 1}" aria-hidden="true"></span>${escapeText(name)}</li>`), ...(other ? ['<li><span class="stack-key stack-part--6" aria-hidden="true"></span>Other</li>'] : [])] : [];
  return `<div class="stack-bars">${names.length > 1 ? `<ul class="stack-legend" role="list" aria-label="Colors">${names.join('')}</ul>` : ''}<ul class="stack-rows" role="list" aria-label="${escapeText(label)}">${bars}</ul></div>`;
}
