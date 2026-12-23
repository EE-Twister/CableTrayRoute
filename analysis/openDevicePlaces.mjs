// @ts-check
// Places that no supply reaches while a breaker or switch is open. The fault studies still give them the
// current they would have with that device closed, which is what their equipment has to withstand once
// somebody closes it. The pages and reports say so with the words made here; the results stay as they are.

import { componentIdentity } from './drawnCableImpedance.mjs';
import { joinSheetLinks } from './sheetLinkJoin.mjs';
import { isSwitchOpen } from './switchState.mjs';

/** The same devices the short-circuit network opens. */
const SWITCHING = new Set(['breaker', 'fuse', 'recloser', 'switch', 'contactor', 'disconnect']);
const SOURCES = new Set(['utility_source', 'generator', 'pv_inverter', 'ups', 'solar', 'pv', 'bess', 'bess_inverter', 'ibr']);

const UPS = new Set(['ups']);
/** A UPS with no rating passes on what feeds it, as in Short Circuit. @param {any} comp */
const hasRating = comp => [comp?.rated_kva, comp?.kva, comp?.props?.rated_kva, comp?.props?.kva].some(value => Number(value) > 0);

/** @typedef {{ tag: string, kind: string }} OpenDevice */
/** @typedef {{ id: string, tag: string, open: OpenDevice[] }} OpenPlace */

/** @param {any} comp @param {Set<string>} set */
const isOneOf = (comp, set) => [comp?.type, comp?.subtype].some(kind => set.has(String(kind || '').toLowerCase()));

/** Everything reached from `starts` without passing a component that `blocked` stops. @param {Iterable<string>} starts @param {Map<string, Set<string>>} links @param {(id: string) => boolean} blocked */
function reach(starts, links, blocked) {
  const seen = new Set(starts);
  const queue = [...seen];
  while (queue.length) {
    for (const next of links.get(/** @type {string} */ (queue.shift())) || []) {
      if (seen.has(next) || blocked(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

/**
 * The places that are cut off from every supply by open devices, with the devices that cut them off.
 * A place that has no supply on the drawing at all is not one of them.
 * @param {any[]} drawn components of every sheet
 * @param {string} [operatingState]
 * @returns {Map<string, OpenPlace>}
 */
export function placesBehindOpenDevices(drawn, operatingState = 'normal') {
  /** @type {Map<string, OpenPlace>} */
  const places = new Map();
  const isOpen = (/** @type {any} */ comp) => SWITCHING.has(String(comp?.type || '').toLowerCase()) && isSwitchOpen(comp, operatingState);
  if (!Array.isArray(drawn) || !drawn.some(isOpen)) return places;
  const components = joinSheetLinks(drawn).components.filter(comp => comp?.id);
  const byId = new Map(components.map(comp => [String(comp.id), comp]));
  /** @type {Map<string, Set<string>>} */
  const links = new Map([...byId.keys()].map(id => [id, new Set()]));
  components.forEach(comp => (comp.connections || []).forEach((/** @type {any} */ connection) => {
    const target = String(connection?.target ?? connection);
    if (!byId.has(target) || target === String(comp.id)) return;
    links.get(String(comp.id))?.add(target);
    links.get(target)?.add(String(comp.id));
  }));
  const open = new Set([...byId].filter(([, comp]) => isOpen(comp)).map(([id]) => id));
  const supplies = [...byId].filter(([id, comp]) => isOneOf(comp, SOURCES) && !(isOneOf(comp, UPS) && !hasRating(comp)) && !open.has(id)).map(([id]) => id);
  const live = reach(supplies, links, id => open.has(id));
  const connected = reach(supplies, links, () => false);
  const done = new Set();
  for (const id of connected) {
    if (live.has(id) || open.has(id) || done.has(id)) continue;
    const region = reach([id], links, next => open.has(next));
    region.forEach(member => done.add(member));
    // The open devices at the edge of this part that lead back to a supply, and not on to more of what is off.
    const outside = reach(supplies, links, next => region.has(next));
    const edge = [...open].filter(device => outside.has(device) && [...(links.get(device) || [])].some(next => region.has(next)));
    const devices = edge.map(device => ({ tag: componentIdentity(byId.get(device)) || device, kind: String(byId.get(device).type).toLowerCase() }));
    region.forEach(member => places.set(member, { id: member, tag: componentIdentity(byId.get(member)) || member, open: devices }));
  }
  return places;
}

/** "A", "A and B". @param {string[]} names */
const listed = names => names.join(', ').replace(/, ([^,]*)$/, ' and $1');

/** For one row of a table. @param {OpenPlace | undefined} place @param {string} [value] what the row shows */
export function openPlaceNote(place, value = 'fault current') {
  if (!place?.open.length) return '';
  return `Behind ${listed(place.open.map(device => device.tag))}, which ${place.open.length === 1 ? 'is' : 'are'} open. The ${value} is for the case that the path is closed.`;
}

const MOST_NAMED = 4;
/**
 * One sentence or two for each open device with something behind it.
 * @param {Map<string, OpenPlace>} places
 * @param {Iterable<string>} ids the places that are shown
 * @param {string} [value]
 * @returns {string[]}
 */
export function openPlaceSentences(places, ids, value = 'fault current') {
  /** @type {Map<string, { open: OpenDevice[], tags: string[] }>} */
  const groups = new Map();
  for (const id of ids) {
    const place = places.get(id);
    if (!place?.open.length) continue;
    const key = place.open.map(device => device.tag).join('|');
    const group = groups.get(key) || { open: place.open, tags: [] };
    group.tags.push(place.tag);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ open, tags }) => {
    const named = tags.length > MOST_NAMED + 1 ? [...tags.slice(0, MOST_NAMED), `${tags.length - MOST_NAMED} more`] : tags;
    const one = tags.length === 1;
    const devices = open.length === 1 ? `the open ${open[0].kind} ${open[0].tag}` : `${listed(open.map(device => device.tag))}, which are open`;
    return `${listed(named)} ${one ? 'is' : 'are'} behind ${devices}. ${one ? `Its ${value} is` : `Their ${value.replace(/y$/, 'ie')}s are`} for the case that the path is closed.`;
  });
}

/**
 * Result rows with the note for each place behind an open device, for showing only.
 * @param {Array<[string, any]>} entries
 * @param {any[]} components
 * @param {string} [value]
 * @returns {Array<[string, any]>}
 */
export function withOpenPlaceNotes(entries, components, value) {
  const places = placesBehindOpenDevices(components);
  return places.size ? entries.map(([id, result]) => (places.has(id) ? [id, { ...result, openDeviceNote: openPlaceNote(places.get(id), value) }] : [id, result])) : entries;
}
