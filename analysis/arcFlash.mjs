// @ts-check
import { defaultProtectiveDeviceCatalog, runShortCircuit } from './shortCircuit.mjs';
import { resolveSystemFrequencyHz } from './systemFrequency.mjs';
import { scaleCurve } from './tccUtils.js';
import { evaluateTimeCurrentCurve } from './timeCurrentCurve.mjs';
import { assessProtectiveDeviceLibraryEntry } from './protectiveDeviceLibrary.mjs';
import { fingerprintStudySource } from './studyResultReadiness.mjs';
import { joinSheetLinks } from './sheetLinkJoin.mjs';
import { getOneLine, getItem, getSiteData } from '../dataStore.mjs';
import { siteValue } from './siteData.mjs';
import { showAlertModal } from '../src/components/modal.js';
import { createProtectiveDeviceCatalogLoader } from '../src/protectiveDevices/catalogLoader.mjs';
import {
  arcingCurrents,
  incidentEnergy,
  withinModelRange,
  ELECTRODE_CONFIGS,
} from './ieee1584.mjs';

const deviceCache = new Map();
const protectiveDeviceCatalog = typeof window !== 'undefined'
  ? createProtectiveDeviceCatalogLoader()
  : null;

const PROTECTIVE_TYPES = new Set(['breaker', 'fuse', 'relay', 'recloser', 'contactor', 'switch']);
function isProtectiveComponent(component) {
  if (!component || typeof component !== 'object') return false;
  const category = typeof component.category === 'string' ? component.category.toLowerCase() : '';
  if (category === 'protection') return true;
  const subtype = typeof component.subtype === 'string' ? component.subtype.toLowerCase() : '';
  if (PROTECTIVE_TYPES.has(subtype)) return true;
  if (!component.type) return true;
  const type = typeof component.type === 'string' ? component.type.toLowerCase() : '';
  if (PROTECTIVE_TYPES.has(type)) return true;
  return false;
}
const FALLBACK_TYPES = new Set(['motor_load', 'static_load', 'load', 'panel', 'equipment', 'bus', 'cable', 'mcc']);
const UPSTREAM_CANDIDATE_TYPES = new Set([
  'transformer',
  'panel',
  'equipment',
  'bus',
  'utility_source',
  'generator',
  'pv_inverter',
  'bess_inverter',
  'mcc',
  'feeder',
  'breaker',
  'fuse',
  'relay',
  'recloser',
  'contactor',
  'switch'
]);

