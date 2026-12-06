// @ts-check
/**
 * Subsystems: part of a one-line collapsed into one symbol that opens into its own sheet
 * (docs/one-line-subsystems.md). The symbol is a `subsystem` component, subtype `block`, on the
 * parent sheet; inside, each `subsystem` pin (subtype `pin`) carries the symbol's id and a pin number,
 * and pin N is the far side of the symbol's port N (counted from 1). Studies join each port to its
 * pin (analysis/sheetLinkJoin.mjs), so a grouped drawing is studied exactly as before it was grouped.
 *
 * The subsystem's sheet is found from its pins, so renaming or reordering sheets does not lose it.
 * Everything here is pure: it takes sheets and returns new sheets.
 */
import { joinSubsystemPorts, subsystemPart } from '../../analysis/sheetLinkJoin.mjs';

export { subsystemPart };

/**
 * @typedef {{ target?: string, sourcePort?: number, targetPort?: number, [key: string]: any }} Wire
 * @typedef {{ id: string, type?: string, subtype?: string, label?: string, x?: number, y?: number, width?: number, height?: number, ports?: { x: number, y: number }[], props?: Record<string, any>, connections?: Wire[], [key: string]: any }} Part
 * @typedef {{ name?: string, components?: Part[], connections?: any[], layers?: any[], [key: string]: any }} Sheet
 */

/** The route a wire was drawn along; a split wire's two parts are routed again from their new ends. */
const ROUTE_KEYS = ['mid', 'dir', 'points', 'vertices', 'waypoints', 'bends'];
const BLOCK_HEIGHT = 60;
const PIN_SIZE = 40;
/** Room for each pin's note, "▲ <subsystem> pin N", side by side. */
const PIN_SPACING = 130;
const PORT_SPACING = 40;

/** @param {Part} comp */
const blockIdOfPin = comp => String(comp.props?.subsystem_id ?? '').trim();

/** @param {Part} comp */
export function subsystemName(comp) {
  return String(comp?.label || comp?.props?.name || comp?.id || '').trim();
}

/** @param {Part[]} components */
const mirror = components => components.flatMap(comp => (comp.connections || []).map(conn => ({ ...conn, from: comp.id, to: conn.target })));

/**
 * The sheet a subsystem symbol opens: the one that holds its pins.
 * @param {Part} block
 * @param {readonly Sheet[]} sheets
 */
export function findSubsystemSheet(block, sheets) {
  const index = sheets.findIndex(sheet => (sheet.components || []).some(comp => subsystemPart(comp) === 'pin' && blockIdOfPin(comp) === block.id));
  if (index >= 0) return index;
  const named = String(block.props?.sheet ?? '').trim();
  return named ? sheets.findIndex(sheet => sheet.name === named) : -1;
}

/**
 * The symbol a pin belongs to, and the sheet it is drawn on.
 * @param {Part} pin
 * @param {readonly Sheet[]} sheets
 * @returns {{ sheetIndex: number, component: Part } | null}
 */
export function findSubsystemSymbol(pin, sheets) {
  const blockId = blockIdOfPin(pin);
  for (let sheetIndex = 0; sheetIndex < sheets.length; sheetIndex += 1) {
    const component = (sheets[sheetIndex].components || []).find(comp => comp.id === blockId && subsystemPart(comp) === 'block');
    if (component) return { sheetIndex, component };
  }
  return null;
}

/**
 * Where double-clicking a subsystem part goes: a symbol opens its sheet, a pin goes up to the symbol.
 * @param {Part} comp
 * @param {readonly Sheet[]} sheets
 * @returns {{ sheetIndex: number, componentId: string } | { message: string }}
 */
export function subsystemDestination(comp, sheets) {
  const part = subsystemPart(comp);
  if (part === 'block') {
    const sheetIndex = findSubsystemSheet(comp, sheets);
    if (sheetIndex < 0) return { message: `Subsystem "${subsystemName(comp)}" has no sheet with its pins` };
    const pin = (sheets[sheetIndex].components || []).find(item => subsystemPart(item) === 'pin' && blockIdOfPin(item) === comp.id);
    return { sheetIndex, componentId: pin?.id || '' };
  }
  if (part === 'pin') {
    const found = findSubsystemSymbol(comp, sheets);
    if (!found) return { message: 'This pin belongs to no subsystem symbol' };
    return { sheetIndex: found.sheetIndex, componentId: found.component.id };
  }
  return { message: 'Not part of a subsystem' };
}

