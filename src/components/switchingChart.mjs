// @ts-check
/** The devices of a switching procedure step by step: open, closed or grounded, and what the drawing still connects to a source. */
import { changingEquipment } from '../../analysis/switchingStates.mjs';
import { circle, drawing, fitText, h, label, line, rect } from './svgKit.mjs';
import { earth } from './sketchParts.mjs';

/** @typedef {ReturnType<typeof import('../../analysis/switchingStates.mjs').switchingStates>} SwitchingResult */

const SMALL = 12;
const ROW = 34;
const HEAD = 44;
const COLUMN = 38;
const MOST_ROWS = 10;

const NAMES = 130;
/** The narrowest the chart can be read. A longer procedure scrolls. @param {SwitchingResult} result */
export const narrowestChart = result => Math.max(280, NAMES + (result.steps.length + 1) * COLUMN + 8);

/** A blade between two contacts, lying in line when closed. @param {number} x @param {number} y @param {string} state */
function blade(x, y, state) {
  const contacts = [line(x - 14, y, x - 6, y, 'sk-line'), line(x + 6, y, x + 14, y, 'sk-line'), circle(x - 6, y, 2.5, 'sk-ink'), circle(x + 6, y, 2.5, 'sk-ink')];
  if (state === 'unknown') return h('g', {}, contacts, label(x, y - 5, '?', { anchor: 'middle', size: SMALL, bold: true }));
  return h('g', { class: `sw-blade sw-blade--${state}` }, contacts, state === 'closed' ? line(x - 6, y, x + 6, y, 'sk-rail') : line(x - 6, y, x + 4, y - 9, 'sk-rail'));
}

/** @param {SwitchingResult} result @param {{ width: number }} size at least narrowestChart() */
export function switchingChartNode(result, { width }) {
  const left = NAMES;
  const count = result.steps.length + 1;
  const column = Math.max(COLUMN, Math.min(90, (width - left - 8) / count));
  const x = index => left + column * (index + 0.5);
  const equipment = changingEquipment(result).slice(0, MOST_ROWS);
  const devices = result.devices.slice(0, MOST_ROWS);
  const top = HEAD;
  const second = top + devices.length * ROW + (equipment.length ? 26 : 0);
  const height = second + equipment.length * ROW + 6;
  const names = { open: 'open', closed: 'closed', unknown: 'as found' };
  const spoken = devices.map(row => `${row.label}: ${row.states.map((state, index) => `${index ? `step ${index}` : 'start'} ${names[state]}`).join(', ')}`).join('. ');
  return drawing({ width, height, title: 'State of each device after each step', description: spoken, className: 'sw-chart' },
    result.steps.map((step, index) => (index % 2 ? null : rect(x(index + 1) - column / 2, 24, column, height - 26, 'sw-band'))),
    Array.from({ length: count }, (_, index) => label(x(index), 18, index ? String(index) : 'Start', { anchor: 'middle', size: SMALL, bold: true })),
    label(0, 18, 'After step', { size: SMALL }),
    devices.map((row, place) => {
      const y = top + place * ROW + ROW / 2 - 4;
      return h('g', {}, label(0, y + 4, fitText(row.label, left - 8, SMALL, true), { size: SMALL, bold: true, title: row.label }),
        row.states.map((state, index) => h('g', {},
          h('title', {}, `${row.label}, ${index ? `after step ${index}` : 'before the first step'}: ${names[state]}${row.groundedAt.includes(index) ? ', grounded' : ''}`),
          blade(x(index), y, state),
          index && row.changedAt.includes(index) ? circle(x(index), y - 2, 16, 'sw-changed') : null,
          row.groundedAt.includes(index) ? earth(x(index) + 13, y + 1, 12) : null)));
    }),
    equipment.length ? label(0, second - 8, 'Connected to a source in the drawing', { size: SMALL, className: 'sk-text--muted' }) : null,
    equipment.map((row, place) => {
      const y = second + place * ROW + ROW / 2;
      return h('g', {}, label(0, y + 4, fitText(row.label, left - 8, SMALL, true), { size: SMALL, bold: true, title: row.label }),
        row.fed.map((fed, index) => h('g', {}, h('title', {}, `${row.label}, ${index ? `after step ${index}` : 'before the first step'}: ${fed ? 'connected to a source' : 'no path from a source'}`),
          fed ? rect(x(index) - 13, y - 9, 26, 18, 'sw-fed') : rect(x(index) - 13, y - 9, 26, 18, 'sw-cut'),
          label(x(index), y + 4, fed ? 'Yes' : 'No', { anchor: 'middle', size: SMALL, bold: fed }))));
    }));
}
