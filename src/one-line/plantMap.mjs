// @ts-check
/**
 * The plant as Home draws it: every place of the One-Line as a tree from the supply down to the loads, in a compact
 * layout of its own, with what one result says at each place. The user's drawing is only read, never moved.
 *
 * buildPlantMap() gives the places and their positions. The *Values() functions give, for one result, what each place
 * shows: a text, a shade from 1 to 4 (darker is higher), and whether the result behind it is old.
 */
import { textWidth } from '../components/svgKit.mjs';
import { TREE_LAYOUT, applyTreeLayout } from './treeLayoutModel.mjs';
import { isBusComponent } from '../../analysis/loadFlowModel.js';
import { arcFlashState, componentInterruptingRatingKA, faultDutyState, studyProvenance, withStudyProvenance } from './dataStateOverlayModel.mjs';

/** @typedef {{ id: string, tag: string, kind: string, bus: boolean, x: number, y: number, left: number, right: number, parent: string, leaf: boolean }} PlantPlace */
/** @typedef {{ from: string, to: string, d: string, tree: boolean }} PlantLine */
/** @typedef {{ places: PlantPlace[], lines: PlantLine[], width: number, height: number, leftOut: number, total: number }} PlantMap */
/** @typedef {{ text: string, shade: 0 | 1 | 2 | 3 | 4, status: string, old: boolean, words: string }} PlaceValue */

const ROW = 96;
const MARGIN = 34;
/** More places than this don't fit a picture; the loads are then left out, and past it there is no picture. */
export const MAX_PLACES = 160;

const SOURCES = new Set(['utility_source', 'utility', 'source', 'generator', 'pv_inverter', 'pv_array', 'bess_inverter', 'battery']);
/** @param {any} comp */
const isSource = comp => SOURCES.has(String(comp?.type || '').toLowerCase());
/** @param {any} comp */
const tagOf = comp => String(comp.label || comp.tag || comp.ref || comp.id);
/** A note or a dimension on the drawing is no place in the plant. @param {any} comp */
const isPlace = comp => Boolean(comp?.id) && !['annotation', 'text', 'note', 'dimension', 'image'].includes(String(comp.type || '').toLowerCase());

/** The drawing kit's symbol for a component. @param {any} comp */
export function plantKind(comp) {
  const words = `${comp.type || ''} ${comp.subtype || ''}`.toLowerCase();
  if (isBusComponent(comp)) return 'bus';
  if (/vfd|drive|inverter|ups|rectifier|soft/.test(words)) return 'inverter';
  if (/motor/.test(words) && !/controller|starter/.test(words)) return 'motor';
  if (/transformer/.test(words)) return 'transformer';
  if (/utility/.test(words)) return 'utility';
  if (/generator/.test(words)) return 'generator';
  if (/fuse/.test(words)) return 'fuse';
  if (/breaker|relay|recloser|contactor|starter|controller/.test(words)) return 'breaker';
  if (/switch(?!board|gear)/.test(words)) return 'switch';
  if (/battery|bess/.test(words)) return 'battery';
  if (/capacitor/.test(words)) return 'capacitor';
  if (/pv|solar/.test(words)) return 'solar';
  if (/panel|mcc|switchboard|switchgear/.test(words)) return 'panel';
  return /load/.test(words) ? 'load' : 'panel';
}

/** From the middle of one place to the next: half a ring, the tag beside it, and the next one's half. @param {any} comp */
const roomFor = comp => Math.max(114, Math.min(165, textWidth(tagOf(comp), 15, true)) + 70);

