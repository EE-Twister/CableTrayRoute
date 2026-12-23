// @ts-check
// Sequence of operation for a fault on the one-line: which protective devices lie between
// the fault and its source, how long each takes to operate at the fault current, which one
// clears first, and whether the devices upstream of it stay selective (wait long enough).
//
// This is a screening view. Each device is timed on the curve that Time-Current Curves and Arc
// Flash use for it: the catalog curve with the trip settings saved for the device. It does not
// model zone-selective interlocking, transformer inrush or arc-flash incident energy, and a
// device without a curve is reported rather than assumed.

import { evaluateTimeCurrentCurve } from './timeCurrentCurve.mjs';
import { scaleCurve } from './tccUtils.js';
import { deviceHasCurveData } from './tcc/deviceCurveData.mjs';
import { componentTripSettings } from './tcc/tripSettingsModel.mjs';
import { isSwitchOpen } from './switchState.mjs';
import { joinSheetLinks } from './sheetLinkJoin.mjs';
import { currentReferralRatio, formatVoltage } from './tcc/voltageReferralModel.mjs';

/**
 * @typedef {{ id: string, connections?: { target: string }[], props?: Record<string, any>, [key: string]: any }} SequenceComponent
 * @typedef {{ current: number, time: number }[]} Curve
 * @typedef {{ id?: string, name?: string, curve?: Curve | null, [key: string]: any }} SequenceDevice
 * @typedef {'operates' | 'below-pickup' | 'no-curve' | 'no-device' | 'no-voltage'} DeviceStatus
 * @typedef {{
 *   order: number, componentId: string, tag: string, deviceName: string, distance: number,
 *   timeSec: number | null, status: DeviceStatus, selective: boolean | null, note: string, generic?: boolean, currentA?: number | null, meltSec?: number
 * }} SequenceRow
 */

/** The coordination time interval a device must wait beyond the one below it, in seconds. */
export const DEFAULT_COORDINATION_MARGIN_S = 0.1;

/** Typical thermal-magnetic trip shape as multiples of the device rating: thermal region, then instantaneous at 10x. */
const GENERIC_MULTIPLES = Object.freeze([[1.35, 3600], [2, 300], [3, 80], [5, 25], [8, 10], [10, 0.02], [20, 0.01]]);

/**
 * A generic inverse-time curve for a breaker of the given rating, for screening when the catalog
 * has no manufacturer curve. It is not manufacturer data and is reported as generic.
 *
 * @param {number} ratingA
 * @returns {{ current: number, time: number }[]}
 */
export function genericBreakerCurve(ratingA) {
  return GENERIC_MULTIPLES.map(([multiple, time]) => ({ current: multiple * ratingA, time }));
}

/**
 * The curves of a device at its trip settings. A breaker or relay has one. A fuse clears on its total-clearing
 * curve and holds, for a device below it, only until its minimum-melting curve.
 *
 * @param {SequenceDevice | null | undefined} device
 * @param {Record<string, any>} settings
 * @returns {{ clearing: Curve, melting: Curve | null } | null} null without a curve
 */
function operatingCurves(device, settings) {
  if (!device || !deviceHasCurveData(device)) return null;
  const scaled = scaleCurve(device, settings);
  const fuse = /fuse/i.test(String(device.type ?? ''));
  const clearing = fuse ? scaled.maxCurve : scaled.curve;
  return clearing?.length >= 2 ? { clearing, melting: fuse ? scaled.minCurve : null } : null;
}

/** Only a breaker has a generic curve to fall back on. @param {SequenceComponent} comp @param {SequenceDevice | null | undefined} device */
const isBreaker = (comp, device) => /breaker|_cb$|^m?ccb$/i.test(String(device?.type || comp.type || ''));

/** @param {SequenceComponent} comp */
function tagOf(comp) {
  return String(comp.tag || comp.ref || comp.label || comp.id);
}

/**
 * The shortest chain of components from a fault back to a source, nearest the fault first,
 * not passing through open devices.
 *
 * @param {readonly SequenceComponent[]} components
 * @param {string} faultId
 * @param {{ isSource: (comp: SequenceComponent) => boolean, isOpen?: (comp: SequenceComponent) => boolean }} deps
 * @returns {{ path: SequenceComponent[], sourceId: string | null }}
 */
