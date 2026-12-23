// @ts-check
/** The drawings of the quick network: its one-line from top to bottom, and the arc seen from the side. */
import { circle, fitText, h, label, line, rect, textWidth } from '../components/svgKit.mjs';
import { dimension, enclosure, groundLine, part, symbol, worker } from '../components/sketchParts.mjs';
import { ELECTRODE_LAYOUTS } from '../../analysis/quickNetwork.mjs';
import { fieldId } from './quickForm.mjs';

/** @typedef {import('../components/inputSketch.mjs').SketchValue} SketchValue */

/** @param {string} key @param {string} text @param {string} unit @param {Record<string, any>} [more] */
const input = (key, text, unit = '', more = {}) => ({ input: `#${fieldId(key)}`, label: text, unit, ...more });
/** Drawn from the result, so it is empty until there is one. */
const result = (/** @type {string} */ text, unit = 'kA') => ({ value: '', label: text, unit, optional: true });

/**
 * How a base unit and a value in it are shown. The page hands in those of the unit setting.
 * @typedef {{ label: (base: string) => string, text: (value: number, base: string) => string }} ShownUnits
 */
/** @type {ShownUnits} */
const BASE_UNITS = { label: base => base, text: (value, base) => `${value} ${base}` };
const inUnit = (/** @type {ShownUnits} */ units, /** @type {string} */ base) => ({ unit: () => units.label(base), text: (/** @type {any} */ value) => units.text(Number(value), base) });

/** The fields of the one-line. The page sets the value of the three currents when it has them. @param {ShownUnits} [units] */
export const networkSketchFields = (units = BASE_UNITS) => ({
  known: input('known', 'What is known', '', { optional: true, choice: true }),
  knownV: input('knownV', 'Voltage at the equipment', 'V'), knownKa: input('knownKa', 'Fault current', 'kA'),
  supplyKv: input('supplyKv', 'Supply voltage', 'kV'), supplyLevel: input('supplyLevel', 'Fault level of the supply'), supplyUnit: input('supplyUnit', 'Unit', '', { optional: true, choice: true }),
  supplyXr: input('supplyXr', 'X/R of the supply', '', { optional: true }),
  hasTransformer: input('hasTransformer', 'Transformer'), xfmrKva: input('xfmrKva', 'Transformer rating', 'kVA'), xfmrZ: input('xfmrZ', 'Transformer impedance', '%', { text: (/** @type {any} */ value) => `${value}%` }),
  xfmrSecondaryV: input('xfmrSecondaryV', 'Voltage on the load side', 'V'),
  hasCable: input('hasCable', 'Cable'), cableSize: input('cableSize', 'Conductor size', '', { choice: true }), cableMaterial: input('cableMaterial', 'Conductor', '', { optional: true, choice: true }),
  cableSets: input('cableSets', 'Sets', '', { optional: true }), cableLengthFt: input('cableLengthFt', 'Cable length', '', inUnit(units, 'ft')),
  motorHp: input('motorHp', 'Motors', 'hp', { optional: true }), ratingKa: input('ratingKa', 'Interrupting rating', 'kA', { optional: true }),
  clearing: input('clearing', 'Clearing time from', '', { optional: true, choice: true }), clearingTimeS: input('clearingTimeS', 'Clearing time', 's'),
  atSupply: result('Fault at the supply'), atTransformer: result('Fault at the transformer'), atBus: result('Fault at the equipment'),
});

const AXIS = 34;
const TEXT_X = 70;

/** Words on one line, each its own part, and on a second line when they don't fit. @param {number} y @param {number} right @param {Array<[string, string, boolean?]>} words */
function flow(y, right, words) {
  let [x, line_] = [TEXT_X, 0];
  const nodes = words.filter(([, text]) => text).map(([field, text, bold = false]) => {
    const wide = textWidth(text, 13, bold);
    if (x > TEXT_X && x + wide > right) [x, line_] = [TEXT_X, line_ + 1];
    const node = part(field, label(x, y + line_ * 18, fitText(text, right - x, 13, bold), { bold, title: text }));
    x += wide + 12;
    return node;
  });
  return { nodes, height: line_ * 18 };
}

/**
 * The one-line, from the supply at the top to the equipment at the bottom, with the fault current at each point once it is known.
 * @type {import('../components/inputSketch.mjs').SketchDraw}
 */
