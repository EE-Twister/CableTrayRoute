// @ts-check
// DXF import for the One-Line: reads an ASCII DXF drawing and turns it into the diagram
// shape the JSON import already accepts. Block inserts become components (the block name
// or layer picks the library symbol), nearby text becomes the label, and lines or
// polylines that end on two components become a connection between them.
//
// This is a best-effort conversion of a drafted drawing, not a lossless round trip, so
// every guess is reported in `warnings` and nothing about ratings or studies is assumed.
// Binary DXF and DWG are not read.

/**
 * @typedef {{ type: 'LINE' | 'LWPOLYLINE' | 'INSERT' | 'TEXT', layer: string, points: { x: number, y: number }[], name?: string, text?: string }} DxfEntity
 * @typedef {{ id: string, type: string, subtype: string, label: string, x: number, y: number, width: number, height: number, props: Record<string, any>, connections: { target: string, sourcePort: number, targetPort: number }[] }} ImportedComponent
 * @typedef {{ components: ImportedComponent[], warnings: string[], scale: number, entityCounts: Record<string, number>, connectionCount: number }} DxfImportResult
 */

/** Keyword (matched against the block name, then the layer) to the library type and subtype. First match wins. */
const SYMBOL_RULES = Object.freeze([
  { pattern: /(^|[^a-z])(bus|busbar|swbd|swgr|switchgear)([^a-z]|$)/i, type: 'bus', subtype: 'bus' },
  { pattern: /(transformer|xfmr|xfmer|trafo|tx\d*)/i, type: 'transformer', subtype: 'two_winding' },
  { pattern: /(utility|grid|source|supply)/i, type: 'utility_source', subtype: 'utility' },
  { pattern: /(generator|gen\d*|genset)/i, type: 'generator', subtype: 'synchronous' },
  { pattern: /(breaker|bkr|(^|[^a-z])(cb|acb|mccb|vcb)([^a-z]|$))/i, type: 'breaker', subtype: 'lv_cb' },
  { pattern: /(fuse)/i, type: 'fuse', subtype: 'class_rk1' },
  { pattern: /(disconnect|switch|\bdsw\b|\bats\b)/i, type: 'switch', subtype: 'non_fused_disconnect' },
  { pattern: /(motor|mtr)/i, type: 'motor_load', subtype: 'motor_load' },
  { pattern: /(vfd|drive)/i, type: 'motor_controller', subtype: 'vfd' },
  { pattern: /(capacitor|cap\b)/i, type: 'shunt_capacitor_bank', subtype: 'shunt_capacitor_bank' },
  { pattern: /(panel|mcc|\bdp\b|\blp\b)/i, type: 'panel', subtype: 'panel' },
  { pattern: /(load)/i, type: 'static_load', subtype: 'static_load' }
]);

const DEFAULT_SIZE = Object.freeze({ width: 60, height: 60 });
const BUS_SIZE = Object.freeze({ width: 200, height: 20 });
/** The imported extent is scaled into this range, in diagram units, so a drawing in metres or millimetres is usable. */
const TARGET_EXTENT = Object.freeze({ min: 400, max: 6000, fit: 1600 });
/** A line end within this distance of a component's box (diagram units) counts as touching it, at least. */
const SNAP_DISTANCE = 30;
/** The snap also grows with the drawing: this fraction of the typical gap between neighbouring components. */
const SNAP_SPACING_FRACTION = 0.15;
/** A text label this close to a component's centre (diagram units) names it. */
const LABEL_RADIUS = 120;

/**
 * Group-code/value pairs of an ASCII DXF, from the ENTITIES section only.
 *
 * @param {string} text
 * @returns {{ code: number, value: string }[]}
 */
function entityPairs(text) {
  const lines = String(text || '').split(/\r\n|\r|\n/);
  /** @type {{ code: number, value: string }[]} */
  const pairs = [];
  let inEntities = false;
  let sectionName = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = lines[i + 1].trim();
    if (!Number.isFinite(code)) continue;
    if (code === 0 && value === 'SECTION') { sectionName = true; continue; }
    if (sectionName && code === 2) { inEntities = value === 'ENTITIES'; sectionName = false; continue; }
    if (code === 0 && value === 'ENDSEC') { inEntities = false; continue; }
    if (inEntities) pairs.push({ code, value });
  }
  return pairs;
}

/**
 * @param {string} text ASCII DXF
 * @returns {DxfEntity[]}
 */
