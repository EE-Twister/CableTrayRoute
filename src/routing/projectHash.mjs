// Changes whenever the router gives other results for the same inputs, so that
// cached and saved routes from before are not shown as current.
export const ROUTING_VERSION = 'one-engine-v3';
export const ROUTE_CACHE_PREFIX = `route-${ROUTING_VERSION}-`;

// Results the router writes back onto its inputs.
const DERIVED_KEYS = new Set(['route_segments', 'voltage_drop_pct']);

function hashValue(data, omit = DERIVED_KEYS) {
  const serialized = JSON.stringify(data, (key, value) => {
    if (omit.has(key)) return undefined;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
      : value;
  });
  let hash = 5381;
  for (let index = 0; index < serialized.length; index += 1) {
    hash = ((hash << 5) + hash) ^ serialized.charCodeAt(index);
  }
  return (hash >>> 0).toString(16);
}

const NOT_AN_INPUT = new Set([...DERIVED_KEYS, 'locked']);

/**
 * Hash of the raceways and cables a run used. Row order does not count, since
 * the router ignores it, nor does a lock, which keeps a route as it is.
 */
export function routingInputsHash({ trays = [], cables = [] }) {
  const sorted = rows => rows.map(row => hashValue(row, NOT_AN_INPUT)).sort();
  return hashValue([sorted(trays), sorted(cables)]);
}

/** What saved results are compared with to tell whether they are still current. */
export function routingResultHash(inputsHash, options) {
  return hashValue([ROUTING_VERSION, inputsHash, options]);
}

/**
 * Key of the cached result of a run. A locked cable's route goes into the run,
 * so it goes into the key as well.
 */
export function routingCacheKey(inputsHash, options, cables = []) {
  const locked = cables.filter(cable => cable.locked).map(cable => [cable.id ?? '', cable.name ?? '', JSON.stringify(cable.route_segments || [])].join('|')).sort();
  return `${ROUTE_CACHE_PREFIX}${hashValue([routingResultHash(inputsHash, options), locked])}`;
}