export function upstreamPath(components, faultId, { isSource, isOpen = defaultIsOpen }) {
  const byId = new Map(components.map(comp => [comp.id, comp]));
  /** @type {Map<string, string[]>} */
  const feeders = new Map();
  for (const comp of components) {
    for (const connection of comp.connections || []) {
      if (!byId.has(connection.target)) continue;
      if (!feeders.has(connection.target)) feeders.set(connection.target, []);
      /** @type {string[]} */ (feeders.get(connection.target)).push(comp.id);
    }
  }
  /** @type {Map<string, string | null>} */
  const previous = new Map([[faultId, null]]);
  const queue = [faultId];
  let sourceId = null;
  while (queue.length && sourceId === null) {
    const id = /** @type {string} */ (queue.shift());
    for (const feederId of feeders.get(id) || []) {
      if (previous.has(feederId)) continue;
      const feeder = /** @type {SequenceComponent} */ (byId.get(feederId));
      if (isOpen(feeder)) continue;
      previous.set(feederId, id);
      if (isSource(feeder)) {
        sourceId = feederId;
        break;
      }
      queue.push(feederId);
    }
  }
  if (sourceId === null) return { path: [], sourceId: null };
  /** @type {SequenceComponent[]} */
  const path = [];
  /** @type {string | null | undefined} */
  let cursor = sourceId;
  // Each predecessor link points one step toward the fault, so following them from the source
  // reaches the fault; reversed, the chain starts at the fault and runs out toward the source.
  const chain = [];
  while (cursor !== null && cursor !== undefined) {
    chain.push(cursor);
    cursor = previous.get(cursor);
  }
  chain.reverse();
  for (const id of chain) if (id !== faultId) path.push(/** @type {SequenceComponent} */ (byId.get(id)));
  return { path, sourceId };
}

/** @param {SequenceComponent} comp */
function defaultRating(comp) {
  return Number(comp.protectiveDevice?.continuousCurrentA ?? comp.props?.trip_rating_a ?? comp.props?.frame_a) || null;
}

/** @param {SequenceComponent | undefined} comp */
function isTransformer(comp) {
  return /transformer/i.test(String(comp?.type || ''));
}

/** @param {SequenceComponent} comp */
function defaultIsOpen(comp) {
  return isSwitchOpen(comp);
}

/**
 * Times every device on the path from the fault to its source at the current that passes through it.
 * `faultCurrentA` is in amps at the faulted location. A device on the other side of a transformer carries
 * it times V_fault / V_device, so a 30 kA fault at 480 V is 1.04 kA through a 13.8 kV fuse. `voltageOf`
 * gives a component's system voltage in volts, and `settingsOf` the trip settings saved for it.
 *
 * @param {{
 *   components: readonly SequenceComponent[],
 *   faultId: string,
 *   faultCurrentA: number,
 *   isSource: (comp: SequenceComponent) => boolean,
 *   isProtective: (comp: SequenceComponent) => boolean,
 *   resolveDevice: (comp: SequenceComponent) => SequenceDevice | null | undefined,
 *   settingsOf?: (comp: SequenceComponent) => Record<string, any>,
 *   isOpen?: (comp: SequenceComponent) => boolean,
 *   resolveRating?: (comp: SequenceComponent) => number | null | undefined,
 *   voltageOf?: (comp: SequenceComponent) => number | null | undefined,
 *   marginS?: number
 * }} input
 */
