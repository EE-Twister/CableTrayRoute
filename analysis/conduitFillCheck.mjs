// @ts-check
/** How full one conduit is with the cables listed for it, and what that means. The Conduit Fill page and its tests use it. */
import { countOf, withUnit } from './answerModel.mjs';
import { FILL_MEASURES } from './fillMeasures.mjs';
import { CONDUIT_INTERNAL_AREA_IN2, conduitFillLimit, JAM_RATIO_OVALITY_FACTOR, looseConductorCount, physicalCableCount } from './conduitFill.mjs';

export const MAX_CABLES = 500;

/** "1-1/4" as 1.25. @param {string} size */
export function tradeSizeInches(size) {
  const [, whole = '0', top = '0', bottom = '1'] = `${size}`.match(/^(?:(\d+(?:\.\d+)?)(?:-|$))?(?:(\d+)\/(\d+))?$/) || [];
  return Number(whole) + Number(top) / Number(bottom);
}

/** The listed sizes of a type, smallest first. @param {string} type @returns {string[]} */
export const tradeSizesOf = type => Object.keys(/** @type {any} */ (CONDUIT_INTERNAL_AREA_IN2)[type] || {}).sort((a, b) => tradeSizeInches(a) - tradeSizeInches(b));

/**
 * @typedef {{ row: number, tag: string, odIn: number }} CircleInConduit one cable, with the number of its row in the table from 1
 * @typedef {{
 *   type: string, tradeSize: string, areaIn2: number, insideDiameterIn: number, cables: CircleInConduit[], cableCount: number, noDiameter: string[], noQuantity: string[],
 *   fillPct: number, limitPct: number, passingSize: string, passingFillPct: number | null, jamRatio: number | null, notes: string[]
 * }} ConduitCheck
 */

/**
 * @param {{ type: string, tradeSize: string, rows: any[] }} input rows of the page: tag, quantity, conductors, conductor_size, od. A quantity that is there but is not 1 or more counts nothing.
 * @returns {ConduitCheck | null} null without a listed conduit
 */
export function checkConduit({ type, tradeSize, rows }) {
  const areas = /** @type {any} */ (CONDUIT_INTERNAL_AREA_IN2)[type];
  const areaIn2 = areas?.[tradeSize];
  if (!areaIn2) return null;
  /** @type {CircleInConduit[]} */
  const cables = [];
  /** @type {string[]} */
  const noDiameter = [];
  /** @type {string[]} */
  const noQuantity = [];
  /** @type {string[]} */
  const notes = [];
  let cableCount = 0;
  rows.forEach((cable, index) => {
    const tag = cable.tag || `Cable ${index + 1}`;
    const od = parseFloat(cable.od);
    if (cable.quantity !== undefined && !(Number(cable.quantity) >= 1)) { noQuantity.push(tag); cableCount += 1; return; }
    if (!(od > 0)) { noDiameter.push(tag); cableCount += physicalCableCount(cable); return; }
    // One circle per cable: its conductors are inside its OD. The exception is a row whose OD is too
    // small to hold its conductors, which is loose single conductors with the OD of one of them.
    const loose = looseConductorCount(cable);
    if (loose > 1) notes.push(`${tag}: an OD of ${od} in is too small for ${loose} conductors of ${cable.conductor_size} in one cable, so it is counted as ${loose} single conductors of that OD.`);
    const count = Math.min(MAX_CABLES + 1, physicalCableCount(cable) * loose);
    cableCount += count;
    for (let i = 0; i < count; i += 1) cables.push({ row: index + 1, tag, odIn: od });
  });
  const cableArea = cables.reduce((sum, cable) => sum + Math.PI * (cable.odIn / 2) ** 2, 0);
  const limitPct = cableCount ? Math.round(Number(conduitFillLimit(cableCount)) * 100) : 0;
  const fillPct = cableArea / areaIn2 * 100;
  const passingSize = cables.length ? tradeSizesOf(type).find(size => cableArea / areas[size] * 100 <= limitPct) || '' : '';
  // Three cables of a like size can wedge side by side in a bend. 1.05: a bent conduit is slightly oval.
  const radius = Math.sqrt(areaIn2 / Math.PI);
  const ratios = cables.length === 3 ? cables.map(cable => JAM_RATIO_OVALITY_FACTOR * radius / (cable.odIn / 2)) : [];
  return {
    type, tradeSize, areaIn2, insideDiameterIn: 2 * radius, cables, cableCount, noDiameter, noQuantity, fillPct, limitPct, passingSize,
    passingFillPct: passingSize ? cableArea / areas[passingSize] * 100 : null,
    jamRatio: ratios.find(ratio => ratio >= 2.8 && ratio <= 3.2) ?? null, notes,
  };
}

