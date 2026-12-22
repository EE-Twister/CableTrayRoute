// @ts-check
// How a fault on one side of a transformer is shared among the phases on the other side.
//
// Line currents on the primary, in per unit of the three-phase fault, for faults on the secondary of a
// delta-wye transformer: three-phase 1.0; line-to-line 1.0 in the worst phase, while the secondary
// phases carry only 0.87; line-to-ground 0.58.
//   https://skm.com/applicationguides23.html (primary currents by fault type)
//   https://skm.com/applicationguides11.html (0.58 for delta-wye grounded, 0.87 for delta-delta)
// So a primary device sees 1 / 0.866 = 1.155 times the current the secondary device sees for a
// line-to-line fault, and only 58% of it for a line-to-ground fault.
import { parseWindingConnection } from '../windingConnection.mjs';

/** Secondary phase current of a line-to-line fault, per unit of the three-phase fault: sqrt(3) / 2. */
export const LINE_TO_LINE_PU = Math.sqrt(3) / 2;
/** Primary line current of a line-to-ground fault on a delta-wye grounded secondary: 1 / sqrt(3). */
export const LINE_TO_GROUND_PU = 1 / Math.sqrt(3);

/** @param {any} component @param {string} key */
const field = (component, key) => component?.[key] ?? component?.props?.[key];

/**
 * Winding connection by side; the vector group ("Dyn11") is read where the connection is not entered.
 * @param {any} transformer
 */
export function transformerConnections(transformer) {
  const group = String(field(transformer, 'vector_group') ?? '').trim();
  const match = group.match(/^(D|YN|Y|ZN|Z)(yn|y|d|zn|z)/);
  const read = (/** @type {string | undefined} */ letter) => {
    if (!letter) return null;
    const lower = letter.toLowerCase();
    return lower === 'd' ? 'delta' : lower === 'yn' ? 'wye-grounded' : lower === 'y' ? 'wye' : 'zigzag';
  };
  return {
    primary: parseWindingConnection(field(transformer, 'primary_connection')) ?? read(match?.[1]),
    secondary: parseWindingConnection(field(transformer, 'secondary_connection')) ?? read(match?.[2])
  };
}

/** @param {string | null} kind */
const isWye = kind => kind !== null && kind.startsWith('wye');

/** Whether the transformer has a delta on one side and a wye on the other. @param {any} transformer */
export function isDeltaWye(transformer) {
  const { primary, secondary } = transformerConnections(transformer);
  return (primary === 'delta' && isWye(secondary)) || (isWye(primary) && secondary === 'delta');
}

/**
 * Factor that moves a transformer damage curve to the left for the devices on its primary side.
 * A resistance-grounded or ungrounded secondary needs none: its ground-fault current does no damage.
 *
 * @param {any} transformer
 * @returns {{ factor: number, reason: string }}
 */
export function primaryDamageShift(transformer) {
  const { primary, secondary } = transformerConnections(transformer);
  if (primary === 'delta' && secondary === 'delta') {
    return { factor: LINE_TO_LINE_PU, reason: 'delta-delta: the primary carries 87% of a secondary line-to-line fault' };
  }
  if (primary !== 'delta' || !isWye(secondary) || secondary === 'wye-ungrounded') return { factor: 1, reason: '' };
  const neutral = field(transformer, 'neutral_grounding');
  const grounding = String((neutral && typeof neutral === 'object' ? neutral.secondary : neutral) ?? '').trim();
  const solid = !grounding || /solid/i.test(grounding);
  return solid
    ? { factor: LINE_TO_GROUND_PU, reason: 'delta-wye: the primary carries 58% of a secondary line-to-ground fault' }
    : { factor: 1, reason: '' };
}

/**
 * How many delta-wye transformers lie between a component and its source, along the shortest path. Two
 * devices on one path are on opposite sides of a delta-wye shift when their counts differ by an odd number.
 *
 * @param {string | null | undefined} componentId
 * @param {{ get: (id: string) => { upstream?: Iterable<string> } | undefined } | null | undefined} flowMap
 * @param {(id: string) => any} componentFor
 * @returns {number | null} null for a device that is not on the one-line
 */
export function deltaWyeCountToSource(componentId, flowMap, componentFor) {
  if (!componentId || !flowMap) return null;
  const start = String(componentId);
  const visited = new Set([start]);
  let frontier = [{ id: start, count: 0 }];
  let last = 0;
  while (frontier.length) {
    /** @type {{ id: string, count: number }[]} */
    const next = [];
    for (const { id, count } of frontier) {
      const component = componentFor(id);
      const own = id !== start && /transformer/i.test(String(component?.type || '')) && isDeltaWye(component) ? 1 : 0;
      const total = count + own;
      const upstream = [...(flowMap.get(id)?.upstream || [])].filter(item => !visited.has(item));
      if (!upstream.length) return total;
      last = total;
      for (const item of upstream) {
        visited.add(item);
        next.push({ id: item, count: total });
      }
    }
    frontier = next;
  }
  return last;
}

/**
 * Whether two devices are on opposite sides of a delta-wye phase shift. A device whose place is not known
 * is not taken to be across one.
 * @param {any} a carries `deltaWyeCount` from deltaWyeCountToSource()
 * @param {any} b
 */
export function isAcrossDeltaWye(a, b) {
  const counts = [a?.deltaWyeCount, b?.deltaWyeCount];
  return counts.every(count => Number.isInteger(count)) && Math.abs(counts[0] - counts[1]) % 2 === 1;
}
