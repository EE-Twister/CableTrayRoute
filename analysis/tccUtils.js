import { withThermalDial } from './thermalDialCurve.mjs';
import { shortTimePickupA, tripUnitBand } from './tripUnitCurve.mjs';
import { computeIecCurvePoints } from './iecRelayCurves.mjs';
import { computeIeeeCurvePoints } from './ieeeRelayCurves.mjs';
import { evaluateTimeCurrentCurve } from './timeCurrentCurve.mjs';

const MIN_TIME = 1e-4;
const DEFAULT_TOLERANCE = {
  timeLower: 0.8,
  timeUpper: 1.2
};

/** IEC 60255-151 Class E1 tolerance: ±5% on operating time. */
const IEC_TOLERANCE = { timeLower: 0.95, timeUpper: 1.05 };
const CURVE_ROLE_VALUES = new Set(['melting', 'clearing', 'symmetrical_rms_peak']);

export function sanitizeCurve(points = []) {
  const filtered = points
    .map(point => ({
      current: Number(point?.current) || 0,
      time: Math.max(Number(point?.time) || MIN_TIME, MIN_TIME)
    }))
    .filter(point => point.current > 0)
    .sort((a, b) => {
      if (a.current === b.current) {
        return b.time - a.time;
      }
      return a.current - b.current;
    });

  let previousTime = null;
  return filtered.map((point, index) => {
    const safeTime = Math.max(point.time, MIN_TIME);
    if (index === 0) {
      previousTime = safeTime;
      return { current: point.current, time: safeTime };
    }
    const monotonicTime = previousTime === null ? safeTime : Math.min(safeTime, previousTime);
    previousTime = monotonicTime;
    return { current: point.current, time: monotonicTime };
  });
}

function normalizeProfileRole(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return CURVE_ROLE_VALUES.has(trimmed) ? trimmed : null;
}

function interpolateTimeAtCurrent(curve, current, boundary = 'lower') {
  // Off either end a curve holds its end point: the top of a drop it starts with, the bottom of one it ends with.
  const side = current < curve[0]?.current ? 'upper' : current > curve.at(-1)?.current ? 'lower' : boundary;
  const evaluation = evaluateTimeCurrentCurve(curve, current, {
    boundary: side,
    outOfRange: 'clamp',
  });
  return Math.max(evaluation.time ?? MIN_TIME, MIN_TIME);
}

function buildEnvelopeFromCurves(lowerCurve = [], upperCurve = []) {
  if (!Array.isArray(lowerCurve) || !Array.isArray(upperCurve) || !lowerCurve.length || !upperCurve.length) {
    return [];
  }
  const currentSet = new Set();
  lowerCurve.forEach(point => {
    if (point && Number.isFinite(point.current) && point.current > 0) {
      currentSet.add(point.current);
    }
  });
  upperCurve.forEach(point => {
    if (point && Number.isFinite(point.current) && point.current > 0) {
      currentSet.add(point.current);
    }
  });
  const currents = Array.from(currentSet).sort((a, b) => a - b);
  return currents.flatMap(current => {
    const at = boundary => {
      const minTime = interpolateTimeAtCurrent(lowerCurve, current, boundary);
      const maxTime = interpolateTimeAtCurrent(upperCurve, current, boundary);
      return { current, minTime: Math.min(minTime, maxTime), maxTime: Math.max(minTime, maxTime) };
    };
    // A curve that drops straight down, such as at a magnetic trip, needs the top
    // and the bottom of the drop. With one of them the band cuts the corner.
    const before = at('upper');
    const after = at('lower');
    return before.minTime === after.minTime && before.maxTime === after.maxTime ? [after] : [before, after];
  });
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function normalizeCurveProfiles(device = {}) {
  const raw = device.curveProfiles;
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .map(profile => {
        if (!profile || typeof profile !== 'object') return null;
        const id = profile.id ?? profile.key ?? profile.name;
        if (!id) return null;
        const role = normalizeProfileRole(profile.role ?? profile.kind);
        return {
          id: String(id),
          name: profile.name ?? profile.label ?? String(id),
          curve: Array.isArray(profile.curve) ? profile.curve : [],
          settings: profile.settings && typeof profile.settings === 'object' ? profile.settings : {},
          tolerance: profile.tolerance && typeof profile.tolerance === 'object' ? profile.tolerance : undefined,
          role: role ?? null
        };
      })
      .filter(Boolean);
  }
  if (typeof raw === 'object') {
    return Object.entries(raw)
      .map(([id, profile]) => {
        if (!profile || typeof profile !== 'object') return null;
        const resolvedId = profile.id ?? id;
        const role = normalizeProfileRole(profile.role ?? profile.kind);
        return {
          id: String(resolvedId),
          name: profile.name ?? profile.label ?? String(resolvedId),
          curve: Array.isArray(profile.curve) ? profile.curve : [],
          settings: profile.settings && typeof profile.settings === 'object' ? profile.settings : {},
          tolerance: profile.tolerance && typeof profile.tolerance === 'object' ? profile.tolerance : undefined,
          role: role ?? null
        };
      })
      .filter(Boolean);
  }
  return [];
}

