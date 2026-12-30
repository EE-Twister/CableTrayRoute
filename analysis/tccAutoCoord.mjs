// @ts-check
/**
 * TCC Auto-Coordination Algorithm
 *
 * Implements a greedy source-to-load selective coordination algorithm for
 * protective devices. Given an ordered chain of devices (downstream first),
 * checks each adjacent upstream-downstream pair for selective coordination
 * and suggests minimum time-dial settings to achieve it.
 *
 * Selective coordination: upstream device must not operate for any fault
 * that the downstream device will clear. This requires:
 *   upstream.minCurve(I) >= downstream.maxCurve(I) + margin
 * at every fault current I below the upstream instantaneous pickup.
 */

import { scaleCurve } from './tccUtils.js';
import { evaluateTimeCurrentCurve, normalizeTimeCurrentCurve } from './timeCurrentCurve.mjs';
import { referScaledCurve, resolveVoltageReferral } from './tcc/voltageReferralModel.mjs';
import { LINE_TO_LINE_PU, isAcrossDeltaWye } from './tcc/transformerPhaseShift.mjs';
import { getSettingOptions } from './tcc/settingModel.mjs';
import { settingRange } from './tcc/settingFieldModel.mjs';

const MIN_TIME = 1e-4;
const TIME_DIAL_MIN = 0.05;
const TIME_DIAL_MAX = 10.0;
const BINARY_SEARCH_ITERATIONS = 30;
const LOG_SPACE_POINTS = 50;
const DEFAULT_MARGIN = 0.3;

/**
 * Return the override key used to vary the time dial for a device.
 * IEC 60255-151 formula-based relays use 'tms'.
 * IEEE C37.112-form relays (IEEE MI/VI/EI, SEL U1–U5) use 'td'.
 * The ground-fault trip of a breaker has its delay, 'shortTimeDelay'.
 * Any other device has a dial only when it lists one among its settings: 'longTimeDelay', 'time' or 'delay'.
 * A fuse has none, and neither has a breaker with a fixed curve: those curves can't be moved.
 *
 * @param {object} device - Raw device object from protectiveDevices.json
 * @returns {string|null} 'tms' | 'td' | 'shortTimeDelay' | 'longTimeDelay' | 'time' | 'delay', or null without a time setting
 */
export function dialOverrideKey(device) {
  if (device?.iec60255 === true) return 'tms';
  if (device?.ieeeC37112 === true) return 'td';
  if (/fuse/i.test(String(device?.type ?? ''))) return null;
  if (device?.tripModel?.ground) return 'shortTimeDelay';
  const listed = (/** @type {string} */ field) => Number(device?.settings?.[field]) > 0 || device?.settingOptions?.[field]?.length > 0;
  return ['longTimeDelay', 'time', 'delay'].find(listed) ?? null;
}

/**
 * Log-log linear interpolation of time from a curve at a given current.
 *
 * Below the curve's minimum current (the pickup), the device does not operate,
 * so no time is returned (null) rather than the first point's time. Above the
 * curve's maximum current, the last point's time is held; no slope is
 * extrapolated. This raw lookup suits comparing two curves point by point (for
 * example, library review spot checks). Coordination margins must use
 * evaluateOperatingTime(), which holds a time above the curve only for an
 * instantaneous plateau.
 *
 * @param {Array<{current: number, time: number}>} curve - Sorted ascending by current
 * @param {number} current - Current value to interpolate at [A]
 * @returns {number|null} Interpolated time [s], never below MIN_TIME, or null
 *   when the current is below the curve's minimum current (no trip). An empty
 *   curve or a non-positive current still returns MIN_TIME.
 */
export function interpolateTime(curve, current) {
  const evaluation = evaluateTimeCurrentCurve(curve, current, {
    boundary: 'lower',
    outOfRange: 'clamp',
  });
  if (evaluation.status === 'clamped-below-domain') return null;
  return Math.max(evaluation.time ?? MIN_TIME, MIN_TIME);
}