/** @param {any[]} components the One-Line's symbols from all sheets @returns {PlantMap} */
export function buildPlantMap(components) {
  const all = components.filter(isPlace);
  const ids = new Set(all.map(comp => comp.id));
  const feeds = new Map(all.map(comp => [comp.id, (comp.connections || []).map((/** @type {any} */ link) => link.target).filter((/** @type {string} */ id) => ids.has(id) && id !== comp.id)]));
  let drawn = all;
  if (all.length > MAX_PLACES) drawn = all.filter(comp => (feeds.get(comp.id) || []).length || isSource(comp) || isBusComponent(comp));
  /** @type {PlantMap} */
  const nothing = { places: [], lines: [], width: 0, height: 0, leftOut: all.length, total: all.length };
  if (!drawn.length || drawn.length > MAX_PLACES) return nothing;

  /** @type {Map<string, PlantPlace>} */
  const places = new Map();
  const shown = new Set(drawn.map(comp => comp.id));
  const copies = drawn.map(comp => ({ id: comp.id, tag: tagOf(comp), of: comp, width: roomFor(comp) - TREE_LAYOUT.columnGap, height: 1, connections: (feeds.get(comp.id) || []).filter((/** @type {string} */ id) => shown.has(id)).map((/** @type {string} */ target) => ({ target })) }));
  const put = (/** @type {any} */ copy, /** @type {number} */ x, /** @type {number} */ y, half = 0) => places.set(copy.id, {
    id: copy.id, tag: copy.tag, kind: plantKind(copy.of), bus: half > 0, x, y, left: x - half, right: x + half, parent: '', leaf: !copy.connections.length,
  });
  applyTreeLayout(copies, {
    isBusComponent: copy => isBusComponent(copy.of),
    isSourceComponent: copy => isSource(copy.of),
    sortKey: copy => copy.tag,
    placeBus: (copy, box) => put(copy, box.x + box.width / 2, box.y, box.width / 2),
    place: (copy, left, top) => put(copy, left + (copy.width || 0) / 2, top),
  });

  // The tree's own spacing suits the editor. Here a row has a fixed height.
  const list = [...places.values()];
  const rows = [...new Set(list.map(place => place.y))].sort((a, b) => a - b);
  const first = Math.min(...list.map(place => place.left));
  list.forEach(place => {
    place.y = 40 + rows.indexOf(place.y) * ROW;
    [place.x, place.left, place.right] = [place.x, place.left, place.right].map(x => MARGIN + 24 + x - first);
  });

  /** @type {PlantLine[]} */
  const lines = [];
  copies.forEach(copy => copy.connections.forEach(({ target }) => {
    const [from, to] = [places.get(copy.id), places.get(target)];
    if (!from || !to) return;
    const tree = !to.parent && to.y > from.y;
    if (tree) to.parent = from.id;
    const x = from.bus && to.x >= from.left && to.x <= from.right ? to.x : to.bus && from.x >= to.left && from.x <= to.right ? from.x : null;
    const middle = to.y > from.y ? to.y - ROW / 2 : from.y + ROW / 2;
    lines.push({ from: from.id, to: to.id, tree, d: x !== null ? `M${round(x)} ${from.y}V${to.y}` : `M${round(from.x)} ${from.y}V${middle}H${round(to.x)}V${to.y}` });
  }));
  const right = Math.max(...list.map(place => place.right));
  return { places: list, lines, width: Math.ceil(Math.max(right + 40, ...list.map(place => (place.bus ? 0 : place.x + (place.leaf ? 70 : 34 + Math.min(165, textWidth(place.tag, 15, true))))))), height: 40 + (rows.length - 1) * ROW + 62, leftOut: all.length - drawn.length, total: all.length };
}

/** @param {number} value */
const round = value => Math.round(value * 10) / 10;