function pickCurveProfile(device = {}, profileId) {
  const profiles = normalizeCurveProfiles(device);
  if (!profiles.length) {
    return {
      id: profileId ? String(profileId) : null,
      name: null,
      curve: device.curve || [],
      settings: {},
      tolerance: device.tolerance
    };
  }
  if (profileId !== undefined && profileId !== null) {
    const idStr = String(profileId);
    const match = profiles.find(profile => profile.id === idStr)
      || profiles.find(profile => profile.name === profileId);
    if (match) {
      const fallbackCurve = device.curve || [];
      return {
        ...match,
        curve: match.curve && match.curve.length ? match.curve : fallbackCurve,
        tolerance: match.tolerance ?? device.tolerance
      };
    }
  }
  const first = profiles[0];
  return {
    ...first,
    curve: first.curve && first.curve.length ? first.curve : device.curve || [],
    tolerance: first.tolerance ?? device.tolerance
  };
}

/** The published band of a breaker with trip dials. Its chart takes the time from the settings, so nothing is scaled. */
function tripUnitCurves(device, requested) {
  const { settings, minCurve, maxCurve } = tripUnitBand(device, requested);
  const phase = !device.tripModel.ground;
  return {
    ...device,
    curve: maxCurve,
    minCurve,
    maxCurve,
    envelope: buildEnvelopeFromCurves(minCurve, maxCurve),
    peakCurve: null,
    settings: {
      ...settings,
      ...(settings.shortTimePickup && { shortTimePickup: shortTimePickupA(device, settings) }),
      ...(phase && {
        ...(settings.longTimeDelay && { time: settings.longTimeDelay }),
        longTimePickup: settings.pickup, instantaneousPickup: settings.instantaneous, instantaneousMax: device.tripModel.endA
      }),
      ...(!phase && { time: settings.shortTimeDelay })
    },
    tolerance: DEFAULT_TOLERANCE
  };
}