/**
 * Keep only the longest time at the curve's last current. scaleCurve() ends
 * instantaneous characteristics with a vertical drop at the instantaneous-max
 * current (to MIN_TIME on the nominal and minimum curves, to MIN_TIME × the
 * upper tolerance on the maximum curve). The drop leads nowhere: it marks the
 * end of the plotted curve and is not an operating time. Without this, a
 * 'lower' lookup at exactly that current would report about 0.0001 s instead
 * of the instantaneous clearing time.
 *
 * @param {Array<{current: number, time: number}>} curve
 * @returns {Array<{current: number, time: number}>}
 */
function withoutEndOfCurveMarker(curve) {
  const points = normalizeTimeCurrentCurve(curve);
  if (points.length < 2) return points;
  // normalizeTimeCurrentCurve sorts equal currents by descending time.
  const lastCurrent = points[points.length - 1].current;
  return points.slice(0, points.findIndex(point => point.current === lastCurrent) + 1);
}

function sameCurrent(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-9;
}

/**
 * Evaluate a device's operating time at a fault current for coordination
 * reporting, without making up a time outside the curve's range.
 *
 * Status values:
 *   - 'operates': `time` is the exact or log-log interpolated time for the
 *     requested boundary within the curve's range. Above the range, it is the
 *     instantaneous time held as described below.
 *   - 'no-trip': the current is below the curve's minimum current (pickup).
 *     The device does not operate, and `time` is null.
 *   - 'above-domain': the current is above the curve's maximum current, and
 *     `time` is null. The exception is a curve that ends on an instantaneous
 *     plateau: the caller passes `instantaneousCeilingA` (the scaled device's
 *     settings.instantaneousMax), and the curve's last current equals it.
 *     scaleCurve() cuts the plateau at the instantaneous-max setting, the
 *     interrupting rating, or a 10× pickup plotting fallback. The
 *     instantaneous element still operates at every current above its pickup,
 *     so the plateau time is held ('operates', `heldInstantaneous: true`).
 *     Interrupting-rating duty is checked separately in tcc/plottedDutyModel.mjs. Any other curve that ends while still sloping (fuses, IEC
 *     inverse-time relays) gets no time: holding its last point would
 *     overstate an upstream device's delay, and the slope is not extrapolated.
 *   - 'no-curve': the curve has no usable points, or the current is invalid.
 *     `time` is null.
 *
 * @param {Array<{current: number, time: number}>} curve
 * @param {number} current - Fault current [A]
 * @param {{ boundary?: 'lower'|'upper', instantaneousCeilingA?: number|null }} [options]
 *   Use boundary 'lower' for an upstream minimum curve and 'upper' for a
 *   downstream maximum (clearing) curve, as checkCoordination() does.
 * @returns {{ time: number|null, status: 'operates'|'no-trip'|'above-domain'|'no-curve', domain: object, heldInstantaneous?: boolean }}
 */
export function evaluateOperatingTime(curve, current, { boundary = 'lower', instantaneousCeilingA = null } = {}) {
  const points = withoutEndOfCurveMarker(curve);
  const evaluation = evaluateTimeCurrentCurve(points, current, {
    boundary,
    outOfRange: 'reject',
  });
  const { domain } = evaluation;
  if (evaluation.status === 'below-domain') return { time: null, status: 'no-trip', domain };
  if (evaluation.status === 'above-domain') {
    if (sameCurrent(Number(instantaneousCeilingA), domain.maximumCurrent)) {
      const plateau = evaluateTimeCurrentCurve(points, domain.maximumCurrent, { boundary, outOfRange: 'reject' });
      if (Number.isFinite(plateau.time)) {
        return { time: Math.max(plateau.time, MIN_TIME), status: 'operates', domain, heldInstantaneous: true };
      }
    }
    return { time: null, status: 'above-domain', domain };
  }
  if (!Number.isFinite(evaluation.time)) return { time: null, status: 'no-curve', domain };
  return { time: Math.max(evaluation.time, MIN_TIME), status: 'operates', domain };
}

