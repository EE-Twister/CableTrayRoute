// @ts-check
// The drawing scale: how many real length units one pixel stands for. A
// one-line is a schematic, so most projects have none, and then the length of
// a line on the screen says nothing about the length of the cable.

import { lengthToKilometers } from '../../utils/cableImpedance.js';
import { cableLengthFt } from '../../utils/cableLength.mjs';

/** @typedef {{ unitPerPx: number, unit: string }} DiagramScale */

/** What a project without a scale stores. It is a placeholder: nobody measured anything in it. */
export const DEFAULT_DIAGRAM_SCALE = Object.freeze({ unitPerPx: 1, unit: 'in' });
const MIN_DIAGRAM_UNIT_PER_PX = 1e-6;
const MAX_DIAGRAM_UNIT_PER_PX = 1e6;
const FEET_PER_KM = 1000 / 0.3048;

const SCALE_UNITS = new Set([
  'ft', 'foot', 'feet', 'yd', 'yard', 'yards', 'mi', 'mile', 'miles',
  'm', 'meter', 'meters', 'metre', 'metres', 'km', 'kilometer', 'kilometers',
  'cm', 'centimeter', 'centimeters', 'centimetre', 'centimetres',
  'mm', 'millimeter', 'millimeters', 'millimetre', 'millimetres'
]);

/**
 * @param {any} rawScale
 * @returns {DiagramScale}
 */
export function normalizeDiagramScale(rawScale) {
  const fallback = { ...DEFAULT_DIAGRAM_SCALE };
  if (!rawScale || typeof rawScale !== 'object' || Array.isArray(rawScale)) return fallback;
  const unitPerPx = Number(rawScale.unitPerPx);
  if (!Number.isFinite(unitPerPx) || unitPerPx <= 0) return fallback;
  const clampedUnitPerPx = Math.min(Math.max(unitPerPx, MIN_DIAGRAM_UNIT_PER_PX), MAX_DIAGRAM_UNIT_PER_PX);
  const unit = typeof rawScale.unit === 'string' && rawScale.unit.trim() ? rawScale.unit.trim() : fallback.unit;
  return { unitPerPx: clampedUnitPerPx, unit };
}

/**
 * True when the drawing is to scale. Inches do not count: that is the unit the
 * app writes on its own when a scale is missing.
 * @param {any} scale
 */
export function isDiagramToScale(scale) {
  return Number(scale?.unitPerPx) > 0 && SCALE_UNITS.has(String(scale?.unit ?? '').trim().toLowerCase());
}

/**
 * The real length of a line on the drawing, in feet as the Cable Schedule
 * keeps it; null when the drawing has no scale.
 * @param {unknown} pixels
 * @param {any} scale
 * @returns {number | null}
 */
export function drawnLengthFt(pixels, scale) {
  const length = Number(pixels);
  if (!(length > 0) || !isDiagramToScale(scale)) return null;
  const km = lengthToKilometers(length * Number(scale.unitPerPx), scale.unit);
  return km === null ? null : km * FEET_PER_KM;
}

/** @param {any} cable */
export function slackFactor(cable) {
  const slackPct = parseFloat(cable?.slack_pct);
  return 1 + (Number.isFinite(slackPct) ? Math.max(0, slackPct) : 0) / 100;
}

/**
 * The length of a drawn cable in feet: the typed one, else the line measured
 * to the drawing's scale with its slack, else the length the cable came with.
 * @param {any} cable
 * @param {any} wire the line it is drawn as
 * @param {any} scale
 * @returns {number} 0 when it is not known
 */
export function drawnCableLengthFt(cable, wire, scale) {
  const stored = parseFloat(cable?.length);
  if (cable?.manual_length && !Number.isNaN(stored)) return stored;
  const measured = drawnLengthFt(wire?.length, scale);
  if (measured !== null) return measured * slackFactor(cable);
  return cableLengthFt(cable);
}