/**
 * The note drawn inside a subsystem symbol: the sheet it opens. A pin's label already names its
 * subsystem and number, so a pin has no note.
 * @param {Part} comp
 * @param {readonly Sheet[]} sheets
 */
export function subsystemBadgeText(comp, sheets) {
  if (subsystemPart(comp) !== 'block') return '';
  const index = findSubsystemSheet(comp, sheets);
  return index >= 0 ? `▼ ${sheets[index].name || `Sheet ${index + 1}`}` : '';
}

/**
 * @param {Part} comp
 * @returns {{ left: number, top: number, right: number, bottom: number }}
 */
function boundsOf(comp) {
  const x = Number(comp.x) || 0;
  const y = Number(comp.y) || 0;
  return { left: x, top: y, right: x + (Number(comp.width) || 80), bottom: y + (Number(comp.height) || 40) };
}

/** @param {Part[]} comps */
function boundsOfAll(comps) {
  const all = comps.map(boundsOf);
  return {
    left: Math.min(...all.map(b => b.left)),
    top: Math.min(...all.map(b => b.top)),
    right: Math.max(...all.map(b => b.right)),
    bottom: Math.max(...all.map(b => b.bottom))
  };
}

/** @param {Part} comp */
const centerOf = comp => {
  const b = boundsOf(comp);
  return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
};

/** @param {Wire} conn the wire with its old route dropped */
function unrouted(conn) {
  const next = { ...conn };
  for (const key of ROUTE_KEYS) delete next[key];
  return next;
}

/**
 * Collapse components of one sheet into a subsystem. They move, with every wire between them, to a
 * new sheet; a subsystem symbol takes their place. Each wire that crossed the edge of the selection is
 * split at the symbol: the part outside runs to a new port on the symbol and keeps the wire's circuit
 * data (cable, impedance, phases), and the part inside runs from a new pin with the same number. The
 * wire's owner, direction and ports are kept, so the studies, which join the two parts again, see
 * the drawing exactly as it was.
 *
 * @param {{
 *   sheets: readonly Sheet[],
 *   sheetIndex: number,
 *   componentIds: readonly string[],
 *   name: string,
 *   makeId: () => string
 * }} options
 * @returns {{ sheets: Sheet[], blockId: string, sheetIndex: number, pins: number } | { error: string }}
 */
