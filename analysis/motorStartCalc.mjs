/**
 * Motor Starting Calculation — pure logic, no rendering dependencies.
 *
 * This module contains only the calculation functions from analysis/motorStart.js
 * and can be safely imported in Node.js server-side contexts where CDN URLs
 * (used by the browser-only d3 import in motorStart.js) are unavailable.
 *
 * The browser entry point (analysis/motorStart.js) re-exports these functions
 * and adds d3-based chart rendering on top.
 *
 * @module analysis/motorStartCalc
 */

import { getOneLine } from '../dataStore.mjs';
import { KW_PER_HP, enteredPowerFactor } from './loadPower.mjs';

function parseNum(val) {
  if (typeof val === 'number') return val;
  const m = String(val || '').match(/([0-9.]+)/);
  return m ? Number(m[1]) : 0;
}

/** Horsepower of a rating: 100, "100 HP", or "75 kW" at 0.746 kW per hp. A bare number is horsepower. */
export function ratedHorsepower(value) {
  const text = String(value ?? '').replace(/,(?=\d{3}(?!\d))/g, '');
  const horsepower = text.match(/([\d.]+)\s*(?:hp|bhp|horsepower)\b/i);
  if (horsepower) return Number(horsepower[1]);
  const watts = text.match(/([\d.]+)\s*([mk]?)w\b/i);
  if (watts) return Number((Number(watts[1]) * { m: 1000, k: 1, '': 0.001 }[watts[2].toLowerCase()] / KW_PER_HP).toFixed(2));
  return parseNum(value);
}

export const MOTOR_START_LIMITS = Object.freeze({ motors: 128, curvePoints: 256, totalCurvePoints: 4096, curveCharacters: 16384, totalCurveCharacters: 65536 });

function motorStartError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// Check every supported representation before starting any synchronous study.
// Unused aliases are checked too, so switching precedence cannot evade a budget.
export function validateMotorStartWorkload(components) {
  let motors = 0;
  let totalPoints = 0;
  let totalCharacters = 0;
  for (const component of components) {
    if (!isMotorComponent(component)) continue;
    motors += 1;
    if (motors > MOTOR_START_LIMITS.motors) {
      throw motorStartError('MOTOR_START_WORK_LIMIT', `Motor starting supports at most ${MOTOR_START_LIMITS.motors} motors per study.`);
    }
    for (const container of [component, component.props]) {
      for (const key of ['load_torque_curve', 'load_torque']) {
        const spec = container?.[key];
        if (spec === undefined || spec === null || spec === '') continue;
        if (typeof spec !== 'string' && !Array.isArray(spec)) {
          throw motorStartError('MOTOR_START_CURVE_INVALID', 'Torque curves must be strings or arrays of speed:torque strings.');
        }
        if (Array.isArray(spec) && spec.length > MOTOR_START_LIMITS.curvePoints) {
          throw motorStartError('MOTOR_START_WORK_LIMIT', 'Torque curve workload exceeds the supported study limits.');
        }
        const characters = typeof spec === 'string' ? spec.length : spec.reduce((sum, point) => sum + (typeof point === 'string' ? point.length : MOTOR_START_LIMITS.curveCharacters + 1), 0);
        totalCharacters += characters;
        if (characters > MOTOR_START_LIMITS.curveCharacters || totalCharacters > MOTOR_START_LIMITS.totalCurveCharacters
          || (Array.isArray(spec) && spec.length > MOTOR_START_LIMITS.curvePoints)) {
          throw motorStartError('MOTOR_START_WORK_LIMIT', 'Torque curve workload exceeds the supported study limits.');
        }
        const points = typeof spec === 'string' ? spec.split(/[,\s]+/).filter(Boolean) : spec;
        totalPoints += points.length;
        if (points.length > MOTOR_START_LIMITS.curvePoints || totalPoints > MOTOR_START_LIMITS.totalCurvePoints) {
          throw motorStartError('MOTOR_START_WORK_LIMIT', 'Torque curve workload exceeds the supported study limits.');
        }
        for (const point of points) {
          const values = point.split(':');
          if (values.length !== 2 || values.some(value => !value.trim() || !Number.isFinite(Number(value)))) {
            throw motorStartError('MOTOR_START_CURVE_INVALID', 'Torque curve points must contain finite speed:torque values.');
          }
        }
      }
    }
  }
}

