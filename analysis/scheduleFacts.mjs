// @ts-check
/**
 * What a cable, tray or conduit is, read once for every page that prints or shows it.
 *
 * The schedules, samples and imported files keep the same fact under different names. Field View, the report and
 * the submittal looked for names the Raceway Schedule never writes, and showed blanks for data that was there.
 * A fact that isn't entered is null or '', never a guess.
 */
import { cableFrom, cableLengthFt, cableRunCount, cableTo, racewayLengthFt } from './cableScheduleFields.mjs';
import { cableOutsideDiameterIn } from './conduitFill.mjs';
import { cableRacewayPlaces, fieldValue } from './racewayAssignments.mjs';
import { cableConductorCount, cableConductorSize, cableVoltageRatingV, trayInsideWidthIn, trayUsableDepthIn } from './trayFill.mjs';
import { conductorMaterialOf } from '../utils/conductorSize.mjs';

/** @param {any} record @param {string[]} names */
const text = (record, names) => String(fieldValue(record, names) ?? '').trim();
/** @param {number} value */
const shown = value => Number(value.toFixed(2));

/** @param {any} record @param {'start'|'end'} side @returns {string} an entered name, else the coordinates in feet */
function endOf(record, side) {
  const named = text(record, side === 'start' ? ['from', 'from_tag'] : ['to', 'to_tag']);
  if (named) return named;
  const point = Array.isArray(record?.[side]) ? record[side] : [record?.[`${side}_x`], record?.[`${side}_y`], record?.[`${side}_z`]];
  if (point.some((/** @type {any} */ value) => value === '' || value === null || value === undefined || !Number.isFinite(Number(value)))) return '';
  return `(${point.slice(0, 3).map((/** @type {any} */ value) => shown(Number(value))).join(', ')})`;
}

/** @param {any} raceway */
const lengthOf = raceway => {
  const length = racewayLengthFt(raceway);
  return length > 0 ? shown(length) : null;
};

/**
 * @param {any} tray
 * @returns {{ id: string, type: string, widthIn: number|null, depthIn: number|null, size: string, material: string, from: string, to: string, lengthFt: number|null }}
 */
export function trayFacts(tray) {
  const widthIn = trayInsideWidthIn(tray || {});
  const depthIn = trayUsableDepthIn(tray || {});
  return {
    id: text(tray, ['tray_id', 'trayId', 'id', 'tag', 'name']),
    // `type` on a stored tray can be the kind of raceway, not its construction.
    type: text(tray, ['tray_type', 'trayType', 'construction']) || text(tray, ['type']).replace(/^tray$/i, ''),
    widthIn,
    depthIn,
    size: [widthIn, depthIn].filter(Boolean).join(' × '),
    material: text(tray, ['material', 'tray_material']),
    from: endOf(tray, 'start'),
    to: endOf(tray, 'end'),
    lengthFt: lengthOf(tray),
  };
}

/** @param {any} conduit */
export function conduitFacts(conduit) {
  return {
    id: text(conduit, ['conduit_id', 'conduitId', 'id', 'tag', 'tray_id']),
    type: text(conduit, ['conduit_type', 'conduitType', 'type', 'material']),
    size: text(conduit, ['trade_size', 'tradeSize', 'size']),
    material: text(conduit, ['material', 'conduit_material']),
    from: endOf(conduit, 'start'),
    to: endOf(conduit, 'end'),
    lengthFt: lengthOf(conduit),
  };
}

/** @param {any} cable */
export function cableFacts(cable) {
  const places = cableRacewayPlaces(cable);
  const size = cableConductorSize(cable || {});
  const lengthFt = cableLengthFt(cable);
  return {
    id: text(cable, ['tag', 'name', 'cable_id', 'id']),
    type: text(cable, ['cable_type', 'type']),
    from: cableFrom(cable),
    to: cableTo(cable),
    conductors: cableConductorCount(cable || {}),
    size,
    material: conductorMaterialOf(text(cable, ['conductor_material', 'material']), size),
    insulation: text(cable, ['insulation_type', 'insulation']),
    sets: cableRunCount(cable),
    lengthFt: lengthFt > 0 ? shown(lengthFt) : null,
    diameterIn: cableOutsideDiameterIn(cable),
    voltageRatingV: cableVoltageRatingV(cable || {}),
    raceways: places.ids,
    /** Where the raceways come from: 'Cable Schedule', 'Optimal Route' or ''. */
    racewaySource: places.source,
  };
}
