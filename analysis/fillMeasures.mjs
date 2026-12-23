// @ts-check
/**
 * The names of the "fill" numbers. One tray has several true ones, and shown without a name they look like a mistake:
 * TR-PWR-101 of the sample is 5.2% filled by area, uses 17.5% of its NEC allowance and 26.5% of its routing capacity.
 *
 *   trayFillMeasures(tray, cables, { fillLimitPct: 40 })
 *   // [{ key: 'allowance', name: 'NEC 392.22 allowance used', meaning: '...', value: 17.5, unit: '%', limit: 100 }, ...]
 */
import { cableOutsideDiameterIn, physicalCableCount } from './conduitFill.mjs';
import { cablesAssignedToTray, evaluateTrayFillWithCompartments, summarizeTrayFillResult, trayInsideWidthIn, trayUsableDepthIn } from './trayFill.mjs';
import { trayPlanningAllowance } from './trayAllowance.mjs';

/** @typedef {'allowance'|'crossSection'|'routing'|'entered'|'conduit'|'loadClass'} FillMeasureKey */

/** @type {Readonly<Record<FillMeasureKey, { name: string, meaning: string }>>} */
export const FILL_MEASURES = Object.freeze({
  allowance: {
    name: 'NEC 392.22 allowance used',
    meaning: 'How much of the cable area or width that NEC 392.22 allows in this tray is taken. 100% is the code limit.',
  },
  crossSection: {
    name: 'Cross-section filled',
    meaning: 'The area of the cables divided by the inside width times the depth. It is a planning number, not the code limit.',
  },
  routing: {
    name: 'Routing capacity used',
    meaning: 'The area of the cables as a share of the most that Optimal Route plans for this tray: its NEC allowance by width, or the project’s fill limit where that is less. At 100% it sends no more cables here.',
  },
  entered: {
    name: 'Fill entered in the Raceway Schedule',
    meaning: 'The fill area typed for this tray, divided by the inside width times the depth. It does not follow the cables.',
  },
  conduit: {
    name: 'Conduit area filled',
    meaning: 'The area of the cables divided by the inside area of the conduit. NEC Chapter 9, Table 1 allows 53% for one cable, 31% for two and 40% for more.',
  },
  loadClass: {
    name: 'Load class used',
    meaning: 'The weight of the cables divided by the load that the tray class carries at its span. It is about strength, not space.',
  },
});

/** @param {any} value */
const positive = value => (String(value ?? '').trim() !== '' && Number(value) > 0 ? Number(value) : null);

/**
 * @typedef {{ key: FillMeasureKey, name: string, meaning: string, value: number|null, unit: string, limit: number|null, reason: string }} FillMeasure
 * `value` is null with a `reason` when it can't be worked out. `limit` is in the same percent as `value`.
 */

/**
 * Every fill number of one tray, by name.
 * @param {any} tray
 * @param {any[]} cables the Cable Schedule, or the cables already known to lie in the tray with `assigned: true`
 * @param {{ fillLimitPct?: number, assigned?: boolean }} [options] the project's fill limit, designLimits().fillLimitPct.value
 * @returns {FillMeasure[]}
 */
export function trayFillMeasures(tray, cables, { fillLimitPct = 40, assigned = false } = {}) {
  const contents = assigned ? (cables || []) : cablesAssignedToTray(tray, cables || []);
  const widthIn = trayInsideWidthIn(tray || {});
  const depthIn = trayUsableDepthIn(tray || {});
  const area = widthIn && depthIn ? widthIn * depthIn : null;
  const noSize = area ? '' : 'The tray has no inside width or depth.';

  let cableArea = 0;
  /** @type {string[]} */
  const noDiameter = [];
  for (const cable of contents) {
    const diameter = cableOutsideDiameterIn(cable);
    if (!diameter) noDiameter.push(String(cable?.tag || cable?.name || cable?.id || 'a cable'));
    else cableArea += Math.PI / 4 * diameter ** 2 * physicalCableCount(cable);
  }
  const noCables = contents.length ? '' : 'No cable is assigned to this tray.';
  const missing = noDiameter.length ? `No outside diameter: ${noDiameter.join(', ')}.` : '';
  const filled = area && contents.length && !noDiameter.length ? cableArea / area * 100 : null;

  const planned = area ? Math.min(area * fillLimitPct / 100, trayPlanningAllowance(tray) ?? Infinity) : 0;

  const code = contents.length ? evaluateTrayFillWithCompartments(tray, contents) : null;
  const allowance = code?.evaluable === true && Number.isFinite(code.utilizationPercent) ? Number(code.utilizationPercent) : null;
  const typed = positive(tray?.current_fill) ?? positive(tray?.fill);

  /** @param {FillMeasureKey} key @param {number|null} value @param {number|null} limit @param {string} reason @returns {FillMeasure} */
  const measure = (key, value, limit, reason) => ({ key, ...FILL_MEASURES[key], value, unit: '%', limit, reason: value === null ? reason : '' });
  return [
    measure('allowance', allowance, 100, noCables || (code ? summarizeTrayFillResult(code) : '')),
    measure('crossSection', filled, fillLimitPct, noCables || noSize || missing),
    measure('routing', filled !== null && planned > 0 ? cableArea / planned * 100 : null, 100, noCables || noSize || missing),
    measure('entered', typed && area ? typed / area * 100 : null, fillLimitPct, typed ? noSize : 'No fill area is entered.'),
  ];
}