function parseTorqueCurve(spec) {
  if (!spec) return () => 0;
  const pts = [];
  if (Array.isArray(spec)) {
    spec.forEach(p => {
      const [s, t] = p.split(':');
      pts.push({ s: Number(s), t: Number(t) });
    });
  } else if (typeof spec === 'string') {
    spec.split(/[,\s]+/).forEach(p => {
      if (!p) return;
      const [s, t] = p.split(':');
      pts.push({ s: Number(s), t: Number(t) });
    });
  }
  pts.sort((a, b) => a.s - b.s);
  return (speedFrac) => {
    const sp = speedFrac * 100;
    let p1 = pts[0] || { s: 0, t: 0 };
    let p2 = pts[pts.length - 1] || { s: 100, t: 100 };
    if (pts.length > 1 && sp >= pts[0].s && sp <= pts[pts.length - 1].s) {
      // First upper endpoint at/above speed preserves the original first
      // matching interval, including repeated speed points.
      let low = 0;
      let high = pts.length - 1;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (pts[middle].s < sp) low = middle + 1;
        else high = middle;
      }
      const upper = Math.max(1, low);
      p1 = pts[upper - 1];
      p2 = pts[upper];
    }
    const ratio = (sp - p1.s) / ((p2.s - p1.s) || 1);
    const torquePct = p1.t + (p2.t - p1.t) * ratio;
    return torquePct / 100;
  };
}

/** The first of the values that is a number above zero, or null. A blank field is not a value. */
function firstPositive(...values) {
  return values.map(Number).find(value => Number.isFinite(value) && value > 0) ?? null;
}

// Speed-torque shape for a motor whose own curve is not entered. NEMA's guide puts Design B locked-rotor
// torque at 80 to 100 % of full-load torque and breakdown torque at about 200 %; the low end is used here.
// https://www.nema.org/docs/default-source/motor-and-generator-guides-and-resources-library/6-electric-motor-terminology-and-performance-characteristics-v2.pdf
// Design B slip at rated load is below 5 %: https://online.flippingbook.com/view/954046886/1341/
const DEFAULT_LOCKED_ROTOR_TORQUE_PU = 0.8;
const DEFAULT_BREAKDOWN_TORQUE_PU = 2;
export const RATED_SLIP = 0.05;

/**
 * Torque (per unit of rated) and current (per unit of locked rotor) of a squirrel-cage motor against slip, at
 * rated voltage. Torque follows the Kloss equation T = 2 Tb / (s/sb + sb/s), which gives the breakdown torque
 * Tb at slip sb and rated torque at rated slip, plus a term in s that brings it to the locked-rotor torque at
 * standstill. Current is that of the same circuit, |I| = V / |R/s + jX| with sb = R/X.
 */
export function motorSpeedCurve(component) {
  const read = key => firstPositive(component?.[key], component?.props?.[key]);
  const lockedRotor = (read('locked_rotor_torque_pct') ?? DEFAULT_LOCKED_ROTOR_TORQUE_PU * 100) / 100;
  const entered = (read('breakdown_torque_pct') ?? 0) / 100;
  const breakdown = entered > 1 ? entered : DEFAULT_BREAKDOWN_TORQUE_PU;
  const breakdownSlip = RATED_SLIP * (breakdown + Math.sqrt(breakdown * breakdown - 1));
  const kloss = slip => 2 * breakdown / (slip / breakdownSlip + breakdownSlip / slip);
  const correction = lockedRotor - kloss(1);
  return {
    breakdownSlip,
    torque: slip => Math.max(0, kloss(slip) + correction * slip),
    current: slip => Math.sqrt((1 + breakdownSlip ** 2) / (1 + (breakdownSlip / slip) ** 2))
  };
}

