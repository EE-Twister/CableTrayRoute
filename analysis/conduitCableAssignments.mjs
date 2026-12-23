/**
 * Which cables are in which conduit, for every rule that needs the fill of a conduit.
 *
 * A conduit in a ductbank is numbered per ductbank, so C1 can exist in several of them. Cables call it "C1" or
 * "DB-1-C1". Where only the full name says which conduit is meant, the conduit is reported by its full name.
 */
import { addToGroup } from '../utils/addToGroup.mjs';
import { buildConduitCableMap, extractRacewayIds, recordId } from './conduitFill.mjs';
import { listEveryConduit } from './projectConduits.mjs';
import { cableRacewayPlaces } from './racewayAssignments.mjs';

const key = value => String(value ?? '').trim().toLowerCase();
const text = value => String(value ?? '').trim();

/**
 * Every raceway a cable names, or was routed through. Samples and imported files can give the ductbank and the conduit
 * apart, in two fields or side by side in one list: `parents` are the names that can be that ductbank.
 * @param {any} cable @returns {{ names: string[], parents: string[] }}
 */
function racewayNames(cable) {
  const { ids } = cableRacewayPlaces(cable, extractRacewayIds(cable));
  const conduits = [cable?.conduit_id, cable?.conduitId, cable?.conduit].map(text).filter(Boolean);
  return { names: [...new Set([...ids, ...conduits])], parents: [...ids, text(cable?.ductbankTag), text(cable?.ductbank_id)].filter(Boolean) };
}

/**
 * @param {{ conduits?: object[], ductbanks?: object[], cables?: object[], conduitCableMap?: any }} project
 * @returns {{ conduits: object[], cablesById: Map<string, object[]>, unclear: Map<string, object[]>, names: Set<string> }}
 *   every conduit once with the ID to report it by, its cables, the assignments that fit more than one conduit,
 *   and every name a cable or route can use for one of the conduits, in lower case
 */
export function assignConduitCables({ conduits = [], ductbanks = [], cables = [], conduitCableMap = null }) {
  const every = listEveryConduit({ conduits, ductbanks });
  const sameId = new Map();
  every.forEach(conduit => sameId.set(key(recordId(conduit)), (sameId.get(key(recordId(conduit))) ?? 0) + 1));

  const byName = new Map();
  const named = every.map(conduit => {
    const id = recordId(conduit);
    const parents = [conduit.ductbankTag, conduit.ductbank_tag, conduit.ductbank_id].map(value => String(value ?? '').trim()).filter(Boolean);
    const label = id && parents.length && sameId.get(key(id)) > 1 ? `${parents[0]}-${id}` : id;
    if (id) {
      new Set([id, conduit.tray_id, ...parents.map(parent => `${parent}-${id}`)].map(key).filter(Boolean))
        .forEach(name => byName.set(name, new Set([...(byName.get(name) ?? []), label])));
    }
    return label === id ? conduit : { ...conduit, conduit_id: label };
  });

  const explicit = conduitCableMap instanceof Map ? conduitCableMap.size : Object.keys(conduitCableMap ?? {}).length;
  const cablesById = explicit
    ? buildConduitCableMap(named, cables, conduitCableMap)
    : new Map(named.map(conduit => [recordId(conduit), []]).filter(([id]) => id));
  const unclear = new Map();
  if (!explicit) {
    cables.forEach(cable => {
      const { names, parents } = racewayNames(cable);
      const matches = names.map(name => ({ name, labels: [...(byName.get(key(name)) ?? [])] }));
      const found = new Set(matches.filter(({ labels }) => labels.length === 1).map(({ labels }) => labels[0]));
      // A second field of the cable, such as "DB-1-C1" beside "C1", can say which one is meant.
      matches.filter(({ labels }) => labels.length > 1 && !labels.some(label => found.has(label))).forEach(({ name, labels }) => {
        // So can the ductbank, named beside it.
        const beside = parents.flatMap(parent => [...(byName.get(key(`${parent}-${name}`)) ?? [])]);
        if (beside.length) { beside.forEach(label => found.add(label)); return; }
        addToGroup(unclear, name, cable);
        labels.filter(label => key(label) === key(name)).forEach(label => found.add(label));
      });
      found.forEach(label => cablesById.get(label)?.push(cable));
    });
  }
  return { conduits: named, cablesById, unclear, names: new Set(byName.keys()) };
}

/**
 * Ductbanks that a cable names without naming a conduit in them, so the fill of its conduit can't be checked.
 * @param {object[]} ductbanks
 * @param {object[]} cables
 * @param {Set<string>} conduitNames every name of a conduit, in lower case, from assignConduitCables
 * @returns {string[]}
 */
export function ductbanksWithoutConduit(ductbanks = [], cables = [], conduitNames = new Set()) {
  const assigned = cables.map(cable => racewayNames(cable).names.map(key));
  return ductbanks.flatMap(bank => {
    const names = [bank?.tag, bank?.ductbank_id, bank?.id].map(value => String(value ?? '').trim()).filter(Boolean);
    const open = assigned.some(ids => ids.some(id => names.some(name => key(name) === id)) && !ids.some(id => conduitNames.has(id)));
    return open ? [names[0]] : [];
  });
}