/** @param {number} value */
const percent = value => withUnit(value, '%', 1);

/** @param {ConduitCheck} check @returns {import('./answerModel.mjs').AnswerInput} */
export function describeConduitFill(check) {
  const { type, tradeSize, fillPct, limitPct, passingSize, passingFillPct, noDiameter, noQuantity, cableCount, jamRatio } = check;
  const conduit = `${type} ${tradeSize}`;
  const over = fillPct > limitPct;
  const missing = noDiameter.length + noQuantity.length;
  const lacks = noDiameter.length ? 'diameter' : 'number of cables';
  const missed = [...noDiameter.map(label => ({ label, reason: 'no outside diameter' })), ...noQuantity.map(label => ({ label, reason: 'no number of cables' }))];
  const use = passingSize ? `The smallest ${type} that passes is ${passingSize} (${percent(Number(passingFillPct))}).` : `No ${type} in the table is large enough. Split the cables over several conduits.`;
  const why = `${limitPct}% is the limit for ${cableCount === 1 ? 'one cable' : cableCount === 2 ? 'two cables' : 'three or more cables'} (NEC Chapter 9, Table 1).`;
  const smaller = passingSize && tradeSizeInches(passingSize) < tradeSizeInches(tradeSize);
  // The limit follows from the number of cables, so without that number nothing is over yet.
  if (missing && (!over || noQuantity.length)) {
    return {
      status: 'na', headline: `Not calculated: ${missing === 1 ? `${missed[0].label} has no ${lacks}` : `${countOf(missing, 'rows')} have no ${noDiameter.length && noQuantity.length ? 'diameter or number of cables' : lacks}`}.`,
      measures: check.cables.length ? [{ label: `${FILL_MEASURES.conduit.name}, so far`, value: fillPct, unit: '%', digits: 1, max: limitPct, limitName: 'limit', status: 'na' }] : [],
      coverage: { done: check.cables.length, total: cableCount, unit: 'cables', missed },
      meaning: noDiameter.length ? 'Enter the outside diameter from the data sheet, or the conductors and size to start from a typical one.' : 'Enter how many of these cables lie in the conduit, 1 or more.',
    };
  }
  return {
    status: over ? 'fail' : jamRatio ? 'warn' : 'pass', ...(jamRatio && !over ? { label: 'Passes, can jam' } : {}),
    headline: over ? `${conduit} is over by ${(fillPct - limitPct).toFixed(1)} points: ${missing ? 'at least ' : ''}${percent(fillPct)} filled, ${limitPct}% allowed. ${use}`
      : `${conduit} passes with ${(limitPct - fillPct).toFixed(1)} points to spare: ${percent(fillPct)} filled, ${limitPct}% allowed.`,
    measures: [
      { label: FILL_MEASURES.conduit.name, value: fillPct, unit: '%', digits: 1, max: limitPct, limitName: 'limit', warnAt: 0.9 },
      ...(jamRatio ? [{ label: 'Jam ratio', value: jamRatio, digits: 2, status: /** @type {'warn'} */ ('warn'), note: 'Between 2.8 and 3.2 three cables can wedge in a bend. Take another size of conduit.' }] : []),
    ],
    coverage: { done: cableCount - missing, total: cableCount, unit: 'cables', missed },
    meaning: `${why}${!over && smaller ? ` ${use}` : ''}${over ? '' : ' Leave room if more cables are planned.'}`.trim(),
    notes: check.notes,
    next: over && passingSize ? [{ label: `Use ${type} ${passingSize}`, action: 'use-passing' }] : [],
  };
}