export function parseDxfEntities(text) {
  /** @type {DxfEntity[]} */
  const entities = [];
  /** @type {DxfEntity | null} */
  let current = null;
  /** @type {{ x?: number, y?: number }} */
  let pending = {};
  const flushPoint = () => {
    if (current && pending.x !== undefined && pending.y !== undefined) current.points.push({ x: pending.x, y: pending.y });
    pending = {};
  };
  const finish = () => {
    if (!current) return;
    flushPoint();
    entities.push(current);
    current = null;
  };
  for (const { code, value } of entityPairs(text)) {
    if (code === 0) {
      finish();
      if (value === 'LINE' || value === 'LWPOLYLINE' || value === 'INSERT' || value === 'TEXT' || value === 'MTEXT') {
        current = { type: value === 'MTEXT' ? 'TEXT' : value, layer: '0', points: [] };
      }
      continue;
    }
    if (!current) continue;
    const number = Number(value);
    if (code === 8) current.layer = value;
    else if (code === 2) current.name = value;
    else if (code === 1) current.text = value.replace(/\\P/g, ' ').replace(/\{[^}]*;|[{}]/g, '').trim();
    else if ((code === 10 || code === 11) && Number.isFinite(number)) {
      // A polyline repeats 10/20 per vertex; a LINE uses 10/20 then 11/21.
      if (code === 10 && current.type === 'LWPOLYLINE') flushPoint();
      if (code === 11 && current.type === 'LINE') flushPoint();
      pending.x = number;
    } else if ((code === 20 || code === 21) && Number.isFinite(number)) pending.y = number;
  }
  finish();
  return entities;
}

/**
 * The library type for a block, by its name and then its layer.
 *
 * @param {string} blockName
 * @param {string} layer
 * @returns {{ type: string, subtype: string } | null}
 */
export function classifySymbol(blockName, layer) {
  for (const source of [blockName, layer]) {
    if (!source) continue;
    const rule = SYMBOL_RULES.find(candidate => candidate.pattern.test(source));
    if (rule) return { type: rule.type, subtype: rule.subtype };
  }
  return null;
}