export function drawNetwork(values, { width }) {
  /** @type {import('../components/svgKit.mjs').SvgChild[]} */
  const parts = [];
  // The page leaves out the fields of a part that isn't there, a moment after it was switched off.
  const known = values.known?.value === 'equipment' ? Boolean(values.knownKa) : !values.supplyLevel;
  const has = (/** @type {string} */ key) => values[key] && values[key].value !== null && values[key].value !== '';
  const currents = ['atSupply', 'atTransformer', 'atBus'].filter(has).map(key => textWidth(values[key].text, 13, true));
  const right = width - (currents.length ? Math.max(...currents) + 32 : 4);
  let y = 24;
  const current = (/** @type {string} */ key, /** @type {number} */ at) => {
    if (!has(key)) return;
    parts.push(h('g', { class: 'quick-fault' }, symbol('fault', right + 17, at - 5, 18), label(width - 4, at, values[key].text, { bold: true, anchor: 'end' })));
  };
  const wire = (/** @type {number} */ from, /** @type {number} */ to) => parts.push(line(AXIS, from, AXIS, to, 'sk-line'));
  const row = (/** @type {string} */ title, /** @type {Array<[string, string, boolean?]>} */ words, /** @type {number} */ top) => {
    parts.push(label(TEXT_X, top - 6, title, { className: 'sk-text--muted', size: 12 }));
    const text = flow(top + 12, right, words);
    parts.push(text.nodes);
    return text.height;
  };

  if (known && values.knownKa) {
    parts.push(part('knownKa', symbol('utility', AXIS, y, 30)));
    y += row('Everything that feeds it', [['knownKa', values.knownKa.text, true], ['knownV', `at ${values.knownV.text}`]], y);
  } else if (!known) {
    parts.push(part('supplyKv', symbol('utility', AXIS, y, 30)));
    const level = `${values.supplyLevel.raw || '?'} ${values.supplyUnit.value || 'MVA'}`;
    y += row('Supply', [['supplyKv', values.supplyKv.text, true], ['supplyLevel', level, true], ['supplyXr', has('supplyXr') ? `X/R ${values.supplyXr.text}` : '']], y);
    current('atSupply', y - 6);
  }
  let from = 39;
  y += 58;

  if (!known && values.hasTransformer.value && values.xfmrKva) {
    wire(from, y - 14);
    parts.push(part('xfmrKva', circle(AXIS, y - 5, 10, 'sk-open'), circle(AXIS, y + 7, 10, 'sk-open')));
    from = y + 17;
    y += row('Transformer', [['xfmrKva', values.xfmrKva.text, true], ['xfmrZ', values.xfmrZ.text, true], ['xfmrSecondaryV', `to ${values.xfmrSecondaryV.text}`]], y);
    current('atTransformer', y - 6);
    y += 58;
  }
  if (values.clearing?.value) {
    const text = values.clearing.value === 'device' || !values.clearingTimeS ? 'Library device' : `Clears in ${values.clearingTimeS.text}`;
    wire(from, y - 9);
    parts.push(part(values.clearing.value === 'device' ? 'clearing' : 'clearingTimeS', rect(AXIS - 9, y - 9, 18, 18, 'sk-body')));
    from = y + 9;
    parts.push(part(values.clearing.value === 'device' ? 'clearing' : 'clearingTimeS', label(TEXT_X, y + 5, text)));
    y += 46;
  }
  if (!known && values.hasCable.value && values.cableLengthFt) {
    wire(from, y - 16);
    parts.push(part('cableLengthFt', line(AXIS, y - 16, AXIS, y + 18, 'sk-cable')));
    from = y + 18;
    const sets = (values.cableSets.number || 1) > 1 ? `${values.cableSets.raw} x ` : '';
    y += row('Cable', [['cableSize', `${sets}${values.cableSize.text}`, true], ['cableLengthFt', values.cableLengthFt.text, true], ['cableMaterial', values.cableMaterial.text.toLowerCase()]], y);
    y += 58;
  }
  wire(from, y);
  parts.push(rect(10, y - 2, 48, 5, 'sk-ink'));
  y += row('Equipment', [['ratingKa', has('ratingKa') ? `Rated ${values.ratingKa.text}` : 'Fault here']], y);
  current('atBus', y + 12);
  if (!known && has('motorHp') && values.motorHp.num(0) > 0) {
    const top = y + 54;
    wire(y + 3, top - 13);
    parts.push(part('motorHp', symbol('motor', AXIS, top, 26), label(TEXT_X, top + 5, `Motors, ${values.motorHp.text} running`)));
    y = top;
  }
  return {
    height: y + 26, parts,
    description: known ? `A fault of ${values.knownKa?.text || '?'} at the equipment` : `From a supply of ${values.supplyKv.text}${values.hasTransformer.value && values.xfmrKva ? `, through a transformer of ${values.xfmrKva.text}` : ''}${values.hasCable.value && values.cableLengthFt ? `, through ${values.cableLengthFt.text} of cable` : ''}, to the equipment`,
  };
}