/**
 * Current at which scaleCurve() cut a device's instantaneous plateau, or null
 * when the device has no instantaneous element. Shared by checkCoordination()
 * and the CTI report so both hold the plateau the same way. Settings stay in
 * the device's own amps, so for a curve referred to another voltage (see
 * referScaledCurve()) the setting is referred by the same ratio as the curve.
 *
 * @param {object} scaled - Return value of scaleCurve(), possibly referred
 * @returns {number|null}
 */
export function instantaneousCeiling(scaled) {
  const settings = scaled?.settings ?? {};
  if (!(Number(settings.instantaneous) > 0 && Number(settings.instantaneousMax) > 0)) return null;
  const ratio = Number(scaled?.voltageReferral?.ratio);
  return Number(settings.instantaneousMax) * (Number.isFinite(ratio) && ratio > 0 ? ratio : 1);
}

/**
 * Voltage facts of a scaled device for resolveVoltageReferral(): its system
 * voltage (`voltageV`, attached by the caller), its library voltage class and
 * its name for messages.
 *
 * @param {any} scaled
 */
function voltageItem(scaled) {
  return { voltageV: scaled?.voltageV, voltageClass: scaled?.voltageClass, label: scaled?.name };
}

/**
 * Generate n logarithmically spaced values between start and end (inclusive).
 *
 * @param {number} start - Start value (> 0)
 * @param {number} end - End value (> start)
 * @param {number} [n=50] - Number of points (clamped to >= 2)
 * @returns {number[]}
 */
export function generateFaultCurrents(start, end, n = LOG_SPACE_POINTS) {
  const count = Math.max(2, Math.floor(n));
  const safeStart = Math.max(start, MIN_TIME);
  const safeEnd = Math.max(end, safeStart * 2);
  if (count === 2) return [safeStart, safeEnd];
  const logStart = Math.log(safeStart);
  const logEnd = Math.log(safeEnd);
  const result = [];
  for (let i = 0; i < count; i += 1) {
    result.push(Math.exp(logStart + (i / (count - 1)) * (logEnd - logStart)));
  }
  return result;
}

/**
 * Check whether an upstream device is selectively coordinated with a downstream device.
 *
 * Coordination requires:
 *   upstream.minCurve(I) >= downstream.maxCurve(I) + margin
 * at every test current.
 *
 * Devices at different voltages are compared in amps at one reference
 * voltage. When a scaled device carries its system voltage in `voltageV`,
 * its curves are referred by V_device / V_ref (see referScaledCurve()); the
 * reference is `options.referenceVoltageV`, or the lower of the two device
 * voltages. Test currents must be in amps at that reference. When the pair
 * spans two voltages but a device voltage is unknown, nothing is compared:
 * the result is not coordinated and carries `voltageWarning`.
 *
 * A test current is a three-phase fault. When a delta-wye transformer lies between the pair (their
 * `deltaWyeCount` differs by an odd number, see deltaWyeCountToSource()), the line-to-line fault of the
 * same location is checked too: the downstream device then carries 87% of the test current while the
 * upstream one still carries all of it in one phase. Such a violation has `faultType: 'line-to-line'`
 * and `downstreamCurrent`.
 *
 * @param {object} upstreamScaled - Return value of scaleCurve() for the upstream device
 * @param {object} downstreamScaled - Return value of scaleCurve() for the downstream device
 * @param {number[]} testCurrents - Array of fault current levels to test [A at the reference voltage]
 * @param {number} [margin=0.3] - Required time separation [s]
 * @param {{ referenceVoltageV?: number|null }} [options]
 * @returns {{ coordinated: boolean, violations: Array<{current, upstreamMinTime, downstreamMaxTime, gap}>, unevaluated: Array, comparisonCount: number, voltageWarning?: string }}
 */
