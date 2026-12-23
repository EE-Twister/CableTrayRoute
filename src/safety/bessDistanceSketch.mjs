// @ts-check
/**
 * The battery and what stands near it, each at its real distance, with the review distance shaded. The page knows how
 * far away a thing is but not in which direction, so each has a row of its own and all rows share one scale.
 */
import { separationDistance } from '../../analysis/bessHazard.mjs';
import { building, enclosure, part, symbol } from '../components/sketchParts.mjs';
import { fitText, h, label, line, rect, TEXT_SIZE, wrapText } from '../components/svgKit.mjs';

/** @typedef {{ key: string, name: string, type: string }} NearbyThing `key` is the field of its distance */

const TYPES = /** @type {Record<string, string>} */ ({ property_line: 'property line', occupied_building: 'occupied building', ignition_source: 'ignition source' });
const BAND = 36;

/** @param {number} short how much is missing to the review distance @param {(metres: number) => string} measure */
const place = (short, measure) => (Math.abs(short) < 0.005 ? 'right at' : short > 0 ? `${measure(short)} inside` : 'outside');

/** What stands there, with its near side at x. @param {string} type @param {number} x @param {number} floor */
function thing(type, x, floor) {
  if (type === 'occupied_building') return building({ x: x + 4, y: floor, width: 26, height: BAND - 6 });
  if (type === 'ignition_source') return symbol('fault', x + 9, floor - BAND / 2, 26);
  return h('g', {}, line(x, floor - BAND, x, floor, 'sk-line'), [0.2, 0.5, 0.8].map(share => line(x, floor - BAND * share, x + 12, floor - BAND * share - 6, 'sk-thin')));
}

/**
 * @param {{ things: () => NearbyThing[], measure: (metres: number) => string }} options `measure` writes a distance in the chosen unit
 * @returns {import('../components/inputSketch.mjs').SketchDraw}
 */
export const drawBessDistances = ({ things, measure }) => (values, { width }) => {
  const kwh = values.kwh.num(0);
  const entered = things();
  const example = !entered.length;
  const rows = (example ? Object.keys(TYPES).map(type => ({ key: '', name: `${TYPES[type][0].toUpperCase()}${TYPES[type].slice(1)}`, type })) : entered).map(item => {
    const value = values[item.key];
    const distance = value?.state === 'ok' && value.number !== null ? value.number : null;
    return { ...item, distance, review: separationDistance(/** @type {any} */ (item.type), kwh).minDistM };
  });
  const battery = width < 400 ? 44 : 70;
  const from = battery + 8;
  const room = width - from - 40;
  const farthest = Math.max(...rows.map(row => row.review)) * 5;
  const reach = Math.min(farthest, Math.max(...rows.map(row => Math.max(row.distance ?? 0, row.review * 1.4))));
  const scale = room / reach;
  let y = 28;
  const top = y;
  const drawn = rows.map(row => {
    const zone = row.review * scale;
    const far = row.distance !== null && row.distance > reach + 1e-9;
    const short = row.distance === null ? null : row.review - row.distance;
    const words = example ? `Review when closer than ${measure(row.review)}`
      : row.distance === null ? `No distance. Review when closer than ${measure(row.review)}`
        : `${measure(row.distance)} away, ${place(/** @type {number} */ (short), measure)} the review distance of ${measure(row.review)}`;
    const lines = wrapText(words, width - from - 4, TEXT_SIZE, 3);
    const floor = y + 22 + BAND;
    const x = from + Math.min(row.distance ?? 0, reach) * scale;
    const node = h('g', {},
      label(from, y + 13, fitText(example ? row.name : `${row.name || 'No name'}, ${TYPES[row.type]}`, width - from - 4, TEXT_SIZE, true), { bold: true }),
      rect(from, floor - BAND, zone, BAND, 'sk-soft'),
      line(from + zone, floor - BAND - 3, from + zone, floor + 3, 'sk-dim-line'),
      line(from, floor, width - 4, floor, 'sk-thin'),
      row.distance === null ? null : [
        line(from, floor - BAND / 2, Math.max(from, x - 2), floor - BAND / 2, 'sk-dim-line'),
        far ? [line(x - 14, floor - BAND / 2 + 6, x - 8, floor - BAND / 2 - 6, 'sk-line'), line(x - 9, floor - BAND / 2 + 6, x - 3, floor - BAND / 2 - 6, 'sk-line')] : null,
        thing(row.type, x, floor),
      ],
      lines.map((text, index) => label(from, floor + 16 + index * 17, text, { className: example ? 'sk-text--muted' : '' })));
    y = floor + 16 + lines.length * 17 + 4;
    return row.key ? part(row.key, node) : node;
  });
  return {
    height: y,
    description: example ? 'Nothing nearby is entered yet. The shaded bands show the review distances.' : `${rows.length} ${rows.length === 1 ? 'thing' : 'things'} near the battery, at their distances. The shaded bands show the review distances`,
    parts: [
      part('kwh', label(2, 14, fitText(`Battery, ${values.kwh.text}`, width - 4)), enclosure({ x: 4, y: y - 8, width: battery - 8, height: y - 8 - top, doors: 1 })),
      drawn,
    ],
  };
};