export function groupIntoSubsystem({ sheets, sheetIndex, componentIds, name, makeId }) {
  const source = sheets[sheetIndex];
  if (!source) return { error: 'No sheet to group on' };
  const title = String(name || '').trim();
  if (!title) return { error: 'Give the subsystem a name' };
  if (sheets.some(sheet => sheet.name === title)) return { error: `A sheet named "${title}" already exists` };
  const chosen = new Set(componentIds);
  /** @type {Part[]} */
  const components = JSON.parse(JSON.stringify(source.components || []));
  const inside = components.filter(comp => chosen.has(comp.id));
  if (!inside.length) return { error: 'Select the components to group first' };
  if (inside.some(comp => subsystemPart(comp) === 'pin')) return { error: 'A subsystem pin cannot be grouped into another subsystem; group from the parent sheet' };
  const outside = components.filter(comp => !chosen.has(comp.id));
  const byId = new Map(components.map(comp => [comp.id, comp]));
  const box = boundsOfAll(inside);
  const middle = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };

  /** @type {{ owner: Part, conn: Wire, inner: Part, outer: Part, above: boolean }[]} */
  const crossing = [];
  for (const owner of components) {
    for (const conn of owner.connections || []) {
      const far = byId.get(String(conn.target ?? ''));
      if (!far || chosen.has(owner.id) === chosen.has(far.id)) continue;
      const [inner, outer] = chosen.has(owner.id) ? [owner, far] : [far, owner];
      crossing.push({ owner, conn, inner, outer, above: centerOf(outer).y < middle.y });
    }
  }
  // Number the pins along the symbol: the wires leaving upwards first, then downwards, each left to right.
  crossing.sort((a, b) => Number(b.above) - Number(a.above) || centerOf(a.outer).x - centerOf(b.outer).x);

  const blockId = makeId();
  const top = crossing.filter(wire => wire.above).length;
  const bottom = crossing.length - top;
  const width = Math.max(120, PORT_SPACING * (Math.max(top, bottom) + 1));
  /** @type {{ x: number, y: number }[]} */
  const ports = crossing.map((wire, index) => wire.above
    ? { x: (width * (index + 1)) / (top + 1), y: 0 }
    : { x: (width * (index - top + 1)) / (bottom + 1), y: BLOCK_HEIGHT });
  /** @type {Part} */
  const block = {
    id: blockId,
    type: 'subsystem',
    subtype: 'subsystem_block',
    label: title,
    x: Math.round(middle.x - width / 2),
    y: Math.round(middle.y - BLOCK_HEIGHT / 2),
    width,
    height: BLOCK_HEIGHT,
    rotation: 0,
    flipped: false,
    ports,
    props: { sheet: title, notes: '' },
    connections: []
  };

  /** @type {Part[]} */
  const pins = [];
  const used = new Set();
  crossing.forEach((wire, index) => {
    const number = index + 1;
    const anchor = centerOf(wire.inner);
    let x = Math.round(anchor.x - PIN_SIZE / 2);
    while (used.has(`${wire.above}:${x}`)) x += PIN_SPACING;
    used.add(`${wire.above}:${x}`);
    /** @type {Part} */
    const pin = {
      id: makeId(),
      type: 'subsystem',
      subtype: 'subsystem_pin',
      label: `${title} pin ${number}`,
      x,
      y: wire.above ? Math.round(box.top - PIN_SIZE - 80) : Math.round(box.bottom + 40),
      width: PIN_SIZE,
      height: PIN_SIZE,
      rotation: 0,
      flipped: false,
      ports: [wire.above ? { x: PIN_SIZE / 2, y: PIN_SIZE } : { x: PIN_SIZE / 2, y: 0 }],
      props: { subsystem_id: blockId, pin: number, notes: '' },
      connections: []
    };
    pins.push(pin);
    const port = index;
    const { owner, conn } = wire;
    const at = (owner.connections || []).indexOf(conn);
    if (owner === wire.inner) {
      // Drawn from inside: inside -> pin, and the symbol's port -> the outside end with the wire's data.
      /** @type {Wire[]} */ (owner.connections)[at] = { sourcePort: conn.sourcePort, target: pin.id, targetPort: 0 };
      /** @type {Wire[]} */ (block.connections).push({ ...unrouted(conn), sourcePort: port });
    } else {
      // Drawn from outside: outside -> the symbol's port with the wire's data, and pin -> inside.
      /** @type {Wire[]} */ (owner.connections)[at] = { ...unrouted(conn), target: blockId, targetPort: port };
      /** @type {Wire[]} */ (pin.connections).push({ sourcePort: 0, target: wire.inner.id, targetPort: conn.targetPort });
    }
  });

  const parentComponents = [...outside, block];
  const childComponents = [...inside, ...pins];
  const next = sheets.map(sheet => ({ ...sheet }));
  next[sheetIndex] = { ...source, components: parentComponents, connections: mirror(parentComponents) };
  next.push({
    name: title,
    components: childComponents,
    connections: mirror(childComponents),
    layers: JSON.parse(JSON.stringify(source.layers || []))
  });
  return { sheets: next, blockId, sheetIndex: next.length - 1, pins: pins.length };
}

/**
 * Give a subsystem symbol that has no sheet yet (one placed from the palette) its sheet: a new sheet,
 * named after the symbol, with one pin for each of its ports.
 *
 * @param {{ sheets: readonly Sheet[], blockId: string, makeId: () => string }} options
 * @returns {{ sheets: Sheet[], sheetIndex: number } | { error: string }}
 */