function parseNumeric(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const match = value.replace(/[\,\s]+/g, ' ').match(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/);
    if (!match) return null;
    const num = Number.parseFloat(match[0]);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function firstParsedNumeric(...values) {
  for (const value of values) {
    const parsed = parseNumeric(value);
    if (parsed !== null) return parsed;
  }
  return null;
}

function pickValue(comp, ...keys) {
  if (!comp) return undefined;
  for (const key of keys) {
    if (!key) continue;
    if (Object.prototype.hasOwnProperty.call(comp, key)) {
      return comp[key];
    }
    if (comp.props && typeof comp.props === 'object' && Object.prototype.hasOwnProperty.call(comp.props, key)) {
      return comp.props[key];
    }
  }
  return undefined;
}

function toVolts(raw, key = '') {
  const num = parseNumeric(raw);
  if (num === null) return null;
  const lowerKey = typeof key === 'string' ? key.toLowerCase() : '';
  if (lowerKey.includes('kv')) return num * 1000;
  if (num <= 1) return num * 1000;
  if (num > 1000) return num;
  if (lowerKey.includes('volts')) return num;
  if (num > 300) return num;
  if (num > 10 && lowerKey.includes('voltage')) return num;
  return num * 1000;
}

function resolveVoltage(comp) {
  const candidates = [
    'voltage',
    'volts',
    'volts_primary',
    'volts_secondary',
    'volts_hv',
    'volts_lv',
    'volts_tv',
    'source_voltage_base',
    'kV',
    'kv',
    'baseKV',
    'prefault_voltage',
    'nominal_voltage'
  ];
  for (const key of candidates) {
    const val = pickValue(comp, key);
    if (val === undefined) continue;
    const volts = toVolts(val, key);
    if (volts !== null && Number.isFinite(volts) && volts > 0) return volts;
  }
  return null;
}

export function computeApproachDistances(voltage) {
  if (!Number.isFinite(voltage) || voltage <= 50) {
    return { limited: null, restricted: null };
  }
  // NFPA 70E-2024 Table 130.4(E)(a), AC systems: limited approach boundary for
  // an exposed fixed circuit part and restricted approach boundary (which
  // includes the inadvertent-movement adder), from the printed ft/in values
  // converted to mm. "Avoid contact" (50-150 V) has no distance. The
  // restricted boundary assumes an elevation not exceeding 900 m (3000 ft).
  // Rows are matched by upper voltage limit so fractional volts fall in a row.
  const table = [
    { max: 150, limited: 1067, restricted: null },    // 3 ft 6 in; avoid contact
    { max: 750, limited: 1067, restricted: 305 },     // 3 ft 6 in; 1 ft 0 in
    { max: 5000, limited: 1067, restricted: 635 },    // 3 ft 6 in; 2 ft 1 in
    { max: 15000, limited: 1524, restricted: 660 },   // 5 ft 0 in; 2 ft 2 in
    { max: 36000, limited: 1829, restricted: 787 },   // 6 ft 0 in; 2 ft 7 in
    { max: 46000, limited: 2438, restricted: 864 },   // 8 ft 0 in; 2 ft 10 in
    { max: 72500, limited: 2438, restricted: 1016 },  // 8 ft 0 in; 3 ft 4 in
    // Above 72.5 kV: https://ehs.media.uconn.edu/wp-content/uploads/sites/3238/2025/04/ApproachBound2024Access.pdf
    // The restricted distances are the OSHA Table V-6 phase-to-ground distances rounded to the inch:
    // https://www.osha.gov/power-generation/rulemaking/madcalculator/tables
    { max: 121000, limited: 2438, restricted: 1143 }, // 8 ft 0 in; 3 ft 9 in
    { max: 145000, limited: 3048, restricted: 1321 }, // 10 ft 0 in; 4 ft 4 in
    { max: 169000, limited: 3556, restricted: 1473 }, // 11 ft 8 in; 4 ft 10 in
    { max: 242000, limited: 3962, restricted: 2032 }, // 13 ft 0 in; 6 ft 8 in
    { max: 362000, limited: 4674, restricted: 3410 }, // 15 ft 4 in; 11 ft 2 in, raised 6 mm to the OSHA 3.41 m
    { max: 420000, limited: 5791, restricted: 4267 }, // 19 ft 0 in; 14 ft 0 in
    { max: 550000, limited: 5791, restricted: 5080 }, // 19 ft 0 in; 16 ft 8 in
    { max: 800000, limited: 7239, restricted: 6883 }, // 23 ft 9 in; 22 ft 7 in
  ];
  const row = table.find(entry => voltage <= entry.max);
  if (!row) return { limited: null, restricted: null };
  return { limited: row.limited, restricted: row.restricted };
}

function resolveEquipmentTag(comp) {
  return comp?.tag || comp?.ref || comp?.label || comp?.name || comp?.id || '';
}

function buildParentIndex(comps = []) {
  const compMap = new Map();
  const directParents = new Map();
  comps.forEach(comp => {
    if (!comp?.id) return;
    compMap.set(comp.id, comp);
  });
  comps.forEach(comp => {
    (comp.connections || []).forEach(conn => {
      const targetId = conn?.target;
      if (!targetId || !compMap.has(targetId)) return;
      if (!directParents.has(targetId)) directParents.set(targetId, []);
      directParents.get(targetId).push({ component: comp, connection: conn, reversed: false });
    });
  });
  return { compMap, directParents };
}

function createProtectiveResolver(comps = []) {
  const { compMap, directParents } = buildParentIndex(comps);
  const cache = new Map();

  function getParents(component) {
    const direct = directParents.get(component.id);
    if (direct && direct.length) return direct;
    if (!FALLBACK_TYPES.has(component.type)) return [];
    const parents = [];
    (component.connections || []).forEach(conn => {
      const target = compMap.get(conn?.target);
      if (!target) return;
      if (!UPSTREAM_CANDIDATE_TYPES.has(target.type) && target.type !== 'transformer') return;
      parents.push({ component: target, connection: conn, reversed: true });
    });
    return parents;
  }

  function visit(component) {
    if (!component?.id) return null;
    if (cache.has(component.id)) return cache.get(component.id);

    const stack = [];
    const active = new Set();
    stack.push({ component, entered: false, parents: [], index: 0, result: null });

    while (stack.length) {
      const frame = stack[stack.length - 1];
      const current = frame.component;
      const currentId = current?.id;

      if (!currentId) {
        stack.pop();
        continue;
      }

      if (!frame.entered) {
        if (cache.has(currentId)) {
          const cached = cache.get(currentId);
          stack.pop();
          if (cached && stack.length && !stack[stack.length - 1].result) {
            stack[stack.length - 1].result = cached;
          }
          continue;
        }

        if (active.has(currentId)) {
          cache.set(currentId, null);
          stack.pop();
          continue;
        }

        frame.entered = true;
        active.add(currentId);

        if (current?.tccId && isProtectiveComponent(current)) {
          frame.result = current;
        } else {
          frame.parents = getParents(current);
        }
      }

      if (frame.result || frame.index >= frame.parents.length) {
        active.delete(currentId);
        cache.set(currentId, frame.result || null);
        stack.pop();

        if (frame.result && stack.length && !stack[stack.length - 1].result) {
          stack[stack.length - 1].result = frame.result;
        }
        continue;
      }

      const nextParent = frame.parents[frame.index++]?.component;
      const nextId = nextParent?.id;
      if (!nextId) continue;

      if (cache.has(nextId)) {
        const cached = cache.get(nextId);
        if (cached) frame.result = cached;
        continue;
      }

      if (active.has(nextId)) {
        cache.set(nextId, null);
        continue;
      }

      stack.push({ component: nextParent, entered: false, parents: [], index: 0, result: null });
    }

    return cache.get(component.id) || null;
  }

  return {
    findNearest(component) {
      if (!component) return null;
      const target = typeof component === 'string' ? compMap.get(component) : component;
      if (!target) return null;
      return visit(target);
    }
  };
}

function formatProtectiveDeviceName(protectiveComp, device) {
  if (!protectiveComp) return 'Not Specified';
  if (device?.name) return device.name;
  if (device?.vendor) return `${device.vendor} ${device.id}`;
  const tag = resolveEquipmentTag(protectiveComp);
  if (tag) return tag;
  if (protectiveComp.tccId) return protectiveComp.tccId;
  return 'Not Specified';
}

async function loadDevices(ids = [], providedDevices = []) {
  providedDevices.forEach(device => {
    if (device?.id) deviceCache.set(device.id, device);
  });
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const missingIds = uniqueIds.filter(id => !deviceCache.has(id));
  if (!missingIds.length) return uniqueIds.map(id => deviceCache.get(id)).filter(Boolean);
  try {
    const loaded = protectiveDeviceCatalog
      ? await protectiveDeviceCatalog.loadDevices(missingIds)
      : defaultProtectiveDeviceCatalog.filter(device => missingIds.includes(device.id));
    loaded.forEach(device => deviceCache.set(device.id, device));
  } catch (err) {
    console.error('Protective device library failed to load', err);
    if (typeof window !== 'undefined') {
      const diag = {
        userAgent: navigator.userAgent,
        dynamicImport: (() => {
          try { new Function('import("")'); return true; } catch { return false; }
        })()
      };
      console.info('Diagnostics:', diag);
      console.info('Consider updating your browser or adding polyfills for missing features.');
      if (typeof window.showToast === 'function') {
        window.showToast('Protective device library failed to load', 'error', JSON.stringify(diag));
      } else {
        showAlertModal('Library Error', 'Protective device library failed to load. Arc flash analysis may be unavailable.');
      }
    }
    const loadErr = new Error('Protective device library failed to load');
    loadErr.cause = err;
    throw loadErr;
  }
  return uniqueIds.map(id => deviceCache.get(id)).filter(Boolean);
}

/**
 * Current (kA) flowing through a protective device for an arc at another voltage level.
 * The arc current seen at the equipment is referred through any transformer between them
 * by the voltage ratio: a 480 V arc of 15 kA is about 0.52 kA through a 13.8 kV device.
 * Without both voltages the current is returned unchanged.
 */
export function currentAtDeviceKA(arcKA, equipmentKV, deviceKV) {
  if (!(arcKA > 0) || !(equipmentKV > 0) || !(deviceKV > 0)) return arcKA;
  return arcKA * (equipmentKV / deviceKV);
}

// Total clearing time rule. The breaker times are those of IEEE 1584-2002 Table 1; the 2018 edition's
// Table 1 holds something else. Values: https://skm.com/faq_breakerOpeningTime.html
// - Fuses and other devices whose library curve is a total-clearing curve
//   (fuses use their 'clearing' profile) use the curve time as is.
// - Reclosers, contactors and switches use their curve time as is too, but an
//   instantaneous setting is only the time to trip: like a relay it takes at least
//   1 cycle, and the opening time for the voltage is added.
// - Low-voltage breakers with integral trip units: the manufacturer curve is
//   already total clearing, so nothing is added. In the instantaneous region the
//   library only holds an instantaneous delay setting (10 ms by default in
//   tccUtils.js), which is not a clearing time, so the time is raised to at least
//   the breaker time: 1.5 cycles for molded case, 3 cycles for
//   insulated-case and power breakers, or the device's openingTime when recorded.
//   The same minimum applies to a curve marked `tripTimeOnly`, whose maker does not
//   say that it includes the time to clear the arc.
// - Relays, and medium/high-voltage breaker records (which have no integral trip
//   and represent the relay characteristic), have curves that are relay operate
//   time only. The breaker opening time is added in every region: the device's
//   openingTime when recorded (a component `opening_time` overrides the library
//   record), otherwise by device voltage: 3 cycles below 1 kV, 5 cycles
//   for 1–35 kV or unknown voltage, 8 cycles above 35 kV. A relay instantaneous
//   element operates in no less than 1 cycle, and a recorded relay output-contact
//   time is added too. A breaker record that gives neither its voltage class nor its
//   construction, on a drawing that gives no voltage, is timed this way as well.
// Cycles are converted at the system frequency (study option, component
// `frequency_hz`, else 60 Hz).
const BREAKER_OPENING_CYCLES = Object.freeze({
  lowVoltageMoldedCase: 1.5,
  lowVoltagePower: 3,
  mediumVoltage: 5,
  highVoltage: 8,
});
const RELAY_INSTANTANEOUS_OPERATE_CYCLES = 1;
// Used only to decide whether the arcing current is in the instantaneous region:
// a current between the nominal pickup and pickup × (1 + tolerance) may not trip
// instantaneously, so it is cleared on the time-delay curve instead.
const DEFAULT_INSTANTANEOUS_PICKUP_TOLERANCE = 0.1;
// Thermal-magnetic trips are wider: Bussmann shows a ±25% band at a low setting, and NEMA AB 4 allows
// ±25% on a fixed trip and more on an adjustable one.
//   https://weh.maritime.edu/EN-3111/references/bussmann-circuit-breakers-curves.pdf
//   https://wiki.testguy.net/t/trip-tolerances-for-field-testing-of-circuit-breakers/61
const THERMAL_MAGNETIC_PICKUP_TOLERANCE = 0.25;
// The arc duration is the time the device takes to clear, up to a maximum. IEEE 1584-2018 calls 2 s
// "usually ... a reasonable assumption", where a person can move away; the Arc Flash page sets another.
// One rule covers a device that is slow and one that never trips, so the second is never the milder result.
//   https://brainfiller.com/technical-articles/ieee1584-nfpa70e-2-second-arc-duration/
export const DEFAULT_MAX_ARC_DURATION_S = 2;
const SCREENING_CLEARING_TIME_S = 0.2;
const NO_DEVICE_CLEARING = Object.freeze({
  time: SCREENING_CLEARING_TIME_S,
  source: 'default-assumption',
  curveStatus: 'not-linked',
  issue: 'No protective-device curve or explicit clearing time was linked; 0.2 s is only a screening assumption.',
  domain: null,
});
const BREAKER_OPENING_KEYS = [
  'breakerOpeningSeconds',
  'breakerOpeningCycles',
  'interruptingTimeSeconds',
  'interruptingTimeCycles',
  'totalSeconds',
  'totalCycles',
  'seconds',
  'cycles',
];
const RELAY_OUTPUT_KEYS = ['relayOutputPickupSecondsMax', 'relayOutputSeconds', 'relayOutputCycles'];

function positiveFrequency(value) {
  const parsed = parseNumeric(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

/**
 * Read one time component from an openingTime record. Keys ending in "Cycles"
 * are cycles; others are seconds. A value may be a number or { max, typical }.
 */
function readOpeningTimeField(source, keys, frequencyHz) {
  if (!source || typeof source !== 'object') return null;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const raw = source[key];
    const value = raw && typeof raw === 'object'
      ? firstParsedNumeric(raw.max, raw.typical, raw.value)
      : parseNumeric(raw);
    if (value === null || !(value > 0)) continue;
    return /cycles/i.test(key) ? value / frequencyHz : value;
  }
  return null;
}

function normalizeOpeningTime(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'object') return raw;
  const seconds = parseNumeric(raw);
  return seconds !== null && seconds > 0 ? { breakerOpeningSeconds: seconds } : null;
}

function classifyClearingDevice(dev, deviceComp, deviceKV) {
  const type = String(dev?.type || deviceComp?.subtype || deviceComp?.type || '').toLowerCase();
  if (type === 'relay' || type === 'relay_87') return 'relay';
  if (type === 'recloser' || type === 'contactor' || type === 'switch') return 'switching-device';
  if (type !== 'breaker') return 'total-clearing-device';
  const voltageClass = String(dev?.voltageClass || '').toUpperCase();
  const subtype = String(dev?.subtype || '').toLowerCase();
  const knownLowVoltage = voltageClass === 'LV' || (deviceKV > 0 && deviceKV < 1) || /molded|moulded|miniature|insulated|tandem|air_circuit/.test(subtype);
  if (voltageClass === 'MV' || voltageClass === 'HV' || (!voltageClass && deviceKV >= 1) || !knownLowVoltage) {
    return 'relay-operated-breaker';
  }
  return /air|power|insulated/.test(subtype) ? 'lv-power-breaker' : 'lv-molded-case-breaker';
}

function defaultBreakerOpeningCycles(kind, deviceKV) {
  if (kind === 'lv-molded-case-breaker') return BREAKER_OPENING_CYCLES.lowVoltageMoldedCase;
  if (kind === 'lv-power-breaker') return BREAKER_OPENING_CYCLES.lowVoltagePower;
  if (deviceKV > 35) return BREAKER_OPENING_CYCLES.highVoltage;
  if (deviceKV > 0 && deviceKV < 1) return BREAKER_OPENING_CYCLES.lowVoltagePower;
  return BREAKER_OPENING_CYCLES.mediumVoltage;
}

/**
 * Turn a device trip/operate time into the total clearing time used for the arc
 * duration, following the rule documented above BREAKER_OPENING_CYCLES.
 * @param {number} tripSeconds time read from the device setting or curve
 * @param {'instantaneous' | 'curve'} region
 * @param {{ kind: string, frequencyHz: number, deviceKV: number, openingTime: Record<string, any> | null, tripTimeOnly?: boolean }} ctx
 */
function totalClearingTime(tripSeconds, region, ctx) {
  const { kind, frequencyHz, deviceKV, openingTime, tripTimeOnly } = ctx;
  const recordedOpening = readOpeningTimeField(openingTime, BREAKER_OPENING_KEYS, frequencyHz);
  const openingSeconds = recordedOpening ?? defaultBreakerOpeningCycles(kind, deviceKV) / frequencyHz;
  const openingSource = recordedOpening !== null ? 'device-opening-time' : 'ieee-1584-2002-table-1-default';
  if (kind === 'relay' || kind === 'relay-operated-breaker' || (kind === 'switching-device' && region === 'instantaneous')) {
    const relaySeconds = region === 'instantaneous'
      ? Math.max(tripSeconds, RELAY_INSTANTANEOUS_OPERATE_CYCLES / frequencyHz)
      : tripSeconds;
    const outputSeconds = readOpeningTimeField(openingTime, RELAY_OUTPUT_KEYS, frequencyHz) ?? 0;
    return {
      time: relaySeconds + outputSeconds + openingSeconds,
      components: {
        rule: 'relay-operate-plus-breaker-opening',
        tripSeconds: relaySeconds,
        relayOutputSeconds: outputSeconds,
        breakerOpeningSeconds: openingSeconds,
        breakerOpeningSource: openingSource,
        frequencyHz,
      },
    };
  }
  if (region === 'instantaneous' && (kind === 'lv-molded-case-breaker' || kind === 'lv-power-breaker')) {
    return {
      time: Math.max(tripSeconds, openingSeconds),
      components: {
        rule: 'integral-trip-instantaneous-minimum',
        tripSeconds,
        minimumClearingSeconds: openingSeconds,
        minimumClearingSource: openingSource,
        frequencyHz,
      },
    };
  }
  if (tripTimeOnly && kind.startsWith('lv-') && tripSeconds < openingSeconds) {
    return {
      time: openingSeconds,
      components: {
        rule: 'trip-curve-minimum',
        tripSeconds,
        minimumClearingSeconds: openingSeconds,
        minimumClearingSource: openingSource,
        frequencyHz,
      },
    };
  }
  return {
    time: tripSeconds,
    components: { rule: 'total-clearing-curve', tripSeconds, frequencyHz },
  };
}

/** Whether a low-voltage breaker trips on a thermal-magnetic element, unless it says it is electronic. */
function isThermalMagnetic(dev, deviceComp, kind) {
  if (kind !== 'lv-molded-case-breaker') return false;
  const settings = dev?.settings || {};
  if (['shortTimePickup', 'shortTimeDelay', 'longTimePickup', 'longTimeDelay'].some(key => settings[key] !== undefined && settings[key] !== null)) return false;
  const trip = [dev?.tripUnit, dev?.trip_unit, pickValue(deviceComp, 'trip_unit'), dev?.name].filter(value => typeof value === 'string').join(' ');
  return !/\b(?:LSIG|LSI|LSG|LIG|LS|LI)\b|electronic|micrologic|digitrip|\bETU\b|solid.?state|static/i.test(trip);
}

function instantaneousPickupTolerance(dev, overrides, thermalMagnetic) {
  const raw = firstParsedNumeric(
    overrides?.instantaneousTolerance,
    overrides?.instantaneousPickupTolerance,
    dev?.settings?.instantaneousTolerance,
    dev?.settings?.instantaneousPickupTolerance,
    dev?.instantaneousTolerance,
    dev?.instantaneousPickupTolerance,
  );
  if (raw === null || raw < 0) return thermalMagnetic ? THERMAL_MAGNETIC_PICKUP_TOLERANCE : DEFAULT_INSTANTANEOUS_PICKUP_TOLERANCE;
  // Accept a fraction (0.2) or a percentage (20).
  return raw > 1 ? raw / 100 : raw;
}

/**
 * Hold a device's clearing time to the maximum arc duration. The device's own time is kept for the
 * checks that need how long the fault current really flows (Equipment Evaluation).
 */
function limitArcDuration(clearing, maxArcDurationS) {
  if (!(clearing.time > maxArcDurationS)) return clearing;
  return {
    ...clearing,
    time: maxArcDurationS,
    deviceTime: clearing.time,
    source: 'maximum-arc-duration',
    note: [
      clearing.note,
      `The protective device takes ${clearing.time.toFixed(1)} s to clear this arc. Incident energy uses the ${maxArcDurationS} s maximum arc duration, which IEEE 1584-2018 allows only where a person can move away. Where they can't, enter a longer time on the Arc Flash page.`
    ].filter(Boolean).join(' ')
  };
}

// Determine the protective device clearing time, held to the maximum arc duration.
function clearingTime(comp, evalKA, devices, protectiveComp, scResults, protectiveDevice, study) {
  const clearing = deviceClearingTime(comp, evalKA, devices, protectiveComp, scResults, protectiveDevice, study);
  // A time typed on the equipment or the device is the user's own arc duration.
  return clearing.source.endsWith('-explicit') ? clearing : limitArcDuration(clearing, study.maxArcDurationS);
}

// Per IEEE 1584-2018 the device
// is evaluated at the ARCING current (evalKA), not the bolted fault current —
// the arc current is lower, so it generally clears more slowly.
function deviceClearingTime(comp, evalKA, devices, protectiveComp, scResults, protectiveDevice, { frequencyHz: studyFrequencyHz, maxArcDurationS, noDevice, tccSettings }) {
  const compClearing = parseNumeric(pickValue(comp, 'clearing_time'));
  if (compClearing !== null) {
    return { time: compClearing, source: 'equipment-explicit', curveStatus: null, issue: null, domain: null };
  }
  if (protectiveComp && protectiveComp !== comp) {
    const protectiveClearing = parseNumeric(pickValue(protectiveComp, 'clearing_time'));
    if (protectiveClearing !== null) {
      return { time: protectiveClearing, source: 'protective-device-explicit', curveStatus: null, issue: null, domain: null };
    }
  }
  const deviceComp = protectiveComp || comp;
  if (!deviceComp?.tccId || !isProtectiveComponent(deviceComp)) {
    return { ...noDevice };
  }
  const dev = protectiveDevice || devices.find(d => d.id === deviceComp.tccId);
  if (!dev) {
    return {
      time: 0.2,
      source: 'default-assumption',
      curveStatus: 'device-not-found',
      issue: 'The linked protective-device record was not found; 0.2 s is only a screening assumption.',
      domain: null,
    };
  }
  const readiness = assessProtectiveDeviceLibraryEntry(dev);
  const readinessIssue = readiness.status === 'calculation_ready'
    ? null
    : `Protective-device record ${dev.id} is ${readiness.status}, not calculation-ready; its clearing time is screening-only.`;
  const saved = tccSettings === undefined ? getItem('tccSettings', { devices: [], settings: {}, componentOverrides: {} }) : tccSettings || {};
  const deviceOverride = saved.settings?.[dev.id] || {};
  const componentOverride = saved.componentOverrides?.[deviceComp.id] || {};
  const inlineOverride = deviceComp.tccOverrides && typeof deviceComp.tccOverrides === 'object'
    ? deviceComp.tccOverrides
    : {};
  const overrides = { ...deviceOverride, ...componentOverride, ...inlineOverride };
  const scaled = scaleCurve(dev, overrides);
  /** @type {Record<string, any>} */
  const settings = scaled.settings || {};
  const downstreamKA = Number.isFinite(evalKA) && evalKA > 0
    ? evalKA
    : Number.isFinite(scResults?.[comp.id]?.threePhaseKA) && scResults[comp.id].threePhaseKA > 0
      ? scResults[comp.id].threePhaseKA
      : 0;
  const deviceKA = Number.isFinite(scResults?.[deviceComp.id]?.threePhaseKA) && scResults[deviceComp.id].threePhaseKA > 0
    ? scResults[deviceComp.id].threePhaseKA
    : 0;
  // The arc current flows through the clearing device whether it is upstream of the equipment
  // or the equipment itself, so the device curve is evaluated at the arcing current (referred
  // through any transformer between them), not at the device's own bolted fault current.
  const equipmentKV = scResults?.[comp.id]?.prefaultKV;
  const deviceKV = scResults?.[deviceComp.id]?.prefaultKV;
  const effectiveKA = downstreamKA > 0
    ? currentAtDeviceKA(downstreamKA, equipmentKV, deviceKV)
    : deviceKA > 0
      ? deviceKA
      : 0.001;
  const currentA = effectiveKA * 1000;
  const deviceVoltageKV = Number.isFinite(deviceKV) && deviceKV > 0
    ? deviceKV
    : (resolveVoltage(deviceComp) ?? 0) / 1000;
  const openingTime = {
    ...(normalizeOpeningTime(dev.openingTime) || {}),
    ...(normalizeOpeningTime(pickValue(deviceComp, 'opening_time', 'breaker_opening_time', 'openingTime')) || {}),
  };
  const ctx = {
    kind: classifyClearingDevice(dev, deviceComp, deviceVoltageKV),
    frequencyHz: positiveFrequency(pickValue(deviceComp, 'frequency_hz', 'frequencyHz')) ?? studyFrequencyHz,
    deviceKV: deviceVoltageKV,
    openingTime: Object.keys(openingTime).length ? openingTime : null,
    tripTimeOnly: dev.tripTimeOnly === true,
  };
  // A breaker with a published trip band has the time and the tolerance of its instantaneous trip in the curve.
  const nominalPickup = !dev.tripModel && Number(settings.instantaneous) > 0 ? Number(settings.instantaneous) : 0;
  const pickupTolerance = instantaneousPickupTolerance(dev, overrides, isThermalMagnetic(dev, deviceComp, ctx.kind));
  const upperPickup = nominalPickup * (1 + pickupTolerance);
  if (nominalPickup && currentA >= upperPickup) {
    const total = totalClearingTime(Math.max(settings.instantaneousDelay || 0.01, 0.005), 'instantaneous', ctx);
    return {
      time: total.time,
      source: 'protective-device-instantaneous-setting',
      curveStatus: 'instantaneous',
      issue: readinessIssue,
      domain: null,
      components: total.components,
    };
  }
  // Between the nominal instantaneous pickup and its upper tolerance the device
  // may not trip instantaneously, so use the time-delay characteristic alone.
  const inToleranceBand = nominalPickup > 0 && currentA >= nominalPickup;
  const curveSource = inToleranceBand
    ? scaleCurve(dev, { ...overrides, instantaneous: 0, instantaneousPickup: 0 })
    : scaled;
  const clearingCurve = Array.isArray(curveSource.maxCurve) && curveSource.maxCurve.length
    ? curveSource.maxCurve
    : curveSource.curve || [];
  let evaluation = evaluateTimeCurrentCurve(clearingCurve, currentA, {
    boundary: 'upper',
    outOfRange: 'reject',
  });
  // An IEC 60255-151 or IEEE C37.112 formula relay curve is drawn to 20 times
  // pickup. The relay still operates above that, and no slower than at 20 times.
  const heldRelayMaximum = evaluation.status === 'above-domain'
    && (dev.iec60255 === true || dev.ieeeC37112 === true);
  if ((inToleranceBand || heldRelayMaximum) && evaluation.status === 'above-domain') {
    // The time-delay curve ends below the arcing current. An inverse curve only
    // gets faster with current, so its last point's time is a safe upper bound.
    evaluation = evaluateTimeCurrentCurve(clearingCurve, currentA, { boundary: 'upper', outOfRange: 'clamp' });
  }
  if (evaluation.status === 'below-domain') {
    return {
      time: maxArcDurationS,
      source: 'maximum-arc-duration-assumption',
      curveStatus: evaluation.status,
      issue: `Arcing current ${currentA.toFixed(1)} A is below the protective-device curve (lowest current ${Number(evaluation.domain?.minimumCurrent).toFixed(1)} A), so the device may not clear this arc; incident energy uses the ${maxArcDurationS} s maximum arc duration.`,
      readinessIssue,
      domain: evaluation.domain,
      components: null,
    };
  }
  if (evaluation.status === 'above-domain') {
    // A tabulated curve that ends below the arcing current says nothing about it, so
    // the result stays a screening one, but never faster than the curve's last point.
    const last = evaluateTimeCurrentCurve(clearingCurve, currentA, { boundary: 'upper', outOfRange: 'clamp' });
    const total = last.time !== null && last.time > 0 ? totalClearingTime(last.time, 'curve', ctx) : null;
    if (total && total.time > SCREENING_CLEARING_TIME_S) {
      return {
        time: total.time,
        source: 'end-of-curve-assumption',
        curveStatus: evaluation.status,
        issue: `Arcing current ${currentA.toFixed(1)} A is above the end of the protective-device curve (${Number(evaluation.domain?.maximumCurrent).toFixed(1)} A); the time at the end of the curve is used and is only a screening assumption.`,
        readinessIssue,
        domain: evaluation.domain,
        components: total.components,
      };
    }
  }
  if (!Number.isFinite(evaluation.time) || evaluation.time <= 0) {
    return {
      time: 0.2,
      source: 'default-assumption',
      curveStatus: evaluation.status,
      issue: `Arcing current ${currentA.toFixed(1)} A is outside the usable protective-device curve domain; 0.2 s is only a screening assumption.`,
      readinessIssue,
      domain: evaluation.domain,
      components: null,
    };
  }
  const total = totalClearingTime(evaluation.time, 'curve', ctx);
  return {
    time: total.time,
    source: 'protective-device-total-clearing-curve',
    curveStatus: inToleranceBand ? 'instantaneous-tolerance-band' : evaluation.status,
    issue: readinessIssue,
    note: inToleranceBand
      ? `Arcing current ${currentA.toFixed(1)} A is within the +${Math.round(pickupTolerance * 100)}% tolerance of the ${nominalPickup.toFixed(1)} A instantaneous pickup, so the time-delay curve was used.`
      : heldRelayMaximum
        ? `Arcing current ${currentA.toFixed(1)} A is above the end of the relay curve (${Number(evaluation.domain?.maximumCurrent).toFixed(1)} A, 20 times pickup), so the relay time at 20 times pickup was used.`
        : null,
    domain: evaluation.domain,
    components: total.components,
  };
}

// Bolted current below which IEEE 1584-2018 gives no energy: 0.5 kA up to 600 V, 0.2 kA above.
const minimumModelCurrentKA = systemKV => (systemKV <= 0.6 ? 0.5 : 0.2);
const TIME_STEP_S = 1e-6;

/**
 * Follow an arc fed by several paths until the last one clears.
 *
 * Every device is timed on its own share of the arcing current. When one opens, the fault is solved
 * again without it, so the next step uses the current the others really supply then (which is more
 * than their first share, because they take over part of the load on the common supply). A device keeps
 * the longer of its times at the two currents, measured from the start of the arc, so it is never
 * credited with clearing early. A path with no linked device cannot be opened and stays in the
 * current for as long as anything else feeds the arc.
 *
 * @param {{
 *   split: Record<string, any>,
 *   boltedKA: number,
 *   which: 'full' | 'reduced',
 *   params: { EC: string, Voc_kV: number, Ibf_kA: number, G_mm: number, D_mm: number },
 *   box: { height_mm: number, width_mm: number, depth_mm: number },
 *   maxArcDurationS: number,
 *   timePath: (arcKA: number, path: { deviceId: string | null, share: number }) => Record<string, any>
 * }} input
 */
function followArc({ split, boltedKA, which, params, box, maxArcDurationS, timePath }) {
  const keyOf = path => path.deviceId || `source:${path.sourceId}`;
  /** @type {Map<string, Record<string, any>>} */
  const clearings = new Map();
  /** @type {string[]} */
  const opened = [];
  /** @type {{ params: typeof params, ac: any, start: number, end: number }[]} */
  const stages = [];
  let paths = split.paths;
  let ibf = boltedKA;
  let start = 0;
  let feeds = /** @type {Record<string, any>[]} */ ([]);
  let last = /** @type {Record<string, any>} */ ({});
  let leftOver = /** @type {Record<string, any> | null} */ (null);
  for (;;) {
    const stageParams = { ...params, Ibf_kA: ibf };
    const ac = arcingCurrents({ ...stageParams, ...box });
    const live = paths.map(path => {
      const currentKA = ac[which].iArc * path.share;
      const clearing = timePath(currentKA, path);
      const before = clearings.get(keyOf(path));
      const time = before ? Math.max(before.time, clearing.time) : Math.max(clearing.time, Math.min(start + clearing.time, maxArcDurationS));
      const kept = before && before.time >= clearing.time ? before : { ...clearing, time };
      clearings.set(keyOf(path), kept);
      return { path, share: path.share, currentKA, clearing: kept };
    });
    if (!stages.length) feeds = live;
    const pending = live.filter(feed => feed.clearing.time > start + TIME_STEP_S);
    if (!pending.length) break;
    const end = Math.min(...pending.map(feed => feed.clearing.time));
    stages.push({ params: stageParams, ac, start, end });
    const done = pending.filter(feed => feed.clearing.time <= end + TIME_STEP_S);
    last = done[0];
    start = end;
    if (done.length === pending.length) break;
    const opening = done.map(feed => feed.path.deviceId).filter(Boolean);
    if (!opening.length) continue;
    opened.push(...opening);
    const next = split.afterOpening(opened);
    if (!next) break;
    if (next.reason) {
      // The rest of the network could not be solved again, so the current is not reduced.
      paths = paths.filter(path => !opened.includes(path.deviceId));
      continue;
    }
    if (next.totalKA < minimumModelCurrentKA(params.Voc_kV)) {
      leftOver = next;
      break;
    }
    paths = next.paths;
    ibf = next.totalKA;
  }
  // Several stages: the boundary is where their energies add up to 1.2 cal/cm².
  const energyAt = distance => stages.reduce((sum, stage) => (
    sum + incidentEnergy({ ...stage.params, D_mm: distance }, stage.ac, which, stage.end - stage.start).E_cal), 0);
  const energy = energyAt(params.D_mm);
  let boundary = 0;
  if (stages.length === 1) {
    boundary = incidentEnergy(stages[0].params, stages[0].ac, which, stages[0].end).AFB_mm;
  } else if (energy > 0) {
    let near = Math.log(1);
    let far = Math.log(1e7);
    for (let step = 0; step < 60; step += 1) {
      const middle = (near + far) / 2;
      if (energyAt(Math.exp(middle)) > 1.2) near = middle;
      else far = middle;
    }
    boundary = Math.exp(far);
  }
  return {
    clearing: { ...last.clearing, time: start, lastPath: last.path, feeds, stages, which, leftOver },
    energy,
    boundary,
    iArc: stages[0]?.ac[which].iArc ?? 0,
  };
}

/** One path that carries (nearly) all of the current is an ordinary radial result. */
function isSplit(feeds) {
  return Array.isArray(feeds) && (feeds.length > 1 || (feeds.length === 1 && feeds[0].share < 0.995));
}

/** The feeds whose clearing the result depends on: not those left with too little current to count. */
function settingTheArc(/** @type {Record<string, any>} */ { feeds, leftOver }) {
  const ignored = new Set((leftOver?.paths || []).map(path => path.deviceId || path.sourceId));
  return feeds.filter(feed => !ignored.has(feed.path.deviceId || feed.path.sourceId));
}

/** Say on the result how the arcing current divides and how the end of the arc was taken. */
function describeFeeds(clearing, motorShare, tagOf, addNote, addRequired) {
  const { feeds, stages, which, leftOver } = clearing;
  const percent = share => `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
  const name = path => (path.deviceId ? tagOf(path) : `a path from ${tagOf(path)} with no linked device`);
  if (isSplit(feeds)) {
    const parts = feeds.map(feed => `${name(feed.path)} ${feed.currentKA.toFixed(2)} kA (${percent(feed.share)}, ${feed.clearing.time.toFixed(3)} s)`);
    addNote(`The arcing current is split, and each device was timed on its own share: ${parts.join('; ')}.`);
    if (stages.length > 1) {
      const steps = stages.map(stage => `${stage.ac[which].iArc.toFixed(2)} kA to ${stage.end.toFixed(3)} s`);
      addNote(`The arc lasts until the last of these clears. The energy adds up the arcing current left after each one opens: ${steps.join(', then ')}.`);
    } else if (feeds.length > 1) {
      addNote(`The arc lasts until the last of these clears (${clearing.time.toFixed(3)} s), at the full arcing current.`);
    }
    if (motorShare >= 0.005) {
      addNote(`Running motors supply ${percent(motorShare)} of the fault current directly. That part does not pass through the clearing device; it is kept in the arcing current for the whole arc.`);
    }
  }
  if (feeds.length > 1 && settingTheArc(clearing).some(feed => !feed.path.deviceId)) {
    addRequired('Link a protective-device curve on every source path that feeds this location.');
  }
  if (leftOver) {
    addNote(`After ${clearing.time.toFixed(3)} s only ${leftOver.totalKA.toFixed(2)} kA (bolted) is left, from ${leftOver.paths.map(name).join(' and ') || 'motors'}. That is below the IEEE 1584-2018 range, so no energy is added for it.`);
  }
}

/** How long the device itself takes, when the arc duration was held to the maximum; null otherwise. */
function slowestDeviceTime(clearing) {
  const parts = clearing?.feeds ? clearing.feeds.map(feed => feed.clearing) : [clearing];
  const limited = parts.map(part => part?.deviceTime).filter(time => time > 0);
  return limited.length ? Math.max(...limited) : null;
}

/** Whether the equipment asks for the line side of its main, where the main does not clear the arc. */
function isLineSideOfMain(comp) {
  return /^line/i.test(String(pickValue(comp, 'arc_flash_side') ?? '').trim());
}

/** The study's maximum arc duration: the run option, else the Arc Flash page setting, else 2 s. */
function maximumArcDuration(options) {
  const entered = firstParsedNumeric(options?.maxArcDurationS, options?.oneLine ? null : getItem('studySettings', null)?.arcFlash?.maxArcDurationS);
  return entered !== null && entered > 0 ? entered : DEFAULT_MAX_ARC_DURATION_S;
}

/**
 * Arc flash at a transformer is worked out at each winding, with that winding's fault current and voltage,
 * and the side with the most incident energy is reported.
 * @param {{ windings: any[] }} fault
 * @param {(side: any) => any} evaluate
 */
function worstTransformerSide(fault, evaluate) {
  const evaluated = fault.windings.filter(side => side.threePhaseKA > 0);
  const sides = (evaluated.length ? evaluated : fault.windings.slice(0, 1)).map(side => ({ side, entry: evaluate(side) }));
  const { side, entry } = sides.reduce((worst, next) => (next.entry.incidentEnergy > worst.entry.incidentEnergy ? next : worst));
  entry.transformerSide = side.side;
  if (sides.length > 1) {
    entry.notes = [...(entry.notes || []), `Reported for the ${side.side} side, the worst of: ${sides.map(item => `${item.side.side} ${item.side.prefaultKV} kV ${item.entry.incidentEnergy} cal/cm²`).join(', ')}.`];
  }
  const missing = fault.windings.filter(item => !(item.threePhaseKA > 0)).flatMap(item => item.requiredInputs || []);
  if (evaluated.length && missing.length) {
    entry.requiredInputs = [...new Set([...(entry.requiredInputs || []), ...missing])];
    entry.calculationStatus = 'incomplete';
  }
  return entry;
}

/**
 * Compute incident energy and the arc-flash boundary using the full
 * IEEE 1584-2018 model (analysis/ieee1584.mjs — validated against the
 * standard's Annex D.1 and D.2 worked examples).
 *
 * For each equipment location the maximum (full) and minimum (reduced)
 * arcing-current scenarios are both evaluated — each with its own
 * protective-device clearing time, determined at the ARCING current — and the
 * worst-case incident energy is reported, per the standard.
 *
 * Where several sources feed the arc, or running motors add to it, each device is
 * timed on the part of the arcing current that passes through it, and the arc
 * lasts until the last device clears; see followArc().
 *
 * The bolted fault current is the one at the voltage before the fault. Short Circuit adds 5 % (ANSI) or the voltage factor
 * c of IEC 60909 to find the highest current a breaker may see. Here a higher current can make a device look faster and
 * the energy lower, and the examples of IEEE 1584-2018 Annex D (15 kA and 45 kA) are studied without it.
 *
 * Inputs and their defaults (each surfaced in the per-result
 * `notes`/`requiredInputs` when missing):
 *   - electrode configuration: VCB (box) / VOA (open air) when not provided
 *   - electrode gap:           25 mm when not provided
 *   - working distance:        455 mm (18 in) when not provided
 *   - enclosure size:          508 mm cube when dimensions are not provided
 *   - system voltage:          0.48 kV when not provided
 *   - clearing time:           0.2 s screening assumption when no usable,
 *                              reviewed curve or explicit input is available
 *                              (longer when a tabulated curve ends below the
 *                              arcing current at a longer time);
 *                              the maximum arc duration when the device is slower
 *                              than it, or the arcing current is below the curve
 *   - maximum arc duration:    2 s unless options.maxArcDurationS or the Arc Flash
 *                              page says otherwise
 *   - side of the main:        load side, unless arc_flash_side says line side
 *   - breaker opening time:    added to relay operate times (IEEE 1584-2002
 *                              Table 1 by voltage when the device has no
 *                              openingTime); see BREAKER_OPENING_CYCLES
 *   - system frequency:        60 Hz unless options.frequencyHz or a
 *                              component frequency_hz says otherwise
 *
 * Returns a map id -> { incidentEnergy, boundary, minimumArcRatingCalCm2,
 * calculationStatus, clearingTime }
 * where energy is in cal/cm^2 and boundary in millimeters.
 */
/**
 * @param {Record<string, any>} [options] study options; `shortCircuit` holds short-circuit options. With `oneLine`
 *   (and `cables` and `tccSettings`) that network is studied in place of the project's, and nothing is read from the project.
 */
export async function runArcFlash(options = {}) {
  const studyDate = new Date().toISOString().split('T')[0];
  let scOptions = {};
  if (options && typeof options === 'object') {
    if (options.shortCircuit && typeof options.shortCircuit === 'object') {
      scOptions = options.shortCircuit;
    } else if (Object.prototype.hasOwnProperty.call(options, 'method')) {
      scOptions = options;
    }
  }
  const ownNetwork = Boolean(options?.oneLine);
  const oneLine = ownNetwork ? options.oneLine : getOneLine();
  const { sheets } = oneLine;
  // Legacy saves hold a bare component array instead of sheets.
  const allComponents = /** @type {any[]} */ (Array.isArray(sheets[0]?.components)
    ? sheets.flatMap(s => s.components)
    : sheets);
  // Off-page link pairs are joined so the upstream device search can cross sheets.
  const comps = joinSheetLinks(allComponents.filter(c => c && c.type !== 'annotation' && c.type !== 'dimension')).components;
  const deviceIds = comps
    .filter(component => isProtectiveComponent(component) && component.tccId)
    .map(component => component.tccId);
  const providedDevices = Array.isArray(options?.deviceCatalog)
    ? options.deviceCatalog
    : (Array.isArray(scOptions?.deviceCatalog) ? scOptions.deviceCatalog : []);
  const devices = await loadDevices(deviceIds, providedDevices);
  const studyFrequencyHz = resolveSystemFrequencyHz(comps, options, scOptions, { siteFrequencyHz: ownNetwork ? null : siteValue(getSiteData(), 'frequencyHz') });
  const splitsCurrent = component => Boolean(component?.tccId) && isProtectiveComponent(component);
  const tccSettings = ownNetwork ? options.tccSettings ?? null : undefined;
  const faultsSplitAt = splitCurrentAt => runShortCircuit({
    ...scOptions,
    method: 'ANSI',
    atPrefaultVoltage: true,
    ...(ownNetwork ? { oneLine, cables: options.cables || [], tccSettings } : {}),
    frequencyHz: studyFrequencyHz,
    deviceCatalog: devices,
    splitCurrentAt,
  });
  const sc = faultsSplitAt(splitsCurrent);
  const componentById = new Map(comps.map(component => [component.id, component]));
  const nearestProtection = createProtectiveResolver(comps);
  /** @type {{ frequencyHz: number, maxArcDurationS: number, noDevice: Record<string, any>, tccSettings?: any }} */
  const loadSideStudy = { frequencyHz: studyFrequencyHz, maxArcDurationS: maximumArcDuration(options), noDevice: NO_DEVICE_CLEARING, tccSettings };
  const results = {};
  /** @param {any} comp @param {any} fault @param {Record<string, any>} sc @param {number | null} [sideKV] winding voltage when `fault` is one side of a transformer */
  const evaluateLocation = (comp, fault, sc, sideKV = null, study = loadSideStudy, protection = nearestProtection) => {
    const shortCircuitAvailable = Number.isFinite(fault?.threePhaseKA) && fault.threePhaseKA > 0;
    const Ibf = shortCircuitAvailable ? fault.threePhaseKA : 0;
    const compClearing = parseNumeric(pickValue(comp, 'clearing_time'));
    const deviceFor = component => (component && isProtectiveComponent(component)
      ? devices.find(d => d.id === component.tccId)
      : null);
    const enclosure = (pickValue(comp, 'enclosure') || 'box').toLowerCase();
    const gapRaw = parseNumeric(pickValue(comp, 'gap'));
    const gap = gapRaw !== null && gapRaw > 0 ? gapRaw : 25;
    const workingDistanceRaw = parseNumeric(pickValue(comp, 'working_distance'));
    const dist = workingDistanceRaw !== null && workingDistanceRaw > 0 ? workingDistanceRaw : 455;
    const heightRaw = firstParsedNumeric(pickValue(comp, 'enclosure_height'), pickValue(comp, 'box_height'));
    const widthRaw = firstParsedNumeric(pickValue(comp, 'enclosure_width'), pickValue(comp, 'box_width'));
    const depthRaw = firstParsedNumeric(pickValue(comp, 'enclosure_depth'), pickValue(comp, 'box_depth'));
    const h = heightRaw !== null && heightRaw > 0 ? heightRaw : 508;
    const w = widthRaw !== null && widthRaw > 0 ? widthRaw : 508;
    const de = depthRaw !== null && depthRaw > 0 ? depthRaw : 508;
    const cfgCandidate = pickValue(comp, 'electrode_config') ?? pickValue(comp, 'electrode_configuration') ?? null;
    const cfgRaw = typeof cfgCandidate === 'string' ? cfgCandidate.toUpperCase() : null;
    const cfg = cfgRaw !== null && ELECTRODE_CONFIGS.includes(cfgRaw) ? cfgRaw : (enclosure === 'open' ? 'VOA' : 'VCB');
    const voltageSettingRaw = firstParsedNumeric(pickValue(comp, 'kV'), pickValue(comp, 'baseKV'), pickValue(comp, 'prefault_voltage'));
    const componentVoltageV = resolveVoltage(comp);
    const V = sideKV ?? (voltageSettingRaw !== null && voltageSettingRaw > 0
      ? voltageSettingRaw
      : (componentVoltageV !== null && componentVoltageV > 0 ? componentVoltageV / 1000 : 0.48));

    const split = Array.isArray(fault?.faultCurrentSplit?.paths) && fault.faultCurrentSplit.paths.length ? fault.faultCurrentSplit : null;
    const componentOf = path => (path?.deviceId ? componentById.get(path.deviceId) : null);
    const linked = split ? split.paths.map(componentOf).filter(Boolean) : [];
    // With several devices this is replaced below by the one that clears last.
    let protectiveComp = split ? (linked[0] ?? null) : protection.findNearest(comp);
    let protectiveDevice = deviceFor(protectiveComp);

    // IEEE 1584-2018 incident-energy model. Evaluate BOTH the maximum (full)
    // and minimum (reduced) arcing-current scenarios — each with its own
    // clearing time evaluated at the arcing current — and report the worst-case
    // energy, as the standard requires (a lower arcing current can clear more
    // slowly and yield higher energy).
    const afParams = { EC: cfg, Voc_kV: V, Ibf_kA: Ibf, G_mm: gap, D_mm: dist };
    const modelRange = withinModelRange({ ...afParams, width_mm: w });
    let energy = 0;        // worst-case incident energy, cal/cm²
    let boundary = 0;      // worst-case arc-flash boundary, mm
    let time = 0;          // clearing time of the governing case, s
    let Ia = 0;            // arcing current of the governing case, kA
    let modelCF = 1;       // enclosure size correction factor
    let modelEES = null;   // equivalent enclosure size, inches
    let governingCase = null;
    let fullClearing = /** @type {Record<string, any> | null} */ (null);
    let reducedClearing = /** @type {Record<string, any> | null} */ (null);
    let afError = null;
    if (Ibf > 0) {
      try {
        const ac = arcingCurrents({ ...afParams, height_mm: h, width_mm: w, depth_mm: de });
        modelCF = ac.CF;
        modelEES = ac.EES;
        /** @param {'full' | 'reduced'} which @returns {{ clearing: Record<string, any>, energy: number, boundary: number, iArc: number }} */
        const evaluate = which => {
          // A clearing time entered on the equipment stands for all of its sources.
          if (split && compClearing === null) {
            return followArc({
              split,
              boltedKA: Ibf,
              which,
              params: afParams,
              box: { height_mm: h, width_mm: w, depth_mm: de },
              maxArcDurationS: study.maxArcDurationS,
              timePath: (arcKA, path) => {
                const component = componentOf(path);
                return component
                  ? clearingTime(comp, arcKA, devices, component, sc, deviceFor(component), study)
                  : { ...study.noDevice };
              },
            });
          }
          const clearing = clearingTime(comp, ac[which].iArc, devices, protectiveComp, sc, protectiveDevice, study);
          const result = incidentEnergy(afParams, ac, which, clearing.time);
          return { clearing, energy: result.E_cal, boundary: result.AFB_mm, iArc: result.iArc_kA };
        };
        const full = evaluate('full');
        const reduced = evaluate('reduced');
        fullClearing = full.clearing;
        reducedClearing = reduced.clearing;
        const reducedGoverns = Number.isFinite(reduced.energy) && reduced.energy > full.energy;
        const worst = reducedGoverns ? reduced : full;
        governingCase = reducedGoverns ? 'reduced (minimum arcing current)' : 'full (maximum arcing current)';
        time = worst.clearing.time;
        Ia = Number.isFinite(worst.iArc) ? worst.iArc : 0;
        energy = Number.isFinite(worst.energy) && worst.energy > 0 ? worst.energy : 0;
        boundary = Number.isFinite(worst.boundary) && worst.boundary > 0 ? worst.boundary : 0;
      } catch (e) {
        afError = e;
      }
    }
    const governingClearing = /** @type {Record<string, any> | null} */ (governingCase?.startsWith('reduced') ? reducedClearing : fullClearing);
    const deviceTime = slowestDeviceTime(governingClearing);
    if (governingClearing?.feeds) {
      protectiveComp = componentOf(governingClearing.lastPath);
      protectiveDevice = deviceFor(protectiveComp);
    }
    const upstreamClearing = protectiveComp && protectiveComp !== comp
      ? parseNumeric(pickValue(protectiveComp, 'clearing_time'))
      : null;
    // This calculation uses the incident-energy analysis method. NFPA 70E's
    // PPE-category tables are a separate selection method and must not be
    // assigned by mapping calculated energy to category thresholds.
    const minimumArcRating = energy > 1.2 ? Math.ceil(energy * 100) / 100 : 0;
    const voltage = sideKV !== null ? sideKV * 1000 : resolveVoltage(comp);
    const approaches = computeApproachDistances(voltage);
    const notes = [];
    const requiredInputs = [];
    const addNote = message => {
      if (message && !notes.includes(message)) notes.push(message);
    };
    const addRequired = message => {
      if (message && !requiredInputs.includes(message)) requiredInputs.push(message);
    };
    const motorShare = Number(fault?.faultCurrentSplit?.motorShare) || 0;
    if (governingClearing?.feeds) describeFeeds(governingClearing, motorShare, path => resolveEquipmentTag(componentById.get(path.deviceId || path.sourceId)), addNote, addRequired);
    if (fault?.faultCurrentSplit?.reason && compClearing === null) {
      addNote(`How the fault current divides among the devices feeding this location could not be solved (${fault.faultCurrentSplit.reason}) The device was timed on the total arcing current, which can understate its clearing time.`);
      addRequired('Resolve the network data so that each device can be timed on its own share of the arcing current.');
    }
    [fullClearing, reducedClearing].filter(evaluation => evaluation != null).flatMap(evaluation => (
      evaluation.feeds ? settingTheArc(evaluation).map(feed => feed.clearing) : [evaluation]
    )).forEach(evaluation => {
      addNote(evaluation.note);
      addNote(evaluation.issue);
      addNote(evaluation.readinessIssue);
      if (evaluation.issue || evaluation.readinessIssue) {
        addRequired('Provide a calculation-ready protective-device record or a reviewed explicit clearing time covering both full and reduced arcing currents.');
      }
    });
    if (!shortCircuitAvailable) {
      addNote('No short-circuit study current was available; bolted fault current was assumed.');
      addRequired('Provide a short-circuit result for this location to validate the incident energy.');
    }
    if (Array.isArray(fault?.warnings) && fault.warnings.length) {
      fault.warnings.forEach(addNote);
      addRequired('Provide impedance data for the upstream path to compute realistic fault current.');
    }
    if (Ibf > 100) {
      addNote(`Bolted fault current ${Ibf.toFixed(2)} kA is very high; confirm conductor and source data.`);
    } else if (Ibf <= 0) {
      addNote('Bolted fault current resolved to 0 kA; check connectivity and source definitions.');
      addRequired('Confirm the upstream source and conductors provide a non-zero fault current.');
    }
    // An explicit equipment or upstream clearing time is a complete source
    // even when no library protective-device component is linked. Only ask
    // for a device association when the calculation had to fall back to the
    // screening default.
    if ((!protectiveComp && compClearing === null && upstreamClearing === null)
      || (protectiveComp && !protectiveComp.tccId && compClearing === null && upstreamClearing === null)) {
      addNote('Clearing time defaulted to 0.2 s because no protective device data was linked.');
      addRequired('Associate a protective device time-current curve or specify a clearing time.');
    } else if (protectiveComp?.tccId && !protectiveDevice && compClearing === null && upstreamClearing === null) {
      addNote('Protective device curve reference was not found; clearing time used default assumptions.');
      addRequired('Ensure the protective device library includes the referenced curve.');
    }
    if (workingDistanceRaw === null) {
      addNote('Working distance not provided; defaulted to 455 mm (18 in).');
      addRequired('Document the working distance used for arc flash analysis.');
    }
    if (gapRaw === null) {
      addNote('Electrode gap not provided; defaulted to 25 mm.');
      addRequired('Provide the electrode gap to refine the arc flash calculation.');
    }
    if (heightRaw === null || widthRaw === null || depthRaw === null) {
      addNote('Enclosure dimensions missing; assumed a 508 mm cube for the enclosure size correction.');
      addRequired('Specify enclosure height, width, and depth for this equipment.');
    }
    if (!Number.isFinite(voltage)) {
      addNote('Nominal voltage unavailable; approach boundaries could not be derived.');
      addRequired('Provide the equipment nominal voltage to compute approach boundaries.');
    } else if (voltage !== null && voltage > 800000) {
      addNote('Approach boundaries are not covered above 800 kV; take them from the standard your site uses.');
    }
    if (voltageSettingRaw !== null && voltageSettingRaw <= 0) {
      addNote('Nominal voltage value was non-positive; defaulted to 0.48 kV for calculations.');
    } else if (voltageSettingRaw === null && !(componentVoltageV !== null && componentVoltageV > 0)) {
      addNote('No nominal voltage provided; defaulted to 0.48 kV for the energy model.');
    }
    if (energy > 40) {
      addNote('Incident energy exceeds 40 cal/cm². Use the incident-energy method for PPE selection, verify protective coordination, and prioritize engineering mitigation.');
    }
    if (boundary > 20000) {
      addNote('Arc flash boundary exceeds 20 m; confirm the clearing time and working distance inputs.');
    }
    if (Ibf > 0 && !modelRange.ok) {
      addNote(`Inputs fall outside the IEEE 1584-2018 model validity range (${modelRange.reasons.join('; ')}); the incident energy is an extrapolation and may be inaccurate.`);
      addRequired('Bring voltage, bolted fault current, gap, enclosure width, and working distance within the IEEE 1584-2018 range, or use an alternative method.');
    }
    if (afError) {
      addNote('Incident energy could not be evaluated with the IEEE 1584-2018 model for this equipment; check the input parameters.');
    }
    if (governingCase) {
      addNote(`Worst-case incident energy governed by the ${governingCase} scenario per IEEE 1584-2018.`);
    }
    const upstreamDeviceName = linked.length > 1
      ? linked.map(resolveEquipmentTag).join(' + ')
      : formatProtectiveDeviceName(linked[0] || protectiveComp, linked.length ? deviceFor(linked[0]) : protectiveDevice);
    const entry = {
      incidentEnergy: Number(energy.toFixed(2)),
      boundary: Number(boundary.toFixed(1)),
      ppeCategory: null,
      ppeSelectionMethod: 'incident-energy',
      minimumArcRatingCalCm2: minimumArcRating,
      clearingTime: Number(time.toFixed(3)),
      nominalVoltage: voltage,
      workingDistance: Number(dist.toFixed(1)),
      limitedApproach: approaches.limited,
      restrictedApproach: approaches.restricted,
      equipmentTag: resolveEquipmentTag(comp),
      upstreamDevice: upstreamDeviceName,
      studyDate,
      calculationStatus: requiredInputs.length ? 'incomplete' : 'calculated',
      calculationInputs: {
        model: 'IEEE 1584-2018',
        boltedFaultCurrentKA: Number(Math.max(Ibf, 0).toFixed(2)),
        boltedFaultCurrentBasis: 'At the voltage before the fault, without the voltage factor of Short Circuit',
        arcingCurrentKA: Number(Ia.toFixed(2)),
        clearingTimeSeconds: Number(time.toFixed(3)),
        clearingTimeSource: governingClearing?.source || 'unavailable',
        clearingCurveStatus: governingClearing?.curveStatus || null,
        clearingCurveDomainA: governingClearing?.domain || null,
        clearingTimeComponents: governingClearing?.components || null,
        maximumArcDurationSeconds: study.maxArcDurationS,
        ...(deviceTime !== null ? { deviceClearingTimeSeconds: Number(deviceTime.toFixed(3)) } : {}),
        ...(governingClearing && isSplit(governingClearing.feeds) ? {
          clearingBySource: governingClearing.feeds.map(feed => ({
            device: feed.path.deviceId ? resolveEquipmentTag(componentOf(feed.path)) : null,
            source: feed.path.deviceId ? null : resolveEquipmentTag(componentById.get(feed.path.sourceId)),
            protectiveDeviceId: componentOf(feed.path)?.tccId || null,
            sharePct: Number((feed.share * 100).toFixed(1)),
            arcingCurrentKA: Number(feed.currentKA.toFixed(2)),
            clearingTimeSeconds: Number(feed.clearing.time.toFixed(3)),
            clearingTimeSource: feed.clearing.source,
          })),
          arcStages: governingClearing.stages.map(stage => ({
            startSeconds: Number(stage.start.toFixed(3)),
            endSeconds: Number(stage.end.toFixed(3)),
            boltedFaultCurrentKA: Number(stage.params.Ibf_kA.toFixed(2)),
            arcingCurrentKA: Number(stage.ac[governingClearing.which].iArc.toFixed(2)),
          })),
          motorSharePct: Number((motorShare * 100).toFixed(1)),
        } : {}),
        protectiveDeviceId: protectiveDevice?.id || protectiveComp?.tccId || null,
        protectiveDeviceLibraryStatus: protectiveDevice
          ? assessProtectiveDeviceLibraryEntry(protectiveDevice).status
          : null,
        protectiveDeviceSourceFingerprint: protectiveDevice
          ? fingerprintStudySource(protectiveDevice)
          : null,
        governingScenario: governingCase || 'n/a',
        electrodeConfiguration: cfg,
        enclosureType: enclosure,
        enclosureCorrectionFactor: Number(modelCF.toFixed(3)),
        equivalentEnclosureSizeIn: modelEES === null ? null : Number(modelEES.toFixed(2)),
        gapMM: Number(gap.toFixed(1)),
        workingDistanceMM: Number(dist.toFixed(1)),
        boxHeightMM: Number(h.toFixed(1)),
        boxWidthMM: Number(w.toFixed(1)),
        boxDepthMM: Number(de.toFixed(1)),
        voltageKVUsed: Number(V.toFixed(3)),
        withinModelRange: modelRange.ok,
        faultCurrentSource: shortCircuitAvailable ? 'shortCircuitStudy' : 'assumed'
      }
    };
    if (notes.length) entry.notes = notes;
    if (requiredInputs.length) entry.requiredInputs = requiredInputs;
    return entry;
  };
  /**
   * An arc on the line side of the main is not cleared by the main. The devices nearest the equipment are
   * left out, the current is divided among those above them, and the worse of the two sides is reported.
   */
  const lineSideResult = (comp, loadSide) => {
    const paths = sc[comp.id]?.faultCurrentSplit?.paths;
    const mains = new Set((Array.isArray(paths) && paths.length
      ? paths.map(path => path.deviceId)
      : [nearestProtection.findNearest(comp)?.id]).filter(Boolean));
    if (!mains.size) return loadSide;
    const above = comps.map(item => (mains.has(item.id) ? { ...item, tccId: undefined, clearing_time: undefined } : item));
    const faults = faultsSplitAt(component => !mains.has(component?.id) && splitsCurrent(component));
    const lineSide = evaluateLocation(above.find(item => item.id === comp.id) || comp, faults[comp.id], faults, null, {
      ...loadSideStudy,
      noDevice: {
        ...NO_DEVICE_CLEARING,
        time: loadSideStudy.maxArcDurationS,
        source: 'maximum-arc-duration-assumption',
        issue: `No protective device with a curve is linked above the main, so an arc on its line side is given the ${loadSideStudy.maxArcDurationS} s maximum arc duration.`,
      },
    }, createProtectiveResolver(above));
    const names = [...mains].map(id => resolveEquipmentTag(componentById.get(id))).join(' and ');
    const governing = loadSide.incidentEnergy > lineSide.incidentEnergy ? loadSide : lineSide;
    governing.notes = [...(governing.notes || []), `Line side of the main: ${names} is not counted as clearing the arc, which gives ${lineSide.incidentEnergy} cal/cm²; the load side gives ${loadSide.incidentEnergy} cal/cm². The higher is reported.`];
    governing.calculationInputs.mainDeviceSide = governing === lineSide ? 'line' : 'load';
    return governing;
  };
  comps.forEach(comp => {
    const fault = sc[comp.id];
    results[comp.id] = fault?.windings
      ? worstTransformerSide(fault, side => evaluateLocation(comp, side, { ...sc, [comp.id]: side }, side.prefaultKV))
      : evaluateLocation(comp, fault, sc);
    if (!fault?.windings && isLineSideOfMain(comp)) results[comp.id] = lineSideResult(comp, results[comp.id]);
  });
  const resultEntries = Object.values(results);
  results._runMetadata = {
    studyKey: 'arcFlash',
    runAt: new Date().toISOString(),
    sourceFingerprint: fingerprintStudySource(oneLine),
    resultCount: resultEntries.length,
    incompleteCount: resultEntries.filter(result => result.calculationStatus === 'incomplete').length,
  };
  return results;
}

/**
 * Generate a "constant incident energy" limit curve for overlay on a TCC chart,
 * using the full IEEE 1584-2018 model (analysis/ieee1584.mjs).
 *
 * For each bolted fault current in currentRangeKA, computes the maximum clearing
 * time that keeps incident energy at or below thresholdCalCm2. Because incident
 * energy is linear in clearing time, the time is solved directly:
 *   E(T) = E(1 s) · T  ⟹  T = E_threshold / E(1 s)
 * The point is placed at the ARCING current, which is what the protective device
 * carries, for both the full and the reduced arcing current. At 480 V a 20 kA
 * bolted fault gives about 15 kA and 13 kA, so an instantaneous pickup between
 * those and 20 kA does not trip. Where the two cases overlap the shorter time is
 * used.
 *
 * Parameters (each has an alias):
 *   cfg or EC       - electrode configuration (VCB, VCBB, HCB, VOA, HOA)
 *   V or Voc_kV     - system voltage in kV
 *   gap or G_mm     - conductor gap in mm
 *   dist or D_mm    - working distance in mm
 *   enclosure       - 'open' or 'box' (selects default config)
 *   height_mm, width_mm, depth_mm - enclosure dimensions (default 508 mm cube)
 *
 * @param {{ cfg?: string, EC?: string, V?: number, Voc_kV?: number, gap?: number, G_mm?: number, dist?: number, D_mm?: number, enclosure?: string, height_mm?: number, width_mm?: number, depth_mm?: number } | null} params
 * @param {number} thresholdCalCm2      - incident energy limit in cal/cm²
 * @param {number[]} currentRangeKA     - bolted fault currents (kA) to sweep
 * @returns {{ current: number, time: number }[]} arcing current (A, at the arc's voltage) and time, sorted by ascending current
 */
export function incidentEnergyLimitCurve(params, thresholdCalCm2, currentRangeKA) {
  const p = params || {};
  const enclosure = (p.enclosure || 'box').toLowerCase();
  const cfgCandidate = p.EC ?? p.cfg;
  const cfgRaw = typeof cfgCandidate === 'string' ? cfgCandidate.toUpperCase() : null;
  const EC = cfgRaw !== null && ELECTRODE_CONFIGS.includes(cfgRaw) ? cfgRaw : (enclosure === 'open' ? 'VOA' : 'VCB');
  const Voc_kV = p.Voc_kV ?? p.V ?? 0.48;
  const G_mm = p.G_mm ?? p.gap ?? 25;
  const D_mm = p.D_mm ?? p.dist ?? 455;
  const height_mm = p.height_mm ?? 508;
  const width_mm = p.width_mm ?? 508;
  const depth_mm = p.depth_mm ?? 508;

  const E = thresholdCalCm2;
  if (!(E > 0) || !Array.isArray(currentRangeKA) || currentRangeKA.length === 0) return [];
  const E_threshold_J = E * 4.184;

  /** @type {Record<'full' | 'reduced', { current: number, time: number }[]>} */
  const cases = { full: [], reduced: [] };
  for (const Ibf of currentRangeKA) {
    if (!(Ibf > 0)) continue;
    const afParams = { EC, Voc_kV, Ibf_kA: Ibf, G_mm, D_mm };
    if (!withinModelRange(afParams).ok) continue;
    try {
      const ac = arcingCurrents({ ...afParams, height_mm, width_mm, depth_mm });
      for (const which of /** @type {const} */ (['full', 'reduced'])) {
        const eAt1s = incidentEnergy(afParams, ac, which, 1).E_J; // J/cm² at T = 1 s
        const current = ac[which].iArc * 1000;
        if (!(eAt1s > 0) || !(current > 0)) continue;
        const t = E_threshold_J / eAt1s; // seconds (energy is linear in time)
        if (t > 0 && t <= 100) cases[which].push({ current, time: t });
      }
    } catch {
      // Skip currents that fall outside the model's numeric domain.
    }
  }
  const byCurrent = (/** @type {{ current: number }} */ a, /** @type {{ current: number }} */ b) => a.current - b.current;
  Object.values(cases).forEach(points => points.sort(byCurrent));
  const timeAt = (/** @type {{ current: number, time: number }[]} */ points, /** @type {number} */ current) => (
    points.length > 1 ? evaluateTimeCurrentCurve(points, current, { boundary: 'lower', outOfRange: 'reject' }).time : null
  ) ?? Infinity;
  return [
    ...cases.full.map(point => ({ ...point, time: Math.min(point.time, timeAt(cases.reduced, point.current)) })),
    ...cases.reduced.map(point => ({ ...point, time: Math.min(point.time, timeAt(cases.full, point.current)) })),
  ].sort(byCurrent);
}