export function scaleCurve(device = {}, requested = {}) {
  if (device.tripModel) return tripUnitCurves(device, requested);
  if (device.magneticTrip) {
    const { magneticTrip, ...atSetting } = withThermalDial(device, requested);
    return { ...scaleCurve({ ...atSetting, fixedCurve: true }), magneticTrip, fixedCurve: device.fixedCurve, curveProfiles: device.curveProfiles };
  }
  // A breaker with a published fixed curve has nothing to set. A project may still hold settings from when it had.
  const overrides = device.fixedCurve === true ? {} : requested;
  const baseSettings = device.settings || {};
  const selectedProfileId = firstDefined(
    overrides.curveProfile,
    baseSettings.curveProfile,
    device.curveProfile
  );
  const profile = pickCurveProfile(device, selectedProfileId);
  const combinedBase = { ...baseSettings, ...profile.settings };
  const hasLongTimeModel = combinedBase.longTimePickup !== undefined
    || combinedBase.longTimeDelay !== undefined;

  const pickup = hasLongTimeModel
    ? firstDefined(
      overrides.longTimePickup,
      overrides.pickup,
      overrides.ampRating,
      combinedBase.longTimePickup,
      combinedBase.pickup,
      combinedBase.ampRating,
      device.ampRating,
      1
    )
    : firstDefined(
      overrides.pickup,
      overrides.longTimePickup,
      overrides.ampRating,
      combinedBase.pickup,
      combinedBase.longTimePickup,
      combinedBase.ampRating,
      device.ampRating,
      1
    );
  const time = hasLongTimeModel
    ? firstDefined(
      overrides.longTimeDelay,
      overrides.time,
      overrides.delay,
      combinedBase.longTimeDelay,
      combinedBase.time,
      combinedBase.delay,
      1
    )
    : firstDefined(
      overrides.time,
      overrides.delay,
      overrides.longTimeDelay,
      combinedBase.time,
      combinedBase.delay,
      combinedBase.longTimeDelay,
      1
    );
  const rawShortTimePickup = firstDefined(overrides.shortTimePickup, combinedBase.shortTimePickup);
  const rawShortTimeDelay = firstDefined(overrides.shortTimeDelay, combinedBase.shortTimeDelay);
  const parsedShortTimePickup = Number(rawShortTimePickup);
  const parsedShortTimeDelay = Number(rawShortTimeDelay);
  const shortTimePickup = Number.isFinite(parsedShortTimePickup) && parsedShortTimePickup > 0
    ? parsedShortTimePickup
    : null;
  const shortTimeDelay = Number.isFinite(parsedShortTimeDelay) && parsedShortTimeDelay > 0
    ? Math.max(parsedShortTimeDelay, MIN_TIME)
    : null;
  const instantaneous = firstDefined(
    overrides.instantaneous,
    overrides.instantaneousPickup,
    combinedBase.instantaneous,
    combinedBase.instantaneousPickup,
    0
  );
  const instDelay = firstDefined(
    overrides.instantaneousDelay,
    combinedBase.instantaneousDelay,
    combinedBase.instantaneousDelaySetting,
    0.01
  );
  const instMaxSetting = firstDefined(
    overrides.instantaneousMax,
    combinedBase.instantaneousMax,
    device.instantaneousMax
  );

  // ── IEC 60255-151 formula-based relay: early return ──────────────────────
  if (device.iec60255 === true && (device.curveFamily || overrides.curveFamily)) {
    const tms = Number(firstDefined(overrides.tms, combinedBase.tms, baseSettings.tms, 0.5));
    const is = Number(firstDefined(overrides.pickup, combinedBase.pickup, baseSettings.pickup, 100));
    const safeTms = Number.isFinite(tms) && tms > 0 ? tms : 0.5;
    const safeIs  = Number.isFinite(is)  && is  > 0 ? is  : 100;
    const effectiveFamily = firstDefined(overrides.curveFamily, device.curveFamily);
    const pts    = computeIecCurvePoints(effectiveFamily, safeTms, safeIs);
    const minPts = pts.map(p => ({ current: p.current, time: Math.max(p.time * IEC_TOLERANCE.timeLower, MIN_TIME) }));
    const maxPts = pts.map(p => ({ current: p.current, time: Math.max(p.time * IEC_TOLERANCE.timeUpper, MIN_TIME) }));
    return {
      ...device,
      curve: pts,
      minCurve: minPts,
      maxCurve: maxPts,
      envelope: buildEnvelopeFromCurves(minPts, maxPts),
      peakCurve: null,
      settings: {
        curveFamily: effectiveFamily,
        tms: safeTms,
        pickup: safeIs,
        longTimePickup: safeIs,
        instantaneous: 0,
        instantaneousPickup: 0,
        instantaneousDelay: instDelay,
        instantaneousMax: null,
        shortTimePickup: null,
        shortTimeDelay: null
      },
      tolerance: IEC_TOLERANCE
    };
  }
  // ─────────────────────────────────────────────────────────────────────────

  // ── IEEE C37.112-form relay (IEEE MI/VI/EI, SEL U1–U5): early return ─────
  // The time dial is TD in t = TD × (A / (M^p − 1) + B), stored as `td` so it
  // is never confused with the IEC TMS. The ±5% band matches the IEC curves.
  if (device.ieeeC37112 === true && (device.curveFamily || overrides.curveFamily)) {
    const td = Number(firstDefined(overrides.td, combinedBase.td, baseSettings.td, 1));
    const ip = Number(firstDefined(overrides.pickup, combinedBase.pickup, baseSettings.pickup, 100));
    const safeTd = Number.isFinite(td) && td > 0 ? td : 1;
    const safeIp = Number.isFinite(ip) && ip > 0 ? ip : 100;
    const effectiveFamily = firstDefined(overrides.curveFamily, device.curveFamily);
    const pts    = computeIeeeCurvePoints(effectiveFamily, safeTd, safeIp);
    const minPts = pts.map(p => ({ current: p.current, time: Math.max(p.time * IEC_TOLERANCE.timeLower, MIN_TIME) }));
    const maxPts = pts.map(p => ({ current: p.current, time: Math.max(p.time * IEC_TOLERANCE.timeUpper, MIN_TIME) }));
    return {
      ...device,
      curve: pts,
      minCurve: minPts,
      maxCurve: maxPts,
      envelope: buildEnvelopeFromCurves(minPts, maxPts),
      peakCurve: null,
      settings: {
        curveFamily: effectiveFamily,
        td: safeTd,
        pickup: safeIp,
        longTimePickup: safeIp,
        instantaneous: 0,
        instantaneousPickup: 0,
        instantaneousDelay: instDelay,
        instantaneousMax: null,
        shortTimePickup: null,
        shortTimeDelay: null
      },
      tolerance: IEC_TOLERANCE
    };
  }
  // ─────────────────────────────────────────────────────────────────────────

  const basePickup = firstDefined(
    combinedBase.pickup,
    combinedBase.longTimePickup,
    combinedBase.ampRating,
    device.ampRating,
    1
  );
  const baseTime = firstDefined(combinedBase.time, combinedBase.delay, combinedBase.longTimeDelay, 1);
  const scaleI = basePickup ? pickup / basePickup : 1;
  const scaleT = baseTime ? time / baseTime : 1;

  const toleranceSource = profile.tolerance || device.tolerance || DEFAULT_TOLERANCE;
  const tolerance = {
    timeLower: Math.max(toleranceSource.timeLower ?? DEFAULT_TOLERANCE.timeLower, 0.1),
    timeUpper: Math.max(toleranceSource.timeUpper ?? DEFAULT_TOLERANCE.timeUpper, 1.0)
  };

  const baseCurve = sanitizeCurve(profile.curve || device.curve || []);

  let curve = baseCurve.map(point => ({
    current: point.current * scaleI,
    time: Math.max(point.time * scaleT, MIN_TIME)
  }));

  if (shortTimePickup && shortTimeDelay) {
    const plateauCurrent = shortTimePickup;
    const plateauTime = shortTimeDelay;
    const adjusted = [];
    let plateauStarted = false;
    const EPSILON = 1e-9;
    curve.forEach(point => {
      if (point.current + EPSILON < plateauCurrent) {
        adjusted.push(point);
        return;
      }
      if (!plateauStarted) {
        const prev = adjusted[adjusted.length - 1];
        const startTime = prev ? Math.min(prev.time, plateauTime) : plateauTime;
        adjusted.push({ current: plateauCurrent, time: Math.max(startTime, MIN_TIME) });
        plateauStarted = true;
      }
      const current = Math.max(point.current, plateauCurrent);
      const last = adjusted[adjusted.length - 1];
      const time = Math.max(Math.min(plateauTime, last ? last.time : plateauTime), MIN_TIME);
      if (!last || Math.abs(last.current - current) > EPSILON || Math.abs(last.time - time) > EPSILON) {
        adjusted.push({ current, time });
      }
    });
    if (!plateauStarted && adjusted.length) {
      const last = adjusted[adjusted.length - 1];
      const startTime = Math.max(Math.min(plateauTime, last.time), MIN_TIME);
      adjusted.push({ current: plateauCurrent, time: startTime });
    }
    curve = adjusted;
  }

  let resolvedInstMax = instMaxSetting;
  if (instantaneous) {
    const instCurrent = instantaneous;
    const instTime = Math.max(instDelay, MIN_TIME);
    const last = curve[curve.length - 1];
    const ratedCeiling = Number.isFinite(Number(device.interruptRating))
      ? Number(device.interruptRating) * 1000
      : null;
    let instLimit = Number(instMaxSetting);
    if (!Number.isFinite(instLimit) || instLimit <= instCurrent) {
      instLimit = ratedCeiling && ratedCeiling > instCurrent ? ratedCeiling : instCurrent * 10;
    }
    resolvedInstMax = instLimit;
    // The curve ends at the ceiling. A point beyond it would follow the closing drop and read as 0.0001 s.
    curve = curve.filter(point => point.current <= instLimit);
    let referenceTime = instTime;
    for (let idx = curve.length - 1; idx >= 0; idx -= 1) {
      const point = curve[idx];
      if (point.current <= instCurrent + 1e-9) {
        referenceTime = Math.max(point.time, MIN_TIME);
        break;
      }
    }
    if (curve.length === 0) {
      referenceTime = instTime;
    }
    if (referenceTime > instTime + 1e-9) {
      curve.push({ current: instCurrent, time: referenceTime });
    } else if (!curve.length) {
      curve.push({ current: instCurrent, time: instTime });
    }
    curve.push({ current: instCurrent, time: instTime });
    if (instLimit > instCurrent) {
      curve.push({ current: instLimit, time: instTime });
    }
    curve.push({ current: instLimit, time: MIN_TIME });
  }

  curve = sanitizeCurve(curve);

  const scaleAdditionalCurve = profileCurve => sanitizeCurve(profileCurve || []).map(point => ({
    current: point.current * scaleI,
    time: Math.max(point.time * scaleT, MIN_TIME)
  }));

  const profiles = normalizeCurveProfiles(device);
  const meltingProfile = profiles.find(item => normalizeProfileRole(item.role) === 'melting');
  const clearingProfile = profiles.find(item => normalizeProfileRole(item.role) === 'clearing');
  const peakProfile = profiles.find(item => normalizeProfileRole(item.role) === 'symmetrical_rms_peak');
  const meltingCurve = meltingProfile ? scaleAdditionalCurve(meltingProfile.curve) : null;
  const clearingCurve = clearingProfile ? scaleAdditionalCurve(clearingProfile.curve) : null;
  const peakCurve = peakProfile ? scaleAdditionalCurve(peakProfile.curve) : null;

  let minCurve = curve.map(p => ({
    current: p.current,
    time: Math.max(p.time * tolerance.timeLower, MIN_TIME)
  }));
  let maxCurve = curve.map(p => ({
    current: p.current,
    time: Math.max(p.time * tolerance.timeUpper, MIN_TIME)
  }));
  let envelope = minCurve.map((p, idx) => ({
    current: p.current,
    minTime: p.time,
    maxTime: maxCurve[idx].time
  }));

  if (meltingCurve?.length && clearingCurve?.length) {
    minCurve = meltingCurve;
    maxCurve = clearingCurve;
    envelope = buildEnvelopeFromCurves(meltingCurve, clearingCurve);
  }

  return {
    ...device,
    curve,
    minCurve,
    maxCurve,
    envelope,
    peakCurve,
    settings: {
      curveProfile: profile.id ?? null,
      curveProfileLabel: profile.name ?? null,
      pickup,
      time,
      longTimePickup: pickup,
      longTimeDelay: time,
      shortTimePickup,
      shortTimeDelay,
      instantaneous,
      instantaneousPickup: instantaneous,
      instantaneousDelay: instDelay,
      instantaneousMax: resolvedInstMax
    },
    tolerance
  };
}