/**
 * Return starting profile parameters for a motor component.
 * Supported starter_type values:
 *   'dol'             – Direct-on-line (default)
 *   'vfd'             – Variable-frequency drive
 *   'soft_starter'    – Reduced-voltage ramp
 *   'wye_delta'       – Wye-start, delta-run
 *   'autotransformer' – Autotransformer reduced-voltage start
 */
export function getStarterProfile(c) {
  const type = (
    c.starter_type
    ?? c.props?.starter_type
    ?? 'dol'
  ).toString().toLowerCase().replace(/[-\s]/g, '_');
  return {
    type,
    vfdCurrentLimitPu: Number(c.vfd_current_limit_pu ?? c.props?.vfd_current_limit_pu ?? c.current_limit_pu ?? c.props?.current_limit_pu) || 1.1,
    // Null when no limit is entered: the starter then lets the current follow its voltage ramp.
    softStartCurrentLimitPu: firstPositive(c.current_limit_pu, c.props?.current_limit_pu),
    initialVoltagePu:  Number(c.initial_voltage_pu   ?? c.props?.initial_voltage_pu)   || 0.3,
    rampTimeSec:       Number(c.ramp_time_s           ?? c.props?.ramp_time_s)           || 10,
    wyeDeltaSwitchTimeSec: Number(c.wye_delta_switch_time_s ?? c.props?.wye_delta_switch_time_s) || 5,
    autotransformerTap: Number(c.autotransformer_tap  ?? c.props?.autotransformer_tap)   || 0.65,
  };
}

/** Starting (locked-rotor) power factor entered on a motor, 0 to 1, or null. */
export function enteredStartingPowerFactor(record) {
  const value = firstPositive(record?.starting_pf, record?.props?.starting_pf);
  if (value === null || value > 100) return null;
  return value > 1 ? value / 100 : value;
}

/**
 * The share of the supply voltage lost while a start draws `x`, which is its kVA at rated voltage over the
 * short-circuit kVA. A starting motor is a fixed impedance, so the voltage divides between it and the supply:
 * dip = 1 - 1 / |1 + x at the angle between the two|, and x / (1 + x) with no angle.
 * https://www.cedengineering.com/userfiles/Introduction%20to%20Motor%20Starting%20Analysis-R1.pdf : V = V0 (1 - kVAm / (kVAm + kVAsc)).
 * @param {number} x
 * @param {{ theveninR?: number, theveninX?: number, startingPowerFactor?: number | null }} [angles] with no starting
 *   power factor the two add in line, which is the deepest dip they can give
 */
export function startingDipPu(x, { theveninR = 0, theveninX = 0, startingPowerFactor = null } = {}) {
  const angle = startingPowerFactor ? Math.atan2(theveninX, theveninR) - Math.acos(startingPowerFactor) : 0;
  return Math.max(0, 1 - 1 / Math.hypot(1 + x * Math.cos(angle), x * Math.sin(angle)));
}

export function isMotorComponent(component) {
  const subtype = `${component?.subtype || ''}`.toLowerCase();
  const type = `${component?.type || ''}`.toLowerCase();
  return subtype === 'motor_load'
    || type === 'motor_load'
    || subtype === 'motor'
    || type === 'motor'
    || type === 'motor_controller'
    || type === 'motor_starter'
    || subtype === 'vfd'
    || subtype === 'soft_starter'
    || subtype.includes('starter')
    || Boolean(component?.motor);
}

