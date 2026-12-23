/**
 * A line of harmonic orders with the orders that the loads make, a band around each where a resonance would do harm,
 * and the resonance itself as a pointer: how far is the bank from trouble?
 */
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { drawAtWidth, drawing, escapeXml, h, label, line, placeLabel, polygon, rect, textBox, textWidth, toMarkup } from '../components/svgKit.mjs';

export const orderName = order => `${order}${{ 1: 'st', 2: 'nd', 3: 'rd' }[order % 100 > 10 && order % 100 < 14 ? 0 : order % 10] || 'th'}`;

/** Orders past this are not drawn one by one: a scale to 50 is read by eye, one to 7,000 is not and stops the page. */
const FARTHEST_ORDER = 60;

/**
 * @param {{ width: number, title: string, present: number[], resonances: Array<{ order: number, status: string, name?: string }>, danger: number, caution?: number, to?: number }} options
 *   `present` are the orders the loads make, `danger` and `caution` how near to one is too near and near
 */
export function orderScaleNode({ width, title, present, resonances, danger, caution = 0, to }) {
  // A resonance far beyond the orders that loads make stands at the right end, with its order in words.
  const last = to ?? Math.max(13, ...present, ...resonances.map(item => Math.min(FARTHEST_ORDER, item.order))) + 1;
  const [left, right, axis] = [16, width - 16, 78];
  const at = order => left + ((Math.min(last, Math.max(1, order)) - 1) / (last - 1)) * (right - left);
  // The danger band is taller, so the two can be told apart without color.
  const band = (order, reach, status) => h('g', { class: `viz-bar--${status}` }, rect(at(order - reach), axis - (status === 'fail' ? 28 : 13), at(order + reach) - at(order - reach), status === 'fail' ? 28 : 13, 'ck-band'));
  const taken = [];
  const frame = { x: 0, y: 0, width, height: 140 };
  const number = order => label(at(order), axis + 20, String(order), { anchor: 'middle', bold: present.includes(order) });
  // The orders that count are always named, the others where there is room.
  const room = textWidth('25') + 8;
  const named = [...present];
  for (let order = 1; order <= last; order += 2) if (named.every(other => Math.abs(at(other) - at(order)) >= room)) named.push(order);
  named.forEach(order => taken.push(textBox(at(order), axis + 20, String(order), 'middle')));
  const pointers = [...resonances].sort((a, b) => a.order - b.order).map(({ order, status, name = 'Resonance' }) => {
    const x = at(order);
    const text = `${name} ${tidyNumber(order, 1)}`;
    const places = [34, 16].flatMap(y => [{ x, y, anchor: 'middle' }, { x: 4, y }, { x: width - 4, y, anchor: 'end' }].filter(place => Math.abs(place.x - x) < 90 || place.anchor === 'middle'));
    return h('g', { class: `viz-bar--${status}` },
      line(x, 40, x, axis, 'sk-line'), polygon([[x, axis], [x - 6, axis - 12], [x + 6, axis - 12]], 'sk-ink'),
      placeLabel(text, places, taken, frame, { bold: true }));
  });
  const names = present.map(orderName);
  return drawing({
    width, height: 124, title,
    description: `${resonances.map(item => `${item.name || 'Resonance'} at order ${tidyNumber(item.order, 1)}`).join(', ') || 'No resonance'}. ${names.length ? `Orders that are present: ${names.join(', ')}` : 'No order is ticked'}`,
  },
  caution ? present.map(order => band(order, caution, 'warn')) : null,
  present.map(order => band(order, danger, 'fail')),
  line(left, axis, right, axis, 'sk-line'),
  Array.from({ length: Math.floor(last) }, (_, index) => line(at(index + 1), axis, at(index + 1), axis + (present.includes(index + 1) ? 7 : 4), present.includes(index + 1) ? 'sk-line' : 'sk-thin')),
  named.map(number),
  label(width / 2, axis + 40, 'Harmonic order', { anchor: 'middle', className: 'sk-text--muted' }),
  pointers);
}

/** The scale with its title and a line that says what the bands mean. `resonances` and the rest are as for orderScaleNode(). */
export function mountOrderScale(host, options) {
  const reach = `Tall bands: within ${options.danger} of an order that is present, danger.${options.caution ? ` Low bands: within ${options.caution}, caution.` : ''}`;
  host.innerHTML = `<figure class="viz-figure"><figcaption><h3 class="study-chart__title">${escapeXml(options.title)}</h3></figcaption><div class="viz-figure__plot"></div><p class="field-hint">${escapeXml(options.present.length ? reach : 'No harmonic order is ticked, so there is nothing to compare with.')}</p></figure>`;
  const plot = host.querySelector('.viz-figure__plot');
  return drawAtWidth(plot, width => { plot.innerHTML = toMarkup(orderScaleNode({ ...options, width })); }, { max: 760 });
}
