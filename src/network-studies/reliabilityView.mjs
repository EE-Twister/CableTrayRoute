// @ts-check
/** What the Reliability page draws: which equipment costs the most hours, which load loses the most, and a typed chain. */
import { countOf, tidyNumber } from '../../analysis/answerModel.mjs';
import { outageCauses } from '../../analysis/answers/reliabilityAnswer.mjs';
import { barChartHtml } from '../components/resultViz.mjs';
import { drawing, h, label, line, rect, wrapText } from '../components/svgKit.mjs';

const MOST_BARS = 10;
const SMALL = 12;

/** Hours a year in a few digits. A small share keeps two that count. @param {number} hours */
export const hoursText = hours => `${hours >= 100 ? tidyNumber(hours, 0) : hours >= 0.095 ? tidyNumber(hours, 2) : Number(hours.toPrecision(2))} h a year`;

/** @param {any} result @param {(id: string) => string} [nameOf] */
export function causeBars(result, nameOf) {
  const causes = outageCauses(result, nameOf).filter(cause => cause.hours > 0);
  if (!causes.length) return '';
  const total = causes.reduce((sum, cause) => sum + cause.hours, 0);
  const shown = causes.slice(0, MOST_BARS);
  const rest = causes.slice(MOST_BARS);
  return barChartHtml([
    ...shown.map(cause => ({ label: cause.name, value: cause.hours, valueLabel: hoursText(cause.hours), note: `${tidyNumber((cause.hours / total) * 100, 0)}% of the outage. Cuts off ${cause.loads.length > 3 ? countOf(cause.loads.length, 'loads') : cause.loads.join(', ')}` })),
    ...(rest.length ? [{ label: `${rest.length} more`, value: rest.reduce((sum, cause) => sum + cause.hours, 0), valueLabel: hoursText(rest.reduce((sum, cause) => sum + cause.hours, 0)) }] : []),
  ], { unit: 'h a year', ariaLabel: 'Hours of outage a year by the equipment that fails' });
}

/** @param {any} result */
export function loadBars(result) {
  const points = [...(result.servicePoints || [])].filter(point => Number.isFinite(point.expectedOutageHours)).sort((a, b) => b.expectedOutageHours - a.expectedOutageHours);
  if (points.length < 2) return '';
  return barChartHtml(points.slice(0, MOST_BARS * 2).map(point => ({
    label: `${point.label}${point.critical ? ' (critical)' : ''}`, value: point.expectedOutageHours, valueLabel: hoursText(point.expectedOutageHours),
    note: point.kw > 0 ? `${tidyNumber(point.kw, 1)} kW, ${tidyNumber(point.eensKwh, 0)} kWh a year not supplied` : 'No kW in the Load List',
  })), { unit: 'h a year', ariaLabel: 'Hours without power a year by load' });
}

/** @typedef {{ name: string, beside: boolean, mtbf: number | string | null, mttr: number | string | null }} ChainRow `beside` puts a row in parallel with the one above */

/** Rows as steps from the supply to the load. The items of one step stand side by side. @template {{ beside: boolean }} T @param {T[]} rows @returns {T[][]} */
export function chainSteps(rows) {
  /** @type {any[][]} */
  const steps = [];
  rows.forEach(row => { if (row.beside && steps.length) steps[steps.length - 1].push(row); else steps.push([row]); });
  return steps;
}

/**
 * A typed chain as the components that the study reads. The first step is the supply.
 * @param {ChainRow[]} rows @param {{ name: string, kw: number }} load
 */
export function chainNetwork(rows, load) {
  const steps = chainSteps(rows.map((row, index) => ({ ...row, id: `typed-${index + 1}` })));
  const components = steps.flatMap((step, index) => step.map(row => ({
    id: row.id, tag: row.name, type: index === 0 ? 'utility_source' : 'equipment', mtbf: Number(row.mtbf), mttr: Number(row.mttr),
    connections: (steps[index + 1] || [{ id: 'typed-load-end' }]).map(next => ({ target: next.id })),
  })));
  // The end of the chain is a joint, which never fails, so the last step can have two items side by side.
  return { components: [...components, { id: 'typed-load-end', type: 'splice', tag: '', connections: [] }], loads: [{ id: 'typed-load', tag: load.name, busId: 'typed-load-end', kw: load.kw }] };
}

/** The typed chain from the supply at the top to the load at the foot. @param {ChainRow[]} rows @param {{ name: string, kw: number }} load @param {{ width: number }} size */
export function drawChain(rows, load, { width }) {
  const steps = chainSteps(rows);
  const across = Math.min(width, 520);
  const middle = across / 2;
  /** @type {any[]} */
  const parts = [];
  let y = 4;
  const box = (x, wide, name, detail, className) => {
    const lines = wrapText(name || '?', wide - 12, SMALL, 2);
    return [rect(x, y, wide, 50, className, { rx: 5 }), lines.map((text, index) => label(x + wide / 2, (detail || lines.length > 1 ? y + 17 : y + 30) + index * 14, text, { anchor: 'middle', size: SMALL, bold: true })), detail && lines.length < 2 ? label(x + wide / 2, y + 36, detail, { anchor: 'middle', size: SMALL, className: 'sk-text--muted' }) : null];
  };
  steps.forEach((step, index) => {
    const wide = Math.min(190, (across - (step.length - 1) * 10) / step.length);
    const left = middle - (step.length * wide + (step.length - 1) * 10) / 2;
    const centers = step.map((_, place) => left + place * (wide + 10) + wide / 2);
    if (index) parts.push(line(middle, y - 22, middle, y - 11));
    if (step.length > 1) { if (index) parts.push(line(centers[0], y - 11, centers[centers.length - 1], y - 11)); parts.push(line(centers[0], y + 61, centers[centers.length - 1], y + 61)); }
    centers.forEach((center, place) => {
      const row = step[place];
      const known = Number(row.mtbf) > 0 && String(row.mttr ?? '').trim() !== '';
      if (index) parts.push(line(center, y - 11, center, y));
      parts.push(line(center, y + 50, center, y + 61), box(left + place * (wide + 10), wide, row.name, known ? `down ${hoursText((8760 * Number(row.mttr)) / (Number(row.mtbf) + Number(row.mttr)))}` : 'no data yet', known ? 'sk-body' : 'sk-hollow'));
    });
    y += 72;
  });
  parts.push(line(middle, y - 22, middle, y));
  parts.push(box(middle - 80, 160, load.name, load.kw > 0 ? `${tidyNumber(load.kw, 1)} kW` : '', 'sk-load'));
  const words = steps.map(step => step.map(row => row.name || 'unnamed').join(' beside ')).join(', then ');
  return drawing({ width: across, height: y + 56, title: 'From the supply to the load', description: words }, h('g', {}, ...parts));
}