export function normalizeMotorStartInput(component = {}, overrides = {}) {
  const merged = { ...component, ...overrides, props: { ...(component.props || {}), ...(overrides.props || {}) } };
  const props = merged.props;
  const voltageKv = Number(props.rated_voltage_kv ?? props.baseKV);
    const effRaw = Number(merged.efficiency ?? merged.eff ?? props.full_load_efficiency_pct ?? props.efficiency ?? props.eff);
  return {
    id: merged.id,
    label: merged.tag || merged.name || merged.label || merged.id || 'Motor',
    hp: ratedHorsepower(merged.rating || merged.hp || props.rated_hp || props.hp),
    volts: Number(merged.voltage ?? merged.volts ?? props.voltage ?? props.volts) || (voltageKv ? voltageKv * 1000 : 0),
    // `pf` is what this page's own field writes, so it comes before the Load List's `powerFactor`.
    powerFactor: enteredPowerFactor(merged.pf ? { pf: merged.pf } : merged) ?? NaN,
    startingPowerFactor: enteredStartingPowerFactor(merged),
    efficiency: effRaw > 1 ? effRaw / 100 : effRaw,
    inrushMultiple: Number(merged.inrushMultiple ?? merged.lr_current_pu ?? props.inrushMultiple ?? props.lr_current_pu),
    theveninR: Number(merged.thevenin_r ?? props.thevenin_r ?? merged.theveninR ?? props.theveninR),
    theveninX: Number(merged.thevenin_x ?? props.thevenin_x ?? merged.theveninX ?? props.theveninX),
    inertia: Number(merged.inertia ?? props.inertia),
    loadTorqueCurve: merged.load_torque_curve ?? merged.load_torque ?? props.load_torque_curve ?? props.load_torque ?? null,
    locked_rotor_torque_pct: firstPositive(merged.locked_rotor_torque_pct, props.locked_rotor_torque_pct),
    breakdown_torque_pct: firstPositive(merged.breakdown_torque_pct, props.breakdown_torque_pct),
    speedRpm: firstPositive(merged.speed, merged.synchronous_speed_rpm, props.synchronous_speed_rpm, props.speed) || 1800,
    ...getStarterProfile(merged)
  };
}

export function validateMotorStartInput(input = {}) {
  const errors = [];
  if (!(input.hp > 0)) errors.push('rated horsepower');
  if (!(input.volts > 0)) errors.push('rated voltage');
  if (!(input.powerFactor > 0 && input.powerFactor <= 1)) errors.push('power factor');
  if (!(input.efficiency > 0 && input.efficiency <= 1)) errors.push('efficiency');
  if (!(input.inrushMultiple > 0)) errors.push('locked-rotor current multiple');
  if (!(Math.hypot(input.theveninR, input.theveninX) > 0)) errors.push('Thevenin R or X');
  if (input.type !== 'vfd' && !(input.inertia > 0)) errors.push('combined inertia');
  if (input.type !== 'vfd' && loadTorqueState(input.loadTorqueCurve) === 'invalid') errors.push('load torque as pairs of speed and torque');
  return {
    ready: errors.length === 0,
    errors
  };
}

/**
 * Steps a motor up to speed: the torque of its speed-torque curve at the voltage it gets, less the load's torque, over
 * the inertia. The One-Line study and the Motor Starting page both use it.
 * https://www.aerovent.com/wp-content/uploads/2018/12/Application-Guide-for-Selecting-AC-Motors-Capable-of-Overcoming-Fan-Inertia-FE-1800.pdf
 * does the same by hand: t = WR2 x (rpm2 - rpm1) / (308 x T), T being motor torque less fan torque at each step.
 * @returns {{ peakLineAmps: number, deepestDip: number, accelTime: number | null, reachedSpeed: boolean }}
 *   `accelTime` is null without an inertia, and 60 with `reachedSpeed` false when the motor stalls
 */