export function createSubsystemSheet({ sheets, blockId, makeId }) {
  const parentIndex = sheets.findIndex(sheet => (sheet.components || []).some(comp => comp.id === blockId && subsystemPart(comp) === 'block'));
  if (parentIndex < 0) return { error: 'Subsystem symbol not found' };
  const block = /** @type {Part} */ ((sheets[parentIndex].components || []).find(comp => comp.id === blockId));
  if (findSubsystemSheet(block, sheets) >= 0) return { error: `Subsystem "${subsystemName(block)}" already has a sheet` };
  const base = subsystemName(block) || 'Subsystem';
  let name = base;
  for (let n = 2; sheets.some(sheet => sheet.name === name); n += 1) name = `${base} (${n})`;
  const ports = Array.isArray(block.ports) && block.ports.length ? block.ports : [{ x: 0, y: 0 }];
  const height = Number(block.height) || BLOCK_HEIGHT;
  /** @type {Part[]} */
  const pins = ports.map((port, index) => {
    const up = Number(port.y) < height / 2;
    return {
      id: makeId(),
      type: 'subsystem',
      subtype: 'subsystem_pin',
      label: `${name} pin ${index + 1}`,
      x: 100 + index * (PIN_SIZE + 60),
      y: up ? 80 : 320,
      width: PIN_SIZE,
      height: PIN_SIZE,
      rotation: 0,
      flipped: false,
      ports: [up ? { x: PIN_SIZE / 2, y: PIN_SIZE } : { x: PIN_SIZE / 2, y: 0 }],
      props: { subsystem_id: blockId, pin: index + 1, notes: '' },
      connections: []
    };
  });
  const next = sheets.map(sheet => ({ ...sheet }));
  next[parentIndex] = {
    ...sheets[parentIndex],
    components: (sheets[parentIndex].components || []).map(comp => (comp.id === blockId ? { ...comp, props: { ...(comp.props || {}), sheet: name } } : comp))
  };
  next.push({ name, components: pins, connections: [], layers: [] });
  return { sheets: next, sheetIndex: next.length - 1 };
}

/**
 * Put a subsystem's contents back in place of its symbol, joining each port's two wires into one
 * again (the join the studies make), and remove its sheet when nothing else is left on it.
 *
 * @param {{ sheets: readonly Sheet[], blockId: string }} options
 * @returns {{ sheets: Sheet[], sheetIndex: number } | { error: string }}
 */
export function ungroupSubsystem({ sheets, blockId }) {
  const parentIndex = sheets.findIndex(sheet => (sheet.components || []).some(comp => comp.id === blockId && subsystemPart(comp) === 'block'));
  if (parentIndex < 0) return { error: 'Subsystem symbol not found' };
  const parent = sheets[parentIndex];
  const block = /** @type {Part} */ ((parent.components || []).find(comp => comp.id === blockId));
  const childIndex = findSubsystemSheet(block, sheets);
  if (childIndex < 0 || childIndex === parentIndex) return { error: `Subsystem "${subsystemName(block)}" has no sheet of its own to ungroup` };
  const child = sheets[childIndex];
  /** @type {Part[]} */
  const contents = JSON.parse(JSON.stringify(child.components || []));
  const ownPins = contents.filter(comp => subsystemPart(comp) === 'pin' && blockIdOfPin(comp) === blockId);
  const placed = contents.filter(comp => !ownPins.includes(comp));
  // Centre the contents where the symbol stood.
  if (placed.length) {
    const box = boundsOfAll(placed);
    const target = centerOf(block);
    const dx = Math.round(target.x - (box.left + box.right) / 2);
    const dy = Math.round(target.y - (box.top + box.bottom) / 2);
    placed.forEach(comp => { comp.x = (Number(comp.x) || 0) + dx; comp.y = (Number(comp.y) || 0) + dy; });
  }
  const combined = [...JSON.parse(JSON.stringify(parent.components || [])), ...contents];
  const { components, issues } = joinSubsystemPorts(combined, blockId);
  if (issues.length) return { error: issues.map(issue => issue.message).join(' ') };
  // A port or pin with no wire is a dead end with nothing to join; anything still wired is not.
  const leftover = components.filter(comp => comp.id === blockId || (subsystemPart(comp) === 'pin' && blockIdOfPin(comp) === blockId));
  const leftoverIds = new Set(leftover.map(comp => comp.id));
  const stillWired = components.some(comp => (leftoverIds.has(comp.id) && (comp.connections || []).length)
    || (comp.connections || []).some(conn => leftoverIds.has(String(conn.target ?? ''))));
  if (stillWired) return { error: `Subsystem "${subsystemName(block)}" has a port and pin that cannot be joined into one wire; fix them before ungrouping` };
  const merged = components.filter(comp => !leftoverIds.has(comp.id));
  const next = sheets.map(sheet => ({ ...sheet }));
  next[parentIndex] = { ...parent, components: merged, connections: mirror(merged) };
  next.splice(childIndex, 1);
  return { sheets: next, sheetIndex: childIndex < parentIndex ? parentIndex - 1 : parentIndex };
}
