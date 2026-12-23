// @ts-check
/** The generators of a dispatch, each in the range it can run at, and the demand against all of them together. */
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { mwDigits } from '../../analysis/answers/dispatchAnswer.mjs';
import { drawing, fitText, h, label, line, rect, textWidth } from '../components/svgKit.mjs';

const SMALL = 12;
const ROW = 50;

/**
 * @param {{ units: Array<{ name: string, pmin: number, pmax: number, output?: number | null }>, required: number | null, example?: boolean }} fleet `output` once it was worked out, `example` while nobody has changed the example
 * @param {{ width: number }} size
 */
export function drawFleet({ units, required, example = false }, { width }) {
  const usable = units.filter(unit => unit.pmax > 0 && unit.pmin >= 0 && unit.pmin <= unit.pmax);
  const least = usable.reduce((sum, unit) => sum + unit.pmin, 0);
  const most = usable.reduce((sum, unit) => sum + unit.pmax, 0);
  const scale = Math.max(most, required || 0, 1e-9) * 1.04;
  const digits = mwDigits(most);
  const mw = value => tidyNumber(value, digits);
  const right = width - 6;
  const x = value => 2 + (value / scale) * (right - 2);
  /** @type {any[]} */
  const parts = [];
  const row = (index, name, detail, min, max) => {
    const y = 2 + index * ROW + (index ? 20 : 0);
    const words = fitText(name, Math.max(40, width - textWidth(detail, SMALL) - 16), 13, true);
    parts.push(label(2, y + 12, words, { bold: true, title: name }), label(right, y + 12, detail, { anchor: 'end', size: SMALL, className: 'sk-text--muted' }),
      rect(2, y + 19, right - 2, 18, 'fleet-track', { rx: 2 }), rect(x(min), y + 19, x(max) - x(min), 18, 'fleet-range'));
    return y + 19;
  };
  const given = usable.length > 0 && usable.every(unit => Number.isFinite(unit.output));
  const total = row(0, example ? 'Example, all together' : 'All together', `${mw(least)} to ${mw(most)} MW`, least, most);
  if (given) {
    let from = 0;
    usable.forEach((unit, index) => {
      parts.push(h('g', { class: `ck-series ck-series--${index % 4}` }, rect(x(from), total + 3, x(from + Number(unit.output)) - x(from), 12, 'fleet-output')));
      from += Number(unit.output);
    });
  }
  usable.forEach((unit, index) => {
    const y = row(index + 1, unit.name, given ? `${mw(Number(unit.output))} MW, of ${mw(unit.pmin)} to ${mw(unit.pmax)}` : `${mw(unit.pmin)} to ${mw(unit.pmax)} MW`, unit.pmin, unit.pmax);
    if (given) parts.push(h('g', { class: `ck-series ck-series--${index % 4}` }, rect(2, y + 3, x(Number(unit.output)) - 2, 12, 'fleet-output')));
  });
  const enough = required === null || (required <= most && required >= least);
  if (required !== null) {
    const text = `Demand with losses ${mw(required)} MW`;
    const half = textWidth(text, SMALL, true) / 2;
    const at = x(required);
    parts.push(line(at, total - 3, at, total + 22, enough ? 'fleet-demand' : 'fleet-demand fleet-demand--out'), label(Math.min(width - half - 4, Math.max(half + 2, at)), total + 36, text, { anchor: 'middle', size: SMALL, bold: true }));
  }
  const words = !usable.length ? 'No generator has a range yet' : required === null ? '' : enough ? 'The demand is within what the fleet can give' : required > most ? `The demand is ${mw(required - most)} MW more than the fleet can give` : `The demand is ${mw(least - required)} MW less than the fleet can run at`;
  return drawing({ width, height: 2 + (usable.length + 1) * ROW + 20, title: 'Demand against the generators', description: words }, h('g', {}, ...parts));
}