export function checkCoordination(upstreamScaled, downstreamScaled, testCurrents, margin = DEFAULT_MARGIN, options = {}) {
  // A curve that is already referred keeps its reference unless one is given.
  const referredTo = upstreamScaled?.voltageReferral?.referenceVoltageV
    ?? downstreamScaled?.voltageReferral?.referenceVoltageV
    ?? null;
  const referral = resolveVoltageReferral(
    [voltageItem(upstreamScaled), voltageItem(downstreamScaled)],
    { referenceVoltageV: options?.referenceVoltageV ?? referredTo }
  );
  if (referral.ambiguous) {
    return { coordinated: false, violations: [], unevaluated: [], comparisonCount: 0, voltageWarning: referral.message };
  }
  const upstream = referScaledCurve(upstreamScaled, referral.referenceVoltageV);
  const downstream = referScaledCurve(downstreamScaled, referral.referenceVoltageV);
  const upMin = upstream?.minCurve ?? upstream?.curve ?? [];
  const downMax = downstream?.maxCurve ?? downstream?.curve ?? [];
  const safeMargin = Number.isFinite(margin) ? margin : DEFAULT_MARGIN;
  const upCeiling = instantaneousCeiling(upstream);
  const downCeiling = instantaneousCeiling(downstream);

  if (!Array.isArray(testCurrents) || !testCurrents.length) {
    return { coordinated: false, violations: [], unevaluated: [], comparisonCount: 0 };
  }

  const violations = [];
  const unevaluated = [];
  let comparisonCount = 0;
  const acrossDeltaWye = isAcrossDeltaWye(upstreamScaled, downstreamScaled);
  const faults = testCurrents.filter(I => Number.isFinite(I) && I > 0).flatMap(I => (acrossDeltaWye
    ? [{ I, downstreamI: I }, { I, downstreamI: I * LINE_TO_LINE_PU }]
    : [{ I, downstreamI: I }]));
  for (const { I, downstreamI } of faults) {
    const lineToLine = downstreamI !== I ? { faultType: 'line-to-line', downstreamCurrent: downstreamI } : null;
    // Same evaluator as the CTI report, so Auto-Coordinate and the report
    // agree on every test current.
    const upstreamEvaluation = evaluateOperatingTime(upMin, I, { boundary: 'lower', instantaneousCeilingA: upCeiling });
    const downstreamEvaluation = evaluateOperatingTime(downMax, downstreamI, { boundary: 'upper', instantaneousCeilingA: downCeiling });
    // Below the downstream pickup/curve domain, the downstream device does not
    // operate and there is no selective-coordination comparison to make.
    if (downstreamEvaluation.status === 'no-trip') continue;
    // The downstream device operates but the upstream one is below its pickup:
    // upstream never trips, so the pair is selective at this current.
    if (downstreamEvaluation.status === 'operates' && upstreamEvaluation.status === 'no-trip') {
      comparisonCount += 1;
      continue;
    }
    const upTime = upstreamEvaluation.time;
    const downTime = downstreamEvaluation.time;
    if (typeof upTime !== 'number' || typeof downTime !== 'number'
      || !Number.isFinite(upTime) || !Number.isFinite(downTime)) {
      unevaluated.push({
        current: I,
        upstreamStatus: upstreamEvaluation.status,
        downstreamStatus: downstreamEvaluation.status,
        upstreamDomain: upstreamEvaluation.domain,
        downstreamDomain: downstreamEvaluation.domain,
        ...lineToLine,
      });
      continue;
    }
    comparisonCount += 1;
    // Only check where the downstream device actually trips (above MIN_TIME floor)
    if (downTime <= MIN_TIME * 2) continue;
    if (upTime < downTime + safeMargin) {
      violations.push({
        current: I,
        upstreamMinTime: upTime,
        downstreamMaxTime: downTime,
        gap: upTime - downTime,
        ...lineToLine,
      });
    }
  }
  return {
    coordinated: comparisonCount > 0 && violations.length === 0 && unevaluated.length === 0,
    violations,
    unevaluated,
    comparisonCount,
  };
}

/**
 * Scale a device and refer its curves to the reference voltage.
 *
 * @param {object} device
 * @param {object} overrides
 * @param {number|null} voltageV - Device system voltage [V], or null when unknown
 * @param {number|null} referenceVoltageV - Plot reference voltage [V]
 * @param {number|null} [deltaWyeCount] - Delta-wye transformers between the device and its source
 */
