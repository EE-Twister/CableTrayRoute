/** The voltage ladder: what the arrester lets through, the surge, what is needed and the standard level, on one scale. */
import { atmosphericCorrectionFactor, getStandardLevels, safetyFactorFor, voltageAtEquipment } from '../../analysis/insulationCoordination.mjs';
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { dimension, part } from '../components/sketchParts.mjs';
import { h, label, line, rect } from '../components/svgKit.mjs';

/** A check that is switched off needs none of its values. */
const only = (/** @type {string} */ check, /** @type {any} */ field) => ({ ...field, get optional() { return globalThis.document?.getElementById(`${check}-enabled`)?.checked === false; } });

export const title = 'Voltage ladder: how far the insulation stands above the surge';
export const fields = {
  um: { input: '#um-select', label: 'Highest voltage for equipment' },
  altitude: { input: '#altitude-m', label: 'Site altitude', unit: 'm' },
  insulation: { input: '#insulation-type', label: 'Kind of insulation' },
  li: { input: '#li-enabled', label: 'Lightning impulse' },
  liSurge: only('li', { input: '#li-urp', label: 'Lightning surge at the equipment', unit: 'kV' }),
  liArrester: only('li', { input: '#li-ures', label: 'Arrester lightning residual voltage', unit: 'kV' }),
  liDistance: only('li', { input: '#li-distance', label: 'Distance from arrester to equipment', unit: 'm' }),
  liSteepness: only('li', { input: '#li-steepness', label: 'Steepness of the lightning surge', unit: 'kV/µs' }),
  si: { input: '#si-enabled', label: 'Switching impulse' },
  siSurge: only('si', { input: '#si-urp', label: 'Switching surge at the equipment', unit: 'kV' }),
  siArrester: only('si', { input: '#si-ures', label: 'Arrester switching residual voltage', unit: 'kV' }),
};

const HEIGHT = 226;
const GAP = 18;

/** Moves labels apart that would stand on each other, from the bottom up, and keeps them inside the column. */
function spread(rungs, low, high) {
  const sorted = [...rungs].sort((a, b) => b.y - a.y);
  sorted.forEach((rung, index) => { rung.textY = Math.min(low, index ? Math.min(rung.y, sorted[index - 1].textY - GAP) : rung.y); });
  for (let index = sorted.length - 1; index >= 0; index -= 1) sorted[index].textY = Math.max(sorted[index].textY, index === sorted.length - 1 ? high : sorted[index + 1].textY + GAP);
  return rungs;
}