function stepMotorStart({ hp, volts, lockedRotorAmps, inrushMultiple, zThevenin, supply, inertia, speedRpm, profile, loadCurve, curve }) {
  const wSync = 2 * Math.PI * speedRpm / 60;
  const baseTorque = hp ? (hp * 746) / wSync : 0;
  let deepestDip = 0;
  let peakLineAmps = 0;
  /**
   * The voltage the starter gives the motor, per unit, and the line current per unit of locked-rotor current,
   * at a time and slip. Torque goes with the square of that voltage.
   */
  const starterOutput = (time, slip) => {
    if (profile.type === 'soft_starter') {
      const voltage = profile.initialVoltagePu + (1 - profile.initialVoltagePu) * Math.min(time / profile.rampTimeSec, 1);
      const limit = profile.softStartCurrentLimitPu ? profile.softStartCurrentLimitPu / (inrushMultiple * curve.current(slip)) : Infinity;
      return { voltage, line: voltage, limit };
    }
    if (profile.type === 'wye_delta') {
      // Each winding sees 1/sqrt(3) of line voltage in wye: a third of the line current and torque.
      return time < profile.wyeDeltaSwitchTimeSec ? { voltage: 1 / Math.sqrt(3), line: 1 / 3 } : { voltage: 1, line: 1 };
    }
    if (profile.type === 'autotransformer') {
      // The motor sees tap x voltage and draws tap x its locked-rotor current; the line carries tap^2 of it.
      return { voltage: profile.autotransformerTap, line: profile.autotransformerTap ** 2 };
    }
    return { voltage: 1, line: 1 };
  };
  /** Record the current and sag of one moment and give the motor torque there, in N.m. */
  const sample = (time, slip) => {
    const { voltage, line, limit = Infinity } = starterOutput(time, slip);
    const fullAmps = lockedRotorAmps * curve.current(slip);
    peakLineAmps = Math.max(peakLineAmps, fullAmps * Math.min(line, limit));
    const x = Math.sqrt(3) * fullAmps * zThevenin / volts;
    const freeDip = startingDipPu(x * line, supply);
    // A soft starter at its limit holds the current there, however far the supply sags.
    deepestDip = Math.max(deepestDip, Math.min(freeDip, x * limit));
    return baseTorque * curve.torque(slip) * Math.min(voltage * (1 - freeDip), limit) ** 2;
  };

  if (!(inertia > 0)) {
    // With no inertia the motor can only be taken at standstill, where the starter ends at its highest output.
    sample(Infinity, 1);
    return { peakLineAmps, deepestDip, accelTime: null, reachedSpeed: true };
  }
  let w = 0;
  let time = 0;
  for (let steps = 0; time < 60 && steps < 7000; steps += 1) {
    const slip = Math.max(1 - w / wSync, 0.001);
    const net = sample(time, slip) - baseTorque * loadCurve(w / wSync);
    // Up to speed: past the breakdown point with the torque down to what the load takes, or near synchronous.
    if (slip < 0.01 || (slip <= curve.breakdownSlip && net <= 0.02 * baseTorque)) {
      // A motor that reaches speed in wye still draws a second peak when it is switched to delta.
      if (profile.type === 'wye_delta' && time < profile.wyeDeltaSwitchTimeSec) sample(profile.wyeDeltaSwitchTimeSec, slip);
      return { peakLineAmps, deepestDip, accelTime: time, reachedSpeed: true };
    }
    // At most 1 % of speed a step, so a light rotor is followed too.
    const accel = net / inertia;
    const dt = Math.min(0.01, 0.01 * wSync / Math.max(Math.abs(accel), 1e-9));
    // A load the motor cannot turn holds it at standstill; it does not drive it backwards.
    w = Math.max(0, w + accel * dt);
    time += dt;
  }
  return { peakLineAmps, deepestDip, accelTime: 60, reachedSpeed: false };
}

/**
 * What a motor drawn before December 2026 carried from the symbol library: the same supply, inertia and load torque for
 * every motor. A value still at these numbers was not entered by anybody, or happens to be the same. Each part has the
 * fields of the Motor Starting page that hold it.
 */
export const LIBRARY_MOTOR_DATA = Object.freeze({
  // One by one: with only R typed, X is still the library's.
  supplyR: { fields: ['r'], name: 'R', words: 'supply R (0.02 Ω)', same: input => input.theveninR === 0.02 },
  supplyX: { fields: ['x'], name: 'X', words: 'supply X (0.08 Ω)', same: input => input.theveninX === 0.08 },
  inertia: { fields: ['inertia'], name: 'inertia', words: 'inertia (0.5 kg·m²)', same: input => input.inertia === 0.5 },
  load: { fields: ['load'], name: 'load torque', words: 'load torque (0:0 100:100)', same: input => [input.loadTorqueCurve ?? ''].flat().join(' ').split(/[,\s]+/).filter(Boolean).join(' ') === '0:0 100:100' },
});

/** Whether the supply is among the parts nobody confirmed. A result saved earlier says 'supply' for R and X together. @param {string[] | undefined} parts */
export const supplyUnconfirmed = parts => Boolean(parts?.some(part => part.startsWith('supply')));

