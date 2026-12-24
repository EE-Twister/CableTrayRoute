/**
 * The plant on Home: the One-Line's places as a tree, each with what the chosen main result says there. A press on a
 * place opens it on the One-Line. A dashed ring is a result that is out of date, not complete or not confirmed.
 */
import { buildPlantMap, plantRun, arcValues, dropValues, faultValues, loadValues } from '../one-line/plantMap.mjs';
import { getCableAssignedRacewayIds } from '../../analysis/racewayAssignments.mjs';
import { projectScopedLink } from '../utils/projectLink.js';
import { fitText, h, label, toMarkup } from './svgKit.mjs';
import { symbol } from './sketchParts.mjs';

const RING = 21;
/** A machine is its ring with a letter in it. */
const ROTATING = { motor: 'M', generator: 'G' };
const NOTHING = { values: new Map(), runs: [], note: '' };

/** What the map shows for one of the main results: the value at each place, and the runs to light up. */
export function plantViewOf(key, map, project) {
  const { studies, assessments, components, cables, loads, headline } = project;
  if (key === 'shortCircuit') return { ...NOTHING, values: faultValues(components, studies.shortCircuit, assessments.shortCircuit) };
  if (key === 'arcFlash') return { ...NOTHING, values: arcValues(components, studies.arcFlash, assessments.arcFlash) };
  if (key === 'voltageDropStudy') return { ...NOTHING, values: dropValues(map, cables, studies.voltageDropStudy, headline.status === 'na') };
  if (key === 'load') return { ...NOTHING, values: loadValues(map, loads) };
  if (key === 'tray') {
    const tray = headline.note.split(',')[0].trim();
    const runs = cables.filter(cable => getCableAssignedRacewayIds(cable).some(id => String(id) === tray))
      .map(cable => plantRun(map, String(cable.from_tag || cable.from || ''), String(cable.to_tag || cable.to || ''))).filter(run => run.length > 1);
    return { ...NOTHING, runs, note: runs.length ? `The blue lines are its cables that are on the One-Line.` : '' };
  }
  return NOTHING;
}

/** One place: its ring or bar, its symbol, its tag and its value. */
function placeNode(place, value, lit) {
  const { x, y, bus, leaf, tag, kind } = place;
  const said = value ? `${value.text}. ${value.words}` : 'no result here';
  const classes = ['plant-place', `plant-place--${value ? `shade-${value.shade}` : 'none'}`, value?.old && 'plant-place--old', value?.status === 'fail' && 'plant-place--fail', lit && 'plant-place--lit'].filter(Boolean).join(' ');
  const shape = bus
    ? [h('rect', { class: 'plant-halo', x: place.left - 8, y: y - 13, width: place.right - place.left + 16, height: 26, rx: 13 }), h('rect', { class: 'plant-bar', x: place.left, y: y - 4.5, width: place.right - place.left, height: 9, rx: 4.5 })]
    : [h('circle', { class: 'plant-halo', cx: x, cy: y, r: RING + 8 }), h('circle', { class: 'plant-ring', cx: x, cy: y, r: RING }), h('g', { class: 'plant-symbol' }, ROTATING[kind] ? label(x, y + 6, ROTATING[kind], { anchor: 'middle', size: 17, bold: true }) : symbol(kind, x, y, 21))];
  const texts = bus
    ? [h('text', { x: place.left, y: y - 13, class: 'plant-tag' }, tag, value ? h('tspan', { class: 'plant-value', dx: 8 }, value.text) : null)]
    : leaf
      ? [label(x, y + RING + 17, fitText(tag, 112, 15, true), { anchor: 'middle', className: 'plant-tag', size: 15, title: tag }), value ? label(x, y + RING + 35, value.text, { anchor: 'middle', className: 'plant-value', size: 14 }) : null]
      : [label(x + RING + 7, y + (value ? -2 : 5), fitText(tag, 165, 15, true), { className: 'plant-tag', size: 15, title: tag }), value ? label(x + RING + 7, y + 15, value.text, { className: 'plant-value', size: 14 }) : null];
  return h('a', { href: projectScopedLink(`oneline.html?component=${encodeURIComponent(place.id)}`), class: classes, 'aria-label': `${tag}: ${said}. Open it on the One-Line`, 'data-place': tag }, h('title', {}, `${tag}: ${said}`), shape, texts);
}

/** The map as markup. @param {ReturnType<typeof buildPlantMap>} map @param {{ values: Map<string, any>, runs: string[][] }} view @param {string} litTag */
export function plantMapSvg(map, { values, runs }, litTag) {
  const hot = new Set(runs.flatMap(run => run.slice(0, -1).map((id, index) => `${run[index + 1]}>${id}`)));
  return toMarkup(h('svg', { viewBox: `0 0 ${map.width} ${map.height}`, width: map.width, height: map.height, class: 'plant-map', role: 'group', 'aria-label': `One-line of the plant, ${map.places.length} places`, focusable: 'false' },
    map.lines.map(line => h('path', { d: line.d, class: `plant-line${hot.has(`${line.from}>${line.to}`) ? ' plant-line--lit' : ''}${line.tree ? '' : ' plant-line--tie'}` })),
    map.places.map(place => placeNode(place, values.get(place.id), Boolean(litTag) && place.tag === litTag))));
}

/** What the picture leaves out or can't say, in a sentence. */
export function plantNote(key, map, view, headline) {
  const parts = [headline.note, view.note];
  if (['shortCircuit', 'arcFlash', 'voltageDropStudy', 'load'].includes(key) && view.values.size) {
    if ([...view.values.values()].some(value => value.old)) parts.push('Dashed rings are from that run.');
    else parts.push('A darker ring is a higher value.');
  }
  if (map.leftOut && map.places.length) parts.push(`${map.leftOut} loads are not drawn here.`);
  return parts.filter(Boolean).map(part => (/[.!?]$/.test(part) ? part : `${part}.`)).join(' ');
}

export { buildPlantMap };