/** One ladder. `field` is the key of the surge and the arrester among the inputs. */
function ladder({ name, x, y, width, surge, arrester, surgeField, arresterField, levels, factor, notHeld, distance, steepness }) {
  // A lightning surge rises on the way from the arrester to the equipment. A switching surge doesn't, so it has no distance.
  const reaches = !distance ? null : [arrester, distance, steepness].every(value => value.number > 0) ? voltageAtEquipment(arrester.number, steepness.number, distance.number) : NaN;
  const needed = surge.number > 0 ? Math.max(surge.number, reaches || 0) * factor : null;
  const chosen = needed === null ? null : levels.find(level => level >= needed) ?? null;
  const known = [surge.number, arrester.number, reaches, needed, ...levels].filter(value => value > 0);
  const top = Math.max(...known, 1) * 1.04;
  // The ladder starts above zero, or the rungs that matter would stand on each other. A break in the rail says so.
  const start = Math.min(...known, top) * 0.8;
  const [bottom, high] = [y + HEIGHT - 26, y + 50];
  const at = value => bottom - ((Math.max(start, Math.min(top, value)) - start) / (top - start || 1)) * (bottom - high);
  const rail = x + 74;
  const end = rail + 46;
  const text = value => tidyNumber(value, value < 100 ? 1 : 0);
  const rungs = [
    arrester.number > 0 ? { y: at(arrester.number), text: `Arrester ${text(arrester.number)} kV`, field: arresterField, className: 'sk-force-line' } : null,
    reaches > 0 ? { y: at(reaches), text: `At equipment ${text(reaches)} kV`, field: 'liDistance', className: 'sk-force-line' } : null,
    surge.number > 0 ? { y: at(surge.number), text: `Surge ${text(surge.number)} kV`, field: surgeField, className: 'sk-force-line' } : null,
    needed ? { y: at(needed), text: `Needed ${text(needed)} kV`, className: 'sk-thin' } : null,
    chosen ? { y: at(chosen), text: `Level ${text(chosen)} kV`, className: 'sk-line', bold: true } : null,
  ].filter(Boolean);
  const missing = [[arrester, arresterField, 'Arrester ? kV'], [surge, surgeField, 'Surge ? kV'], [{ number: reaches ?? 1 }, distance?.number > 0 ? 'liSteepness' : 'liDistance', 'At equipment ? kV']].filter(([value]) => !(value.number > 0)).map(([, field, words]) => ({ y: bottom, text: words, field, className: '' }));
  spread([...rungs, ...missing], bottom + 4, high);
  // The margin counts at the equipment. Until that voltage is known none is drawn.
  const base = reaches ?? arrester.number;
  const margin = chosen && base > 0 ? (chosen / base - 1) * 100 : null;
  return {
    words: `${name}: ${[...rungs, ...missing].map(rung => rung.text).join(', ')}${margin === null ? '' : `, margin ${tidyNumber(margin, 0)}%`}${needed && !chosen ? (notHeld ? ', the standard levels at this voltage are not held here' : ', no standard level is high enough') : ''}`,
    parts: [
      label(x, y + 14, name, { bold: true }),
      needed && !chosen ? label(x, y + 30, levels.length ? 'No standard level is this high' : notHeld ? 'Standard levels not held here' : 'No standard level at this voltage', { className: 'sk-text--muted' }) : null,
      line(rail, bottom + 8, rail, high - 6, 'sk-line'), line(end, bottom + 8, end, high - 6, 'sk-line'),
      [rail, end].map(side => line(side - 4, bottom + 12, side + 4, bottom + 6, 'sk-thin')),
      levels.filter(level => level !== chosen).map(level => line(rail - 4, at(level), rail + 4, at(level), 'sk-thin')),
      rungs.map(rung => {
        const nodes = [
          line(rail, rung.y, end, rung.y, rung.className),
          line(end, rung.y, end + 14, rung.textY, 'sk-dim-line'),
          label(end + 18, rung.textY + 4, rung.text, { bold: rung.bold }),
        ];
        return rung.field ? part(rung.field, nodes) : h('g', {}, nodes);
      }),
      missing.map(rung => part(rung.field, rect(end + 14, rung.textY - 9, Math.min(110, width - 140), 18, 'sk-hollow sk-no-edge'), label(end + 18, rung.textY + 4, rung.text))),
      margin !== null && margin > 0 ? dimension({ x1: rail, y1: at(base), x2: rail, y2: at(chosen), offset: -14, text: `${tidyNumber(margin, 0)}%` }) : null,
    ],
  };
}

export function draw(values, { width }) {
  const row = values.um.number > 0 ? getStandardLevels(values.um.number) : null;
  const factor = safetyFactorFor(values.insulation.value) * atmosphericCorrectionFactor(Math.max(0, values.altitude.num(0)), 1);
  const wanted = [
    values.li.value && { name: 'Lightning', surge: values.liSurge, arrester: values.liArrester, surgeField: 'liSurge', arresterField: 'liArrester', distance: values.liDistance, steepness: values.liSteepness, levels: row?.liwv || [] },
    values.si.value && { name: 'Switching', surge: values.siSurge, arrester: values.siArrester, surgeField: 'siSurge', arresterField: 'siArrester', levels: row?.siwv || [] },
  ].filter(Boolean);
  if (!wanted.length) return { height: 60, description: 'No impulse check is switched on', parts: [label(width / 2, 34, 'Switch on a lightning or switching check', { anchor: 'middle' })] };
  const across = width >= 540 && wanted.length > 1;
  const column = across ? width / wanted.length : width;
  const ladders = wanted.map((item, index) => ladder({ ...item, factor, notHeld: row?.levelsNotHeld, width: column, x: across ? index * column + 6 : 6, y: across ? 0 : index * HEIGHT }));
  return {
    height: HEIGHT * (across ? 1 : wanted.length) + 4,
    description: `${ladders.map(item => item.words).join('. ')}. Needed is the surge times ${tidyNumber(factor, 3)} for safety and altitude`,
    parts: ladders.map(item => item.parts),
  };
}