function scaleAtReference(device, overrides, voltageV, referenceVoltageV, deltaWyeCount = null) {
  const scaled = { ...scaleCurve(device, overrides), ...(deltaWyeCount === null ? {} : { deltaWyeCount }) };
  if (!(Number(voltageV) > 0)) return scaled;
  return referScaledCurve({ ...scaled, voltageV: Number(voltageV) }, referenceVoltageV);
}

/**
 * Find the minimum time-dial multiplier for a device that achieves coordination
 * with a given downstream device. A device with a list of settings gets the lowest one on the list that
 * passes the check; any other dial is found by binary search within its range and rounded up to its step, or to 0.001. A device without a time setting is checked as it
 * stands: `timeDial` is then null and `found` says whether its fixed curve coordinates.
 *
 * @param {object} device - Raw device object (input to scaleCurve)
 * @param {object} currentOverrides - Current override settings (pickup, instantaneous, etc.)
 * @param {object} downstreamScaled - Already-scaled downstream device
 * @param {number[]} testCurrents - Current levels to test [A at the reference voltage]
 * @param {number} [margin=0.3] - Required time margin [s]
 * @param {{ voltageV?: number|null, referenceVoltageV?: number|null, deltaWyeCount?: number|null }} [options]
 *   The device's system voltage and the reference voltage; the device's curves
 *   are referred to it before they are compared (see checkCoordination()).
 * @returns {{ found: boolean, timeDial: number|null, scaledResult: object, violations: Array, unevaluated?: Array, voltageWarning?: string }}
 *   found=false + the highest setting (TIME_DIAL_MAX without a list or a range) if coordination is not achievable in range
 */
export function findCoordinatingTimeDial(device, currentOverrides, downstreamScaled, testCurrents, margin = DEFAULT_MARGIN, options = {}) {
  const overrides = currentOverrides && typeof currentOverrides === 'object' ? currentOverrides : {};
  const dialKey = dialOverrideKey(device);
  const voltageV = options?.voltageV ?? null;
  const referenceVoltageV = options?.referenceVoltageV
    ?? downstreamScaled?.voltageReferral?.referenceVoltageV
    ?? null;
  const scaleWith = settings => scaleAtReference(device, settings, voltageV, referenceVoltageV, options?.deltaWyeCount);
  const scaleAt = dial => scaleWith({ ...overrides, [String(dialKey)]: dial });
  const check = scaled => checkCoordination(scaled, downstreamScaled, testCurrents, margin, { referenceVoltageV });

  if (dialKey === null) {
    const scaledResult = scaleWith(overrides);
    const { coordinated, ...asItStands } = check(scaledResult);
    return { found: coordinated, timeDial: null, scaledResult, ...asItStands };
  }

  const settings = getSettingOptions(device, dialKey).map(option => Number(option.value)).filter(value => value > 0).sort((a, b) => a - b);
  for (const timeDial of settings) {
    const scaledResult = scaleAt(timeDial);
    if (check(scaledResult).coordinated) return { found: true, timeDial, scaledResult, violations: [] };
  }

  // Quick check: does the maximum dial coordinate?
  const { min: lowest = TIME_DIAL_MIN, max: highest = settings.at(-1) ?? TIME_DIAL_MAX, step = null } = settingRange(device, dialKey) ?? {};
  const scaledHi = scaleAt(highest);
  const checkHi = check(scaledHi);
  if (settings.length || !checkHi.coordinated) {
    return {
      found: false,
      timeDial: highest,
      scaledResult: scaledHi,
      violations: checkHi.violations,
      unevaluated: checkHi.unevaluated,
      ...(checkHi.voltageWarning ? { voltageWarning: checkHi.voltageWarning } : {}),
    };
  }

  // Quick check: is the minimum dial already coordinated?
  const scaledLo = scaleAt(lowest);
  const checkLo = check(scaledLo);
  if (checkLo.coordinated) {
    return { found: true, timeDial: lowest, scaledResult: scaledLo, violations: [] };
  }

  // Binary search: find smallest time dial where coordination holds
  let lo = lowest;
  let hi = highest;
  let bestDial = highest;

  for (let iter = 0; iter < BINARY_SEARCH_ITERATIONS; iter += 1) {
    const mid = (lo + hi) / 2;
    if (check(scaleAt(mid)).coordinated) {
      bestDial = mid;
      hi = mid;
    } else {
      lo = mid;
    }
  }

  // The dial is rounded up to its next step, and to the three decimals that the settings panel shows.
  if (step) bestDial = lowest + Math.ceil((bestDial - lowest) / step - 1e-6) * step;
  bestDial = Math.min(Math.ceil(bestDial * 1000 - 1e-6) / 1000, highest);
  return { found: true, timeDial: bestDial, scaledResult: scaleAt(bestDial), violations: [] };
}