/** The parts of a motor's data that nobody confirmed. A drive's start rests on the supply alone. @returns {Array<keyof typeof LIBRARY_MOTOR_DATA>} */
export function unconfirmedMotorData(input = {}) {
  return Object.keys(LIBRARY_MOTOR_DATA).filter(part => (supplyUnconfirmed([part]) || input.type !== 'vfd') && LIBRARY_MOTOR_DATA[part].same(input));
}

/** "supply R (0.02 Ω) and inertia (0.5 kg·m²)" @param {string[]} parts */
export const unconfirmedWords = parts => parts.map(part => (part === 'supply' ? 'supply R and X (0.02 and 0.08 Ω)' : LIBRARY_MOTOR_DATA[part]?.words || part)).join(', ').replace(/, ([^,]*)$/, ' and $1');

/** Whether a load torque curve is entered: at least one point, and every point speed:torque in numbers. */
export function loadTorqueState(spec) {
  const points = Array.isArray(spec) ? spec : String(spec ?? '').split(/[,\s]+/).filter(Boolean);
  if (!points.length) return 'missing';
  const wrong = points.some(point => { const values = String(point).split(':'); return values.length !== 2 || values.some(value => !value.trim() || !(Number(value) >= 0)); });
  return wrong || points.length > MOTOR_START_LIMITS.curvePoints ? 'invalid' : 'entered';
}

export function calculateMotorStartCase(input = {}, criteria = {}) {
  const validation = validateMotorStartInput(input);
  if (!validation.ready) return { ...input, ...validation };

  const fullLoadAmps = input.hp * 746
    / (Math.sqrt(3) * input.volts * input.powerFactor * input.efficiency);
  const lockedRotorAmps = fullLoadAmps * input.inrushMultiple;
  let startingAmps = lockedRotorAmps;
  // Null until it is worked out. A starter's own timer says when it switches or ends its ramp, not when the motor is up to speed.
  let accelerationTime = null;
  let reachedSpeed = true;

  if (input.type === 'vfd') {
    startingAmps = fullLoadAmps * input.vfdCurrentLimitPu;
    // A drive controls the speed itself, so its ramp is the time.
    accelerationTime = input.rampTimeSec;
  } else if (input.type === 'soft_starter') {
    // The ramp goes on to full voltage, so the entered limit is what holds the current down, not the initial
    // voltage. With no limit the current can reach the locked-rotor value.
    startingAmps = Math.min(lockedRotorAmps, input.softStartCurrentLimitPu ? fullLoadAmps * input.softStartCurrentLimitPu : lockedRotorAmps);
  } else if (input.type === 'wye_delta') {
    startingAmps = lockedRotorAmps / 3;
  } else if (input.type === 'autotransformer') {
    startingAmps = lockedRotorAmps * input.autotransformerTap * input.autotransformerTap;
  }

  if (input.type !== 'vfd' && loadTorqueState(input.loadTorqueCurve) === 'entered') {
    const stepped = stepMotorStart({
      hp: input.hp, volts: input.volts, lockedRotorAmps, inrushMultiple: input.inrushMultiple, zThevenin: Math.hypot(input.theveninR, input.theveninX),
      // With no angle, as the dip of this page is worked out: the deepest dip, so the longest start.
      supply: {}, inertia: input.inertia, speedRpm: input.speedRpm, profile: input, loadCurve: parseTorqueCurve(input.loadTorqueCurve), curve: motorSpeedCurve(input)
    });
    accelerationTime = stepped.accelTime;
    reachedSpeed = stepped.reachedSpeed;
    // The change to delta can draw more than the start in wye.
    if (input.type === 'wye_delta') startingAmps = Math.max(startingAmps, stepped.peakLineAmps);
  }

  // Balanced three-phase: the line-to-line drop is sqrt(3) * I * Z (Z per phase),
  // i.e. about I_start / I_short_circuit as a percentage of the line voltage.
  const voltageSagPct = Math.sqrt(3) * startingAmps * Math.hypot(input.theveninR, input.theveninX) / input.volts * 100;
  const maxVoltageSagPct = Number(criteria.maxVoltageSagPct) || 15;
  const maxAccelerationTimeSec = Number(criteria.maxAccelerationTimeSec) || 10;
  const sagPasses = voltageSagPct <= maxVoltageSagPct;
  const timePasses = accelerationTime === null ? null : reachedSpeed && accelerationTime <= maxAccelerationTimeSec;
  // Values that came with the library symbol can fail a motor, and never pass it.
  const unconfirmed = Array.isArray(input.unconfirmed) ? input.unconfirmed : [];
  const fails = !sagPasses || timePasses === false;
  return {
    ...input,
    ready: true,
    errors: [],
    fullLoadAmps: Number(fullLoadAmps.toFixed(1)),
    inrushKA: Number((startingAmps / 1000).toFixed(3)),
    voltageSagPct: Number(voltageSagPct.toFixed(2)),
    accelTime: accelerationTime === null ? null : Number(accelerationTime.toFixed(2)),
    ...(reachedSpeed ? {} : { reachedSpeed: false }),
    starterType: input.type,
    // Without the load torque the time isn't worked out, and a start without a time is no pass.
    status: fails ? 'review' : timePasses === null || unconfirmed.length ? 'incomplete' : 'pass',
    // A wye-delta start without a time leaves out the change to delta, whose dip can be the deeper one.
    checks: {
      voltageSag: sagPasses && ((timePasses === null && input.type === 'wye_delta') || supplyUnconfirmed(unconfirmed)) ? null : sagPasses,
      accelerationTime: timePasses && unconfirmed.length ? null : timePasses
    }
  };
}