/** @param {ShownUnits} [units] */
export const arcSketchFields = (units = BASE_UNITS) => ({
  workingDistanceMm: input('workingDistanceMm', 'Working distance', '', inUnit(units, 'in')),
  gapMm: input('gapMm', 'Gap between conductors', 'mm'),
  electrodes: input('electrodes', 'How the conductors lie', '', { choice: true, text: (/** @type {any} */ value) => String(value) }),
  heightMm: input('heightMm', 'Enclosure height', '', { ...inUnit(units, 'in'), optional: true }),
  // From the result: the boundary in inches, as the working distance is, and in words.
  boundary: { value: '', label: 'Arc flash boundary', optional: true },
  boundaryText: { value: '', label: 'Arc flash boundary', optional: true, choice: true },
  energy: { value: '', label: 'Energy at the worker', optional: true, choice: true },
});

/** The conductors: seen from the side, upright or pointing at the worker, and on a barrier for VCBB. @param {string} layout @param {number} x @param {number} y */
function conductors(layout, x, y) {
  const level = layout === 'HCB' || layout === 'HOA';
  return h('g', {},
    level ? [-7, 0, 7].map(dy => rect(x - 26, y + dy - 1.5, 22, 3, 'sk-copper')) : rect(x - 12, y - 32, 5, 30, 'sk-copper'),
    layout === 'VCBB' ? rect(x - 20, y, 24, 4, 'sk-ink') : null);
}

/**
 * The arc from the side: the equipment, the worker at the working distance and the boundary, to scale where the space allows.
 * @type {import('../components/inputSketch.mjs').SketchDraw}
 */
export function drawArcSide(values, { width }) {
  const floor = 176;
  const shoulder = 92;
  const [boxWidth, arcX] = [width < 420 ? 48 : 64, width < 420 ? 52 : 70];
  const layout = String(values.electrodes.value || '');
  const open = ELECTRODE_LAYOUTS.find(item => item.value === layout)?.enclosed === false;
  const reach = Math.max(1, values.workingDistanceMm.num(18));
  const boundary = values.boundary.num(0);
  const room = width - arcX - 44;
  const perInch = room / Math.max(reach * 1.35, boundary * 1.02);
  // Where one distance is far longer than the other, the short one still needs room to be seen.
  const workerX = arcX + Math.min(room, Math.max(66, reach * perInch));
  const boundaryX = boundary ? arcX + Math.min(room, Math.max(24, boundary * perInch)) : 0;
  const toScale = workerX - arcX === reach * perInch && (!boundary || boundaryX - arcX === boundary * perInch);
  const inside = boundary >= reach;
  /** @type {import('../components/svgKit.mjs').SvgChild[]} */
  const parts = [];
  if (boundary) {
    parts.push(rect(arcX, 50, boundaryX - arcX, floor - 50, 'quick-hazard'), h('line', { x1: boundaryX, y1: 44, x2: boundaryX, y2: floor, class: 'quick-boundary' }));
  }
  if (!open) parts.push(part('heightMm', enclosure({ x: arcX - boxWidth, y: floor, width: boxWidth, height: 116 })));
  else parts.push(line(arcX - 30, 60, arcX - 30, floor, 'sk-line'));
  parts.push(
    part('electrodes', conductors(layout, arcX - 4, shoulder + 4)),
    symbol('fault', arcX + 4, shoulder + 8, 26),
    worker({ x: workerX + 12, y: floor, height: 108, facing: 'left' }),
    groundLine({ x1: 4, x2: width - 4, y: floor }),
    dimension({ field: 'workingDistanceMm', x1: arcX, y1: floor + 12, x2: workerX, y2: floor + 12, offset: 22, text: '' }),
    part('workingDistanceMm', label(4, floor + 54, `Working distance ${values.workingDistanceMm.text}`)),
    part('gapMm', label(4, floor + 72, `Conductors ${layout || '?'}, gap ${values.gapMm.text}`)),
  );
  if (values.energy.value) parts.push(label(4, 16, fitText(`At the worker: ${values.energy.text}`, width - 8, 13, true), { bold: true }));
  if (boundary) parts.push(label(4, 34, fitText(`Boundary ${values.boundaryText.text}${inside ? '' : ', closer than the worker'}`, width - 8)));
  return {
    height: floor + 82, parts: [...parts, toScale ? null : label(4, floor + 90, 'Not to scale.', { className: 'sk-text--muted', size: 12 })].filter(Boolean),
    ...(toScale ? {} : { height: floor + 98 }),
    description: `A worker ${values.workingDistanceMm.text} from the arc${boundary ? `, with the arc flash boundary at ${values.boundaryText.text}` : ''}`,
  };
}