/**
 * What Auto-Coordinate did with one upstream device, in words.
 *
 * @param {{ found: boolean, timeDial: number|null, violations?: any[], unevaluated?: any[] }} result
 * @returns {string}
 */
export function describeCoordinationResult({ found, timeDial, violations = [], unevaluated = [] }) {
  const fixed = timeDial === null;
  if (found) return fixed ? 'no time setting to change; its curve meets the margin as it stands' : `time dial set to ${timeDial.toFixed(3)}`;
  const gaps = [
    violations.length ? `${violations.length} ${violations.length === 1 ? 'violation' : 'violations'}` : '',
    unevaluated.length ? `${unevaluated.length} test ${unevaluated.length === 1 ? 'current' : 'currents'} outside the curve data` : ''
  ].filter(Boolean).join(', ') || 'nothing to compare';
  return fixed
    ? `no time setting to change, and its curve does not meet the margin (${gaps})`
    : `cannot achieve coordination, even at time dial ${timeDial.toFixed(3)}, the highest (${gaps})`;
}

/**
 * Greedy source-to-load coordination pass.
 *
 * Iterates over devices from most-downstream to most-upstream. For each
 * upstream device, finds the minimum time-dial that achieves coordination
 * with the device immediately downstream of it.
 *
 * Devices at different voltages are compared in amps at one reference
 * voltage: each entry's `voltageV` (its system voltage) refers its curves by
 * V_device / V_ref. The reference is `options.referenceVoltageV` (the voltage
 * of `faultCurrentA`) or else the lowest entry voltage, and every
 * scaledResult is referred to it. When the chain spans more than one voltage
 * and an entry's voltage is unknown, nothing is coordinated: the result has
 * no results, allCoordinated false and an `error` message.
 *
 * @param {Array<{id: string, device: object, overrides?: object, voltageV?: number|null, deltaWyeCount?: number|null}>} deviceEntries
 *   Ordered **load → source** (index 0 = most downstream).
 * @param {number} faultCurrentA - Maximum fault current [A at the reference voltage]
 * @param {object} [options={}]
 * @param {number} [options.margin=0.3] - Required time separation [s]
 * @param {number} [options.sampleCount=50] - Number of log-spaced test points
 * @param {number|null} [options.referenceVoltageV] - Plot reference voltage [V]
 * @returns {{ results: Array<{id, found, timeDial, scaledResult, violations}>, allCoordinated: boolean, referenceVoltageV?: number|null, error?: string }}
 *   results[0] corresponds to deviceEntries[0] (fixed reference), subsequent entries are suggestions.
 */