/**
 * Estimate voltage sag during motor starting using a simple Thevenin model.
 * @param {{sheets?:Array}|{oneLine?:Object|Array}|Array} [input] Explicit
 *   one-line (e.g. from a saved project snapshot), a sheet array, or an
 *   options object carrying `oneLine`. Defaults to the active project's
 *   stored one-line.
 * @returns {Object<string,{inrushKA:number,voltageSagPct:number|null,accelTime:number|null,starterType:string,reachedSpeed?:false,requiredInputs?:string[],unconfirmed?:string[]}>}
 *   `accelTime` is null without an inertia or a load torque. Values that came with the library symbol are in `unconfirmed` too. `reachedSpeed` is false, and `accelTime` 60, when the motor stalls.
 */
export function runMotorStart(input = {}) {
  // Accepts an options object ({ oneLine }) or a one-line model ({ sheets }) / sheet array directly.
  const source = input && (Array.isArray(input) || Array.isArray(input.sheets)) ? input : input?.oneLine;
  const oneLine = Array.isArray(source)
    ? { activeSheet: 0, sheets: source }
    : (source || getOneLine());
  const sheets = Array.isArray(oneLine?.sheets) ? oneLine.sheets : [];
  const comps = (Array.isArray(sheets[0]?.components)
    ? sheets.flatMap(s => s.components)
    : sheets).filter(c => c && c.type !== 'annotation' && c.type !== 'dimension');
  validateMotorStartWorkload(comps);
  const results = {};
  comps.forEach(c => {
    const subtype = typeof c.subtype === 'string' ? c.subtype.toLowerCase() : '';
    const type    = typeof c.type    === 'string' ? c.type.toLowerCase()    : '';
    const isMotor = subtype === 'motor_load' || type === 'motor_load'
      || subtype === 'motor' || type === 'motor'
      || type === 'motor_controller' || type === 'motor_starter'
      || subtype === 'vfd' || subtype === 'soft_starter'
      || subtype.includes('starter') || !!c.motor;
    if (!isMotor) return;

    const hp = ratedHorsepower(
      c.rating || c.hp || c.props?.rated_hp || c.props?.hp
    );
    const voltageKv = Number(
      c.props?.rated_voltage_kv ?? c.props?.baseKV
    );
    const V = Number(
      c.voltage ?? c.volts ?? c.props?.voltage ?? c.props?.volts
    ) || (voltageKv ? voltageKv * 1000 : 480);
    const pf = enteredPowerFactor(c.pf ? { pf: c.pf } : c) ?? 0.9;
    const effRaw = Number(
      c.efficiency ?? c.eff
      ?? c.props?.full_load_efficiency_pct ?? c.props?.efficiency ?? c.props?.eff
    );
    const eff = effRaw > 1 ? effRaw / 100 : (effRaw || 0.9);
    const multiple = Number(
      c.inrushMultiple ?? c.lr_current_pu
      ?? c.props?.inrushMultiple ?? c.props?.lr_current_pu
    ) || 6;

    const Ifl = hp * 746 / (Math.sqrt(3) * V * pf * eff || 1);
    const Ilr = Ifl * multiple;
    const theveninR = Number(c.thevenin_r ?? c.props?.thevenin_r ?? c.theveninR ?? c.props?.theveninR) || 0;
    const theveninX = Number(c.thevenin_x ?? c.props?.thevenin_x ?? c.theveninX ?? c.props?.theveninX) || 0;
    const Zth = Math.hypot(theveninR, theveninX);
    const supply = { theveninR, theveninX, startingPowerFactor: enteredStartingPowerFactor(c) };
    // Without a source impedance the sag cannot be computed; report it as not
    // computed instead of a 0% sag that reads like a pass.
    const inertia = Number(c.inertia ?? c.props?.inertia) || 0;
    const noImpedance = Zth > 0 ? [] : ['Thevenin R or X (source impedance at the motor terminals)'];
    const speed   = firstPositive(c.speed, c.synchronous_speed_rpm, c.props?.synchronous_speed_rpm, c.props?.speed) || 1800;
    const loadTorqueCurve = c.load_torque_curve ?? c.load_torque ?? c.props?.load_torque_curve ?? c.props?.load_torque;
    const loadCurve = parseTorqueCurve(loadTorqueCurve);
    const profile = getStarterProfile(c);
    const unconfirmed = unconfirmedMotorData({ type: profile.type, theveninR, theveninX, inertia, loadTorqueCurve });
    const notConfirmed = unconfirmed.map(part => `Confirmation of the ${unconfirmedWords([part])}, which came with the library symbol`);

    if (profile.type === 'vfd') {
      const limitedI = Ifl * profile.vfdCurrentLimitPu;
      const Vdrop = Math.sqrt(3) * limitedI * Zth;
      const requiredInputs = [...noImpedance, ...notConfirmed];
      results[c.id] = {
        inrushKA: Number((limitedI / 1000).toFixed(2)),
        voltageSagPct: noImpedance.length ? null : Number(((Vdrop / V) * 100).toFixed(2)),
        accelTime: Number(profile.rampTimeSec.toFixed(2)),
        starterType: 'vfd',
        ...(requiredInputs.length ? { requiredInputs } : {}),
        ...(unconfirmed.length ? { unconfirmed } : {}),
      };
      return;
    }

    // Without a load torque the motor is taken at standstill, as without an inertia: a time with no load would be too short.
    const noLoad = loadTorqueState(loadTorqueCurve) === 'missing';
    const { peakLineAmps, deepestDip, accelTime, reachedSpeed } = stepMotorStart({
      hp, volts: V, lockedRotorAmps: Ilr, inrushMultiple: multiple, zThevenin: Zth, supply, inertia: noLoad ? 0 : inertia, speedRpm: speed, profile, loadCurve, curve: motorSpeedCurve(c)
    });

    const requiredInputs = [...noImpedance, ...(inertia > 0 ? [] : ['Combined motor and load inertia']), ...(noLoad ? ['Load torque curve (speed %:torque %)'] : []), ...notConfirmed];
    results[c.id] = {
      // The highest line current the starter draws, which is what produced the reported sag.
      inrushKA: Number((peakLineAmps / 1000).toFixed(2)),
      voltageSagPct: noImpedance.length ? null : Number((deepestDip * 100).toFixed(2)),
      accelTime: accelTime === null ? null : Number(accelTime.toFixed(2)),
      starterType: profile.type,
      ...(reachedSpeed ? {} : { reachedSpeed: false }),
      ...(requiredInputs.length ? { requiredInputs } : {}),
      ...(unconfirmed.length ? { unconfirmed } : {}),
    };
  });
  return results;
}
