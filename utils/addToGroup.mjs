// @ts-check
/**
 * Add an item to the list kept under a key. A new list for every item, as in `[...(map.get(key) || []), item]`, copies
 * the list each time: with 36,000 cables in one group that alone took ten seconds.
 * @template K, V
 * @param {Map<K, V[]>} groups @param {K} key @param {V} item
 */
export function addToGroup(groups, key, item) {
  const group = groups.get(key);
  if (group) group.push(item);
  else groups.set(key, [item]);
}