export function greedyCoordinate(deviceEntries, faultCurrentA, options = {}) {
  if (!Array.isArray(deviceEntries) || !deviceEntries.length) {
    return { results: [], allCoordinated: true };
  }

  if (deviceEntries.length === 1) {
    const e = deviceEntries[0];
    const scaled = scaleCurve(e.device, e.overrides ?? {});
    const timeDial = scaled.settings?.tms ?? scaled.settings?.td ?? scaled.settings?.time ?? scaled.settings?.longTimeDelay ?? scaled.settings?.shortTimeDelay ?? 1;
    return {
      results: [{ id: e.id, found: true, timeDial, scaledResult: scaled, violations: [] }],
      allCoordinated: true
    };
  }

  const margin = typeof options.margin === 'number' && options.margin > 0 ? options.margin : DEFAULT_MARGIN;
  const sampleCount = typeof options.sampleCount === 'number' ? Math.max(10, options.sampleCount) : LOG_SPACE_POINTS;

  const referral = resolveVoltageReferral(
    deviceEntries.map(e => ({
      voltageV: e?.voltageV,
      voltageClass: e?.device?.voltageClass,
      label: e?.id ?? e?.device?.name,
    })),
    { referenceVoltageV: options.referenceVoltageV ?? null }
  );
  if (referral.ambiguous) {
    return { results: [], allCoordinated: false, referenceVoltageV: null, error: referral.message };
  }
  const referenceVoltageV = referral.referenceVoltageV;

  // Scale the downstream reference device
  const entry0 = deviceEntries[0];
  const scaled0 = scaleAtReference(entry0.device, entry0.overrides ?? {}, entry0.voltageV ?? null, referenceVoltageV, entry0.deltaWyeCount);
  const timeDial0 = scaled0.settings?.tms ?? scaled0.settings?.td ?? scaled0.settings?.time ?? scaled0.settings?.longTimeDelay ?? scaled0.settings?.shortTimeDelay ?? 1;
  const minTestCurrent = scaled0.curve?.[0]?.current ?? 1;
  const maxTestCurrent = Math.max(faultCurrentA, minTestCurrent * 10);
  const testCurrents = generateFaultCurrents(minTestCurrent, maxTestCurrent, sampleCount);

  /** @type {Array<{id: string, found: boolean, timeDial: any, scaledResult: any, violations: any[], unevaluated?: any[]}>} */
  const results = [
    { id: entry0.id, found: true, timeDial: timeDial0, scaledResult: scaled0, violations: [] }
  ];
  let allCoordinated = true;
  let downstreamScaled = scaled0;

  for (let i = 1; i < deviceEntries.length; i += 1) {
    const entry = deviceEntries[i];
    const r = findCoordinatingTimeDial(entry.device, entry.overrides ?? {}, downstreamScaled, testCurrents, margin, {
      voltageV: entry.voltageV ?? null,
      referenceVoltageV,
      deltaWyeCount: entry.deltaWyeCount,
    });
    results.push({ id: entry.id, ...r });
    if (!r.found) allCoordinated = false;
    downstreamScaled = r.scaledResult;
  }

  return { results, allCoordinated, referenceVoltageV };
}

/**
 * Ground Fault Protection coordination pass.
 *
 * Identical algorithm to greedyCoordinate() but validates that every entry
 * carries a device with groundFault === true. This keeps the GFP coordination
 * path clearly named at the call-site and independently testable.
 *
 * NEC 230.95 does not specify a separate CTI value for GFP; engineering
 * practice follows the standard 0.3 s default used for phase relays.
 *
 * @param {Array<{id: string, device: object, overrides?: object}>} deviceEntries
 *   Ordered downstream-first, same shape as greedyCoordinate().
 *   All entries must have device.groundFault === true.
 * @param {number} faultCurrentA - Maximum ground fault current [A].
 * @param {object} [options={}] - Same options as greedyCoordinate().
 * @returns {{ results: Array, allCoordinated: boolean, error?: string }}
 */
export function greedyCoordinateGFP(deviceEntries, faultCurrentA, options = {}) {
  const nonGfp = Array.isArray(deviceEntries)
    ? deviceEntries.filter(e => e?.device?.groundFault !== true)
    : [true]; // treat non-array as invalid
  if (nonGfp.length) {
    return {
      results: [],
      allCoordinated: false,
      error: 'Non-GFP device in GFP coordination chain'
    };
  }
  // Ground-fault current does not cross a delta winding, so no line-to-line case is added here.
  return greedyCoordinate(deviceEntries.map(entry => ({ ...entry, deltaWyeCount: null })), faultCurrentA, options);
}