export function buildSequenceOfOperation({ components, faultId, faultCurrentA, isSource, isProtective, resolveDevice, settingsOf = comp => componentTripSettings(comp), isOpen = defaultIsOpen, resolveRating = defaultRating, voltageOf = () => null, marginS = DEFAULT_COORDINATION_MARGIN_S }) {
  const empty = { faultId, faultCurrentA, sourceId: null, rows: /** @type {SequenceRow[]} */ ([]), clearingTimeSec: null, firstToOperate: null, selective: null, issues: /** @type {string[]} */ ([]) };
  if (!(faultCurrentA > 0)) return { ...empty, issues: ['No fault current for this location. Run short circuit first.'] };
  // Off-page link pairs are joined so the path to the source can cross sheets.
  const joined = joinSheetLinks(components).components;
  const { path, sourceId } = upstreamPath(joined, faultId, { isSource, isOpen });
  const faultComponent = joined.find(comp => comp.id === faultId);
  if (sourceId === null) return { ...empty, issues: ['No closed path from a source to this location.'] };

  /** @type {SequenceRow[]} */
  const rows = [];
  const faultVoltage = Number(faultComponent ? voltageOf(faultComponent) : null) || null;
  let pastTransformer = isTransformer(faultComponent);
  path.forEach((comp, index) => {
    if (isTransformer(comp)) pastTransformer = true;
    if (!isProtective(comp)) return;
    const device = resolveDevice(comp);
    const distance = index + 1;
    const base = { componentId: comp.id, tag: tagOf(comp), deviceName: String(device?.name || ''), distance };
    const rating = Number(resolveRating(comp));
    const curves = operatingCurves(device, settingsOf(comp));
    const generic = !curves && rating > 0 && isBreaker(comp, device);
    if (!device && !generic) {
      rows.push({ ...base, order: 0, timeSec: null, status: 'no-device', selective: null, note: 'No catalog device is linked, so no curve is available.' });
      return;
    }
    if (!generic && !curves) {
      rows.push({ ...base, order: 0, timeSec: null, status: 'no-curve', selective: null, note: 'The linked device has no time-current curve.' });
      return;
    }
    const deviceVoltage = Number(voltageOf(comp)) || null;
    if (pastTransformer && (deviceVoltage === null || faultVoltage === null)) {
      rows.push({ ...base, order: 0, timeSec: null, status: 'no-voltage', selective: null, note: 'A transformer lies between this device and the fault, and a voltage is missing, so the current through the device is not known.' });
      return;
    }
    // Without a transformer in between the current is the same, whatever nominal voltages are entered.
    const currentA = pastTransformer ? faultCurrentA / currentReferralRatio(deviceVoltage, faultVoltage) : faultCurrentA;
    const curve = curves ? curves.clearing : genericBreakerCurve(rating);
    // Below the curve the device does not operate; above it the last point is the instantaneous region.
    let result = evaluateTimeCurrentCurve(curve, currentA, { boundary: 'upper', outOfRange: 'reject' });
    if (result.status === 'above-domain') result = evaluateTimeCurrentCurve(curve, currentA, { boundary: 'upper', outOfRange: 'clamp' });
    if (result.status === 'below-domain' || result.time === null) {
      rows.push({ ...base, order: 0, timeSec: null, status: 'below-pickup', selective: null, currentA, note: `The ${Math.round(currentA)} A through this device is below its curve, so it does not operate.` });
      return;
    }
    const meltSec = curves?.melting ? evaluateTimeCurrentCurve(curves.melting, currentA, { outOfRange: 'clamp' }).time : null;
    const note = [currentA === faultCurrentA ? '' : `Carries ${Math.round(currentA)} A at ${formatVoltage(deviceVoltage)}.`, generic ? `Generic ${rating} A thermal-magnetic curve; no manufacturer curve in the catalog.` : '', result.status === 'clamped-above-domain' ? 'Above the end of the curve; the last point (instantaneous) is used.' : '', meltSec === null ? '' : `Total clearing time; the fuse can start to melt after ${meltSec.toFixed(3)} s.`].filter(Boolean).join(' ');
    rows.push({ ...base, order: 0, timeSec: result.time, status: 'operates', selective: null, note, generic, currentA, ...(meltSec === null ? {} : { meltSec }) });
  });

  const issues = [];
  const operating = rows.filter(row => row.status === 'operates');
  const sorted = [...operating].sort((a, b) => /** @type {number} */ (a.timeSec) - /** @type {number} */ (b.timeSec) || a.distance - b.distance);
  sorted.forEach((row, index) => { row.order = index + 1; });
  const first = sorted[0] || null;

  // Selectivity: each device must wait at least the margin longer than the nearest operating device below it.
  let selective = operating.length ? true : null;
  rows.forEach(row => {
    if (row.status !== 'operates') return;
    const below = operating.filter(other => other.distance < row.distance).sort((a, b) => b.distance - a.distance)[0];
    if (!below) {
      row.selective = true;
      return;
    }
    // An upstream fuse is damaged once it starts to melt, so it has to hold until the device below has cleared.
    const wait = (row.meltSec ?? /** @type {number} */ (row.timeSec)) - /** @type {number} */ (below.timeSec);
    row.selective = wait >= marginS;
    if (!row.selective) {
      selective = false;
      const acts = row.meltSec === undefined ? 'operates' : 'can start to melt';
      issues.push(`${row.tag} ${acts} ${wait <= 0 ? 'no later than' : `only ${wait.toFixed(2)} s after`} ${below.tag} ${row.meltSec === undefined ? '' : 'clears '}at ${faultCurrentA.toFixed(0)} A; it needs at least ${marginS} s to stay selective.`);
    }
  });
  const nearest = rows[0];
  const untimed = rows.filter(row => row.status !== 'operates' && row.status !== 'below-pickup');
  if (nearest && untimed.includes(nearest) && operating.length) {
    issues.push(`${nearest.tag}, the device nearest the fault, could not be timed, so it is not known whether it clears first.`);
    selective = selective && null;
  } else if (nearest && nearest.status !== 'operates' && operating.length) {
    issues.push(`${nearest.tag}, the device nearest the fault, does not operate here; ${first?.tag} clears it instead.`);
    selective = false;
  }
  if (!operating.length && rows.length) {
    issues.push(untimed.length === 0 ? 'No device on this path operates at the fault current.'
      : untimed.length === rows.length ? 'None of the devices on this path could be timed, so it is not known what clears the fault.'
        : 'No device that could be timed operates at the fault current.');
  }
  const unknown = rows.filter(row => row.status === 'no-device' || row.status === 'no-curve');
  const genericRows = rows.filter(row => row.generic);
  if (genericRows.length) issues.push(`${genericRows.map(row => row.tag).join(', ')} use${genericRows.length === 1 ? 's' : ''} a generic curve (no manufacturer curve in the catalog); confirm with the device's published curve.`);
  const noVoltage = rows.filter(row => row.status === 'no-voltage');
  if (noVoltage.length) issues.push(`${noVoltage.map(row => row.tag).join(', ')} could not be timed: a transformer lies in between and a voltage is missing. Enter the bus and transformer voltages, then rerun short circuit.`);
  if (unknown.length) issues.push(`${unknown.length} device${unknown.length === 1 ? '' : 's'} on the path ${unknown.length === 1 ? 'has' : 'have'} no curve (${unknown.map(row => row.tag).join(', ')}), so selectivity is only checked among the rest.`);
  if (!rows.length) issues.push('There is no protective device between this location and its source.');

  return { faultId, faultCurrentA, sourceId, rows, clearingTimeSec: first ? first.timeSec : null, firstToOperate: first ? first.tag : null, selective, issues };
}