/** @param {{ x: number, y: number }[]} points */
function extent(points) {
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/**
 * @param {string} text ASCII DXF
 * @param {{ idPrefix?: string }} [options]
 * @returns {DxfImportResult}
 */
export function importDxf(text, options = {}) {
  return importEntities(parseDxfEntities(text), options);
}

/**
 * Convert drawing entities (from a DXF or any other source in the same shape) into components.
 *
 * @param {DxfEntity[]} entities
 * @param {{ idPrefix?: string }} [options]
 * @returns {DxfImportResult}
 */
export function importEntities(entities, { idPrefix = 'DXF' } = {}) {
  /** @type {Record<string, number>} */
  const entityCounts = {};
  for (const entity of entities) entityCounts[entity.type] = (entityCounts[entity.type] || 0) + 1;
  /** @type {string[]} */
  const warnings = [];
  const inserts = entities.filter(entity => entity.type === 'INSERT' && entity.points.length);
  const buses = entities.filter(entity => (entity.type === 'LINE' || entity.type === 'LWPOLYLINE') && entity.points.length >= 2 && classifySymbol('', entity.layer)?.type === 'bus');
  const wires = entities.filter(entity => (entity.type === 'LINE' || entity.type === 'LWPOLYLINE') && entity.points.length >= 2 && !buses.includes(entity));
  const texts = entities.filter(entity => entity.type === 'TEXT' && entity.text && entity.points.length);
  if (!inserts.length && !buses.length) {
    return { components: [], warnings: ['No block inserts or bus-layer lines were found, so nothing could be imported. Draw equipment as blocks (named for the device) or put bus lines on a layer named BUS.'], scale: 1, entityCounts, connectionCount: 0 };
  }

  const everyPoint = [...inserts, ...buses, ...wires].flatMap(entity => entity.points);
  const box = extent(everyPoint);
  const span = Math.max(box.maxX - box.minX, box.maxY - box.minY, 1e-9);
  const scale = span >= TARGET_EXTENT.min && span <= TARGET_EXTENT.max ? 1 : TARGET_EXTENT.fit / span;
  if (scale !== 1) warnings.push(`Drawing units were scaled by ${Number(scale.toPrecision(4))} to fit the one-line canvas.`);
  // DXF has y pointing up; the one-line has y pointing down.
  const toDiagram = (/** @type {{ x: number, y: number }} */ point) => ({ x: Math.round((point.x - box.minX) * scale) + 80, y: Math.round((box.maxY - point.y) * scale) + 80 });

  /** @type {ImportedComponent[]} */
  const components = [];
  const nextId = (/** @type {string} */ base) => `${idPrefix}-${base}-${components.length + 1}`;
  for (const insert of inserts) {
    const symbol = classifySymbol(insert.name || '', insert.layer);
    const at = toDiagram(insert.points[0]);
    if (!symbol) warnings.push(`Block "${insert.name || '(unnamed)'}" on layer ${insert.layer} was not recognised; it was imported as a generic load. Rename the block or change its type.`);
    const resolved = symbol || { type: 'static_load', subtype: 'static_load' };
    const size = resolved.type === 'bus' ? BUS_SIZE : DEFAULT_SIZE;
    components.push({
      id: nextId(resolved.type), type: resolved.type, subtype: resolved.subtype, label: insert.name || resolved.type,
      x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height,
      props: { importedFrom: 'dxf', dxfBlock: insert.name || '', dxfLayer: insert.layer }, connections: []
    });
  }
  for (const bus of buses) {
    const a = toDiagram(bus.points[0]);
    const b = toDiagram(bus.points[bus.points.length - 1]);
    const x = Math.min(a.x, b.x);
    const y = (a.y + b.y) / 2;
    components.push({
      id: nextId('bus'), type: 'bus', subtype: 'bus', label: 'BUS', x, y: y - BUS_SIZE.height / 2,
      width: Math.max(Math.abs(a.x - b.x), BUS_SIZE.width), height: BUS_SIZE.height,
      props: { importedFrom: 'dxf', dxfLayer: bus.layer }, connections: []
    });
  }

  // Name each component from its nearest text within reach.
  const placedTexts = texts.map(entity => ({ text: /** @type {string} */ (entity.text), at: toDiagram(entity.points[0]) }));
  const usedTexts = new Set();
  for (const component of components) {
    const centre = { x: component.x + component.width / 2, y: component.y + component.height / 2 };
    let best = -1;
    let bestDistance = LABEL_RADIUS;
    placedTexts.forEach((candidate, index) => {
      if (usedTexts.has(index)) return;
      const distance = Math.hypot(candidate.at.x - centre.x, candidate.at.y - centre.y);
      if (distance <= bestDistance) { best = index; bestDistance = distance; }
    });
    if (best >= 0) {
      usedTexts.add(best);
      component.label = placedTexts[best].text;
      component.props.tag = placedTexts[best].text;
    }
  }

  // A wire becomes a connection when both ends touch a component.
  const distanceToBox = (/** @type {ImportedComponent} */ component, /** @type {{ x: number, y: number }} */ point) => {
    const dx = Math.max(component.x - point.x, 0, point.x - (component.x + component.width));
    const dy = Math.max(component.y - point.y, 0, point.y - (component.y + component.height));
    return Math.hypot(dx, dy);
  };
  // A drawing scaled up to fit the canvas spreads its components apart, so a wire that stopped a few
  // source units short of a symbol is far away in diagram units; the snap follows the spacing.
  const centre = (/** @type {ImportedComponent} */ component) => ({ x: component.x + component.width / 2, y: component.y + component.height / 2 });
  const gaps = components.map(component => Math.min(...components.filter(other => other !== component).map(other => Math.hypot(centre(component).x - centre(other).x, centre(component).y - centre(other).y))))
    .filter(Number.isFinite).sort((a, b) => a - b);
  const snap = Math.max(SNAP_DISTANCE, SNAP_SPACING_FRACTION * (gaps[Math.floor(gaps.length / 2)] || 0));
  const nearest = (/** @type {{ x: number, y: number }} */ point) => {
    let match = null;
    let best = snap;
    for (const component of components) {
      const distance = distanceToBox(component, point);
      if (distance <= best) { match = component; best = distance; }
    }
    return match;
  };
  let connectionCount = 0;
  let loose = 0;
  const seen = new Set();
  for (const wire of wires) {
    const from = nearest(toDiagram(wire.points[0]));
    const to = nearest(toDiagram(wire.points[wire.points.length - 1]));
    if (!from || !to || from === to) { loose += 1; continue; }
    const key = [from.id, to.id].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    // Source is the component drawn higher up the sheet, which is how a one-line reads.
    const [upstream, downstream] = from.y <= to.y ? [from, to] : [to, from];
    upstream.connections.push({ target: downstream.id, sourcePort: 0, targetPort: 0 });
    connectionCount += 1;
  }
  if (loose) warnings.push(`${loose} line${loose === 1 ? '' : 's'} did not end on two components and ${loose === 1 ? 'was' : 'were'} skipped.`);
  if (texts.length - usedTexts.size > 0) warnings.push(`${texts.length - usedTexts.size} text item${texts.length - usedTexts.size === 1 ? '' : 's'} were not close to a component and were left out.`);
  warnings.push('Ratings, voltages and cable data are not in the drawing. Set them in the properties panel before running studies.');
  return { components, warnings, scale, entityCounts, connectionCount };
}

/**
 * The diagram object the JSON import accepts.
 *
 * @param {string} text ASCII DXF
 * @param {{ name?: string }} [options]
 */
export function dxfToDiagram(text, { name = 'DXF Import' } = {}) {
  const result = importDxf(text);
  return { diagram: { activeSheet: 0, sheets: [{ name, components: result.components, connections: [] }] }, result };
}

/**
 * Convert a DXF file and import it, telling the user what came in. Nothing is imported when the
 * drawing has no usable geometry.
 *
 * @param {string} text ASCII DXF
 * @param {string} fileName
 * @param {{ importDiagram: (diagram: any) => Promise<void> | void, showToast: (message: string) => void, log?: (...args: any[]) => void }} deps
 */
export async function applyDxfImport(text, fileName, { importDiagram, showToast, log = () => {} }) {
  const { diagram, result } = dxfToDiagram(text, { name: fileName.replace(/\.dxf$/i, '') });
  if (!result.components.length) {
    showToast(result.warnings[0]);
    return;
  }
  await importDiagram(diagram);
  const notes = result.warnings.length;
  showToast(`Imported ${result.components.length} components and ${result.connectionCount} connections from DXF, with ${notes} note${notes === 1 ? '' : 's'} (see the console).`);
  result.warnings.forEach(warning => log('DXF import:', warning));
}
