/** What the Cable Thermal Environment page draws: the installations side by side, and their ratings against the load. */
import { withUnit } from '../../analysis/answerModel.mjs';
import { loadCheck } from '../../analysis/answers/thermalEnvAnswer.mjs';
import { groundLine, ground, dimension, part, traySection, conductorRow } from '../components/sketchParts.mjs';
import { circle, label, rect } from '../components/svgKit.mjs';
import { cableGroup, clamp } from './cablePlace.mjs';

const CELLS = [['tray', 'Tray'], ['conduit', 'Conduit'], ['duct', 'Duct bank'], ['burial', 'Direct burial']];

export const thermalEnvSketch = {
  title: 'The installations that are compared',
  fields: {
    tray: { input: '#ct-inst-tray', label: 'Cable tray' },
    conduit: { input: '#ct-inst-conduit', label: 'Conduit' },
    duct: { input: '#ct-inst-duct', label: 'Duct bank' },
    burial: { input: '#ct-inst-burial', label: 'Direct burial' },
    count: { input: '#ct-ncables', label: 'Number of cables in the group' },
    arrangement: { input: '#ct-arrangement', label: 'Group arrangement', choice: true },
    cores: { input: '#ct-cores', label: 'Number of cores' },
    depth: { input: '#ct-burial-depth', label: 'Burial depth', unit: 'mm' },
    air: { input: '#ct-ambient-air', label: 'Air temperature', unit: '°C' },
    soil: { input: '#ct-ambient-soil', label: 'Soil temperature', unit: '°C' },
    ducts: { input: '#ct-duct-count', label: 'Circuits in the duct bank' },
  },
  draw(values, { width }) {
    const { count, arrangement, cores, depth, air, soil, ducts } = values;
    const chosen = CELLS.filter(([key]) => values[key].value === true || values[key].value === 'yes');
    const columns = width >= 520 ? Math.max(1, chosen.length) : Math.min(2, Math.max(1, chosen.length));
    const [cell, high] = [width / columns, 150];
    const picture = ([key, name], index) => {
      const x = (index % columns) * cell + 6;
      const y = Math.floor(index / columns) * (high + 14) + 24;
      const room = cell - 12;
      const middle = x + room / 2 + (key === 'tray' ? 0 : 22);
      const deep = y + 72;
      const heading = part(key, label(x, y - 8, name, { bold: true }));
      if (key === 'tray') {
        return [heading, traySection({ x: x + 10, y: y + 44, width: room - 20, depth: 40 }), cableGroup({ cx: middle, cy: y + 70, room: room - 40, count: count.num(1), arrangement: arrangement.value, cores: cores.num(3) }),
          part('air', label(x + room / 2, y + 112, `Air ${air.text}`, { anchor: 'middle' }))];
      }
      const inSoil = key === 'duct' ? part('ducts', ductBank(middle, deep, ducts.num(6), cores.num(3)))
        : cableGroup({ cx: middle, cy: deep, room: room - 62, count: count.num(1), arrangement: arrangement.value, cores: cores.num(3), conduit: key === 'conduit' });
      return [heading, ground({ x, y, width: room, height: 122 }), groundLine({ x1: x, x2: x + room, y }),
        // The depth is the same for all, so only the first one names it.
        chosen.find(([other]) => other !== 'tray')?.[0] === key ? dimension({ field: 'depth', x1: x + 20, y1: y, x2: x + 20, y2: deep, offset: -10, text: depth.text, side: 'right' }) : null,
        inSoil, part('soil', label(x + room - 4, y + 22, `Soil ${soil.text}`, { anchor: 'end', halo: true }))];
    };
    const rows = Math.max(1, Math.ceil(chosen.length / columns));
    return {
      height: rows * (high + 14) - 4,
      description: chosen.length ? `Compared: ${chosen.map(([, name]) => name.toLowerCase()).join(', ')}, with ${count.text} in the group` : 'No installation is ticked',
      parts: chosen.length ? chosen.map(picture) : label(6, 30, 'Tick an installation to compare.'),
    };
  },
};

/** The ducts of a bank in at most three columns and three rows. */
function ductBank(cx, cy, circuits, cores) {
  const shown = Math.round(clamp(circuits, 1, 9));
  const columns = shown > 4 ? 3 : Math.min(2, shown);
  const rows = Math.ceil(shown / columns);
  const step = 19;
  return [
    rect(cx - (columns * step) / 2 - 4, cy - (rows * step) / 2 - 4, columns * step + 8, rows * step + 8, 'sk-metal'),
    Array.from({ length: shown }, (_, index) => {
      const [x, y] = [cx + ((index % columns) - (columns - 1) / 2) * step, cy + (Math.floor(index / columns) - (rows - 1) / 2) * step];
      return [circle(x, y, 8, 'sk-body'), conductorRow({ cx: x, cy: y, r: 5, count: 1, conductors: cores })];
    }),
  ];
}

/** Ratings side by side with the load across them. @param {any} study @returns {import('../components/chartKit.mjs').BarsModel | null} */
export function ratingChart(study) {
  const { cases, load, planned } = loadCheck(study);
  if (!cases.length) return null;
  return {
    type: 'bars', title: 'What the cable can carry in each installation', unit: 'A', digits: load && cases.some(item => item.rating !== null && !item.carries && Math.round(item.rating) >= Math.round(load)) ? 1 : 0, series: ['Rating'],
    groups: cases.map(item => ({ label: item.label, values: [item.rating], governs: item.key === planned, note: item.rating === null ? item.reason : load ? (item.carries ? 'carries the load' : 'too small') : item.limit })),
    limits: load ? [{ value: load, label: `Load ${withUnit(load, 'A')}` }] : [],
  };
}

/** The conductor over the day. @param {any} study @returns {import('../components/chartKit.mjs').LineModel | null} */
export function dayChart(study) {
  const day = study?.loadProfile;
  const points = (day?.timeline || []).map((point, index) => [Number(point?.hour ?? index), Number(point?.tempC)]).filter(point => point.every(Number.isFinite));
  if (points.length < 2 || !Number.isFinite(Number(day.thetaMax))) return null;
  return {
    type: 'line', title: 'Conductor temperature over the day',
    description: `The hottest is ${withUnit(Number(day.maxTempC), '°C', 1)} at hour ${day.hottestHour}.`,
    x: { label: 'Hour of the day', min: 0, max: 24 }, y: { label: 'Conductor', unit: '°C' },
    series: [{ name: 'Conductor', points }],
    limits: [{ value: Number(day.thetaMax), label: `Insulation allows ${withUnit(Number(day.thetaMax), '°C')}` }],
    marker: { x: Number(day.hottestHour) || 0 },
  };
}