/** The places from one tag down to another, both ends left in, or [] when the drawing has no such run. @param {PlantMap} map @param {string} fromTag @param {string} toTag */
export function plantRun(map, fromTag, toTag) {
  const byId = new Map(map.places.map(place => [place.id, place]));
  const same = (/** @type {string} */ a, /** @type {string} */ b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  let place = map.places.find(item => same(item.tag, toTag));
  /** @type {string[]} */
  const run = [];
  while (place) {
    run.push(place.id);
    if (same(place.tag, fromTag)) return run;
    place = byId.get(place.parent);
  }
  return [];
}

/** @param {number} value @param {number[]} cuts @returns {1 | 2 | 3 | 4} */
const shadeOf = (value, cuts) => /** @type {1 | 2 | 3 | 4} */ (1 + cuts.filter(cut => value >= cut).length);

/** How old a study's result is, in the words of the One-Line's overlays. @param {any} result @param {any} assessment */
const provenanceOf = (result, assessment) => studyProvenance({ hasResult: Boolean(result), scenario: '', approval: 'pending', assessment });

/**
 * Fault current at each place, with whether the entered rating covers it.
 * @param {any[]} components @param {any} result the saved shortCircuit study @param {any} assessment
 * @returns {Map<string, PlaceValue>}
 */
export function faultValues(components, result, assessment) {
  const provenance = provenanceOf(result, assessment);
  const highest = Math.max(0, ...components.map(comp => Number(result?.[comp.id]?.threePhaseKA) || 0));
  const cuts = [0.25, 0.5, 0.75].map(share => share * highest);
  return new Map(components.flatMap(comp => {
    const kA = Number(result?.[comp.id]?.threePhaseKA);
    if (!(kA > 0)) return [];
    const plain = faultDutyState(result[comp.id], componentInterruptingRatingKA(comp), state => state, comp);
    const said = withStudyProvenance(plain, provenance);
    const old = said.key === 'stale' || said.key === 'unknown';
    return [[comp.id, { text: `${kA.toFixed(1)} kA`, shade: shadeOf(kA, cuts), status: old ? 'na' : plain.key === 'fail' ? 'fail' : '', old, words: said.label }]];
  }));
}

/**
 * Incident energy at each place. The shades step at 1.2, 8 and 40 cal/cm², as the One-Line's do.
 * @param {any[]} components @param {any} result the saved arcFlash study @param {any} assessment
 * @returns {Map<string, PlaceValue>}
 */
export function arcValues(components, result, assessment) {
  const provenance = provenanceOf(result, assessment);
  return new Map(components.flatMap(comp => {
    const energy = Number(result?.[comp.id]?.incidentEnergy);
    if (!result?.[comp.id] || !Number.isFinite(energy)) return [];
    const plain = arcFlashState(result[comp.id], state => state);
    const said = withStudyProvenance(plain, provenance);
    const old = said.key === 'stale' || said.key === 'unknown';
    return [[comp.id, { text: `${energy.toFixed(energy < 10 ? 2 : 1)} cal`, shade: shadeOf(energy, [1.2, 8, 40]), status: old ? 'na' : plain.key === 'very-high' ? 'fail' : '', old, words: said.label }]];
  }));
}

/** The load at each place that is a row of the Load List. @param {PlantMap} map @param {any[]} loads @returns {Map<string, PlaceValue>} */
export function loadValues(map, loads) {
  const byTag = new Map(loads.map(load => [String(load.tag || load.ref || load.id || '').trim().toLowerCase(), Number(load.kw)]));
  const highest = Math.max(0, ...[...byTag.values()].filter(Number.isFinite));
  return new Map(map.places.flatMap(place => {
    const kw = byTag.get(place.tag.trim().toLowerCase());
    if (!(Number(kw) > 0)) return [];
    return [[place.id, { text: `${Number(Number(kw).toFixed(1))} kW`, shade: shadeOf(Number(kw), [0.25, 0.5, 0.75].map(share => share * highest)), status: '', old: false, words: `${kw} kW entered in the Load List` }]];
  }));
}

/** The voltage drop of the cable that feeds each place. @param {PlantMap} map @param {any[]} cables @param {any} study @param {boolean} old @returns {Map<string, PlaceValue>} */
export function dropValues(map, cables, study, old) {
  const rows = new Map((Array.isArray(study?.results) ? study.results : []).map((/** @type {any} */ row) => [String(row.tag || ''), row]));
  return new Map(cables.flatMap(cable => {
    const row = rows.get(String(cable.tag || ''));
    const place = map.places.find(item => item.tag.toLowerCase() === String(cable.to_tag || cable.to || '').toLowerCase());
    if (!row || !place || !Number.isFinite(row.dropPct)) return [];
    const limit = Number(row.limitPct);
    const share = limit > 0 ? row.dropPct / limit : 0;
    return [[place.id, { text: `${row.dropPct.toFixed(2)}%`, shade: shadeOf(share, [0.25, 0.5, 0.75]), status: !old && share > 1 ? 'fail' : '', old, words: `${row.dropPct.toFixed(2)}% drop in ${cable.tag}${limit > 0 ? `, limit ${limit}%` : ''}${old ? ', out of date or not confirmed' : ''}` }]];
  }));
}
