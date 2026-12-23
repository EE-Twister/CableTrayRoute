// @ts-check
import { getCables, getOneLine } from '../dataStore.mjs';
import { isFiniteNumber } from '../utils/finiteNumber.mjs';
import { buildLoadFlowModel, cloneData, isBusComponent, isIBRDevice, deriveIBRProfile } from './loadFlowModel.js';
import { ibrPQCapability } from './ibrModeling.mjs';
import { contractIdealCableTies, getIdealCableTieCurrent, recoverIdealCableTieCurrents } from './idealCableTieContraction.mjs';
import { assignedPhases, phasePowerShare, sharePQ } from './phaseShares.mjs';

const IGNORED_TYPES = new Set(['annotation', 'dimension']);
const MIN_COMPLEX_MAG = 1e-12;
const LARGE_ADMITTANCE = 1e9;

function normalizePortIndex(port) {
  const idx = Number(port);
  return Number.isFinite(idx) ? idx : null;
}

function resolveTransformerConnectionSide(subtype, portIndex) {
  if (!subtype || !String(subtype).includes('transformer')) return null;
  const idx = normalizePortIndex(portIndex);
  if (idx === null) return null;
  if (subtype === 'three_winding') {
    if (idx === 0) return 'primary';
    if (idx === 1) return 'secondary';
    if (idx === 2) return 'tertiary';
  }
  if (idx === 0) return 'primary';
  if (idx === 1) return 'secondary';
  if (idx === 2) return 'tertiary';
  return null;
}

function formatConnectionSideLabel(side) {
  if (!side) return '';
  switch (side) {
    case 'primary':
      return 'Primary';
    case 'secondary':
      return 'Secondary';
    case 'tertiary':
      return 'Tertiary';
    default:
      return side.charAt(0).toUpperCase() + side.slice(1);
  }
}

function toNumber(value, scale = 1) {
  const num = Number(value);
  return Number.isFinite(num) ? num * scale : 0;
}


function pickFiniteNumber(values, scale = 1) {
  for (const value of values) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric * scale;
  }
  return null;
}

function resolveBusBaseKV(component) {
  const baseKV = pickFiniteNumber([
    component?.baseKV,
    component?.baseKv,
    component?.base_kv,
    component?.baseVoltageKV,
    component?.base_voltage_kv,
    component?.voltageKV,
    component?.voltage_kv,
    component?.kv,
    component?.kV,
    component?.rating?.baseKV,
    component?.rating?.baseKv,
    component?.rating?.base_kv,
    component?.settings?.baseKV,
    component?.settings?.baseKv,
    component?.settings?.base_kv,
    component?.props?.baseKV,
    component?.props?.baseKv,
    component?.props?.base_kv
  ]);
  if (baseKV && baseKV > 0) return baseKV;

  const derivedKV = pickFiniteNumber([
    component?.voltage,
    component?.baseVoltage,
    component?.base_voltage,
    component?.nominalVoltage,
    component?.nominal_voltage,
    component?.rating?.voltage,
    component?.settings?.voltage,
    component?.props?.voltage
  ], 0.001);
  if (derivedKV && derivedKV > 0) return derivedKV;

  return 1;
}

function isUsableComponent(comp) {
  return comp && !IGNORED_TYPES.has(comp.type);
}

function normalizeIdentifier(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function describeComponentMetadata(meta = {}) {
  const label = normalizeIdentifier(meta.componentLabel);
  if (label) return label;
  const name = normalizeIdentifier(meta.componentName);
  if (name) return name;
  const ref = normalizeIdentifier(meta.componentRef);
  if (ref) return ref;
  const id = normalizeIdentifier(meta.componentId);
  if (id) return `ID ${id}`;
  const subtype = normalizeIdentifier(meta.componentSubtype);
  const type = normalizeIdentifier(meta.componentType);
  if (subtype && type) return `${subtype} ${type}`;
  if (subtype) return subtype;
  if (type) return type;
  return null;
}

function isCableConnection(conn = {}) {
  const type = String(conn.componentType || '').toLowerCase();
  const subtype = String(conn.componentSubtype || '').toLowerCase();
  return type === 'cable' || subtype.includes('cable');
}
/**
 * How loaded a branch is, as a percent of its rating, or null when that cannot be said.
 * A cable's `rating` is its ampacity in amps; a transformer is loaded against its nameplate kVA, a third of
 * it for one phase of an A/B/C study.
 * Other branches carry a `rating` whose unit is not known, so they are not given a percentage.
 */
function branchLoadingPct(conn, { currentA, apparentKVA, phaseShare }) {
  if (isCableConnection(conn)) {
    const ampacity = Number(conn.rating);
    return Number.isFinite(ampacity) && ampacity > 0 && Number.isFinite(currentA) ? (currentA / ampacity) * 100 : null;
  }
  const kva = Number(conn.ratingKva) * phaseShare;
  return Number.isFinite(kva) && kva > 0 && Number.isFinite(apparentKVA) ? (apparentKVA / kva) * 100 : null;
}
function hasExplicitFiniteImpedance(conn = {}) {
  const impedance = conn.impedance || conn.cable;
  const explicit = value => value !== null && value !== undefined && !(typeof value === 'string' && value.trim() === '') && Number.isFinite(Number(value));
  return explicit(impedance?.r) && explicit(impedance?.x);
}

/** What marks a point the model added: `terminalOf` lists the equipment whose terminals it is. */
function nodeFields(bus) {
  return bus.internalNode ? { internalNode: true, ...(bus.terminalOf ? { terminalOf: bus.terminalOf } : {}) } : {};
}

/** The largest mismatch a solved network may have, in per unit of the base power. */
const MISMATCH_TOLERANCE_PU = 1e-6;
/**
 * What Newton-Raphson aims for, in kW. On the default 100 MVA base 1e-6 pu is 0.1 kW, so a network of 95 W loads
 * passed at its flat start, with no load on it.
 */
const MISMATCH_TARGET_KW = 1e-4;

/** Basic complex number helpers used by the load-flow solver */
function toComplex(re = 0, im = 0) {
  return { re, im };
}
function add(a, b) { return { re: a.re + b.re, im: a.im + b.im }; }
function sub(a, b) { return { re: a.re - b.re, im: a.im - b.im }; }
function mul(a, b) { return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re }; }
function div(a, b) {
  const den = b.re * b.re + b.im * b.im || MIN_COMPLEX_MAG;
  return { re: (a.re * b.re + a.im * b.im) / den, im: (a.im * b.re - a.re * b.im) / den };
}
function inv(a) {
  const mag2 = a.re * a.re + a.im * a.im;
  if (mag2 < MIN_COMPLEX_MAG) {
    return toComplex(LARGE_ADMITTANCE, 0);
  }
  return { re: a.re / mag2, im: -a.im / mag2 };
}
function invNonzero(a) {
  const mag2 = a.re * a.re + a.im * a.im;
  return mag2 > 0 && Number.isFinite(mag2)
    ? { re: a.re / mag2, im: -a.im / mag2 }
    : inv(a);
}
function conj(a) { return { re: a.re, im: -a.im }; }

/** Convert an impedance in ohms to per‑unit based on bus base kV and system MVA. */
function toPerUnitZ(z, baseKV, baseMVA) {
  const baseZ = (baseKV * baseKV) / baseMVA;
  return { re: (z.r || 0) / baseZ, im: (z.x || 0) / baseZ };
}

/** Convert an admittance in siemens to per‑unit */
function toPerUnitY(y, baseKV, baseMVA) {
  const baseY = baseMVA / (baseKV * baseKV);
  return { re: (y.g || 0) / baseY, im: (y.b || 0) / baseY };
}

/** Build the bus admittance matrix with taps and shunts. */
function buildYBus(buses, baseMVA) {
  const n = buses.length;
  const Y = Array.from({ length: n }, () => Array.from({ length: n }, () => toComplex(0, 0)));
  const warnings = [];
  buses.forEach((bus, i) => {
    (bus.connections || []).forEach(conn => {
      const j = buses.findIndex(b => b.id === conn.target);
      if (j < 0) return;
      const Z = toPerUnitZ(conn.impedance || { r: 0, x: 0 }, bus.baseKV || 1, baseMVA);
      const mag2 = Z.re * Z.re + Z.im * Z.im;
      let treatAsIdealTie = false;
      const exactCableZero = isCableConnection(conn)
        && Number.isFinite(Number(conn.impedance?.r)) && conn.impedance?.r !== null && conn.impedance?.r !== undefined
        && Number.isFinite(Number(conn.impedance?.x)) && conn.impedance?.x !== null && conn.impedance?.x !== undefined
        && Number(conn.impedance.r) === 0 && Number(conn.impedance.x) === 0;
      const legacyCableFallback = isCableConnection(conn) && !hasExplicitFiniteImpedance(conn);
      if (mag2 < MIN_COMPLEX_MAG && (exactCableZero || legacyCableFallback || !isCableConnection(conn))) {
        warnings.push({
          type: 'zero_impedance_branch',
          fromBus: bus.id,
          toBus: buses[j].id,
          componentId: conn.componentId || conn.id || null,
          componentName: conn.componentName,
          componentLabel: conn.componentLabel,
          componentRef: conn.componentRef,
          componentType: conn.componentType,
          componentSubtype: conn.componentSubtype,
          rating: conn.rating,
          componentPort: conn.componentPort,
          connectionSide: conn.connectionSide,
          connectionConfig: conn.connectionConfig,
          phaseShiftModel: conn.phaseShiftModel,
          magnetizingKvar: conn.magnetizingKvar
        });
        treatAsIdealTie = exactCableZero || legacyCableFallback;
      }
      if (treatAsIdealTie) {
        conn.idealTie = true;
      }
      const y = treatAsIdealTie ? toComplex(LARGE_ADMITTANCE, 0) : (isCableConnection(conn) && mag2 > 0 ? invNonzero(toComplex(Z.re, Z.im)) : inv(toComplex(Z.re, Z.im)));
      const tapMag = conn.tap?.ratio || conn.tap || 1;
      const tapAng = (conn.tap?.angle || 0) * Math.PI / 180;
      const t = toComplex(tapMag * Math.cos(tapAng), tapMag * Math.sin(tapAng));
      const tconj = conj(t);
      const tmag2 = t.re * t.re + t.im * t.im || 1e-12;
      const yFromSh = conn.shunt?.from ? toPerUnitY(conn.shunt.from, bus.baseKV || 1, baseMVA) : toComplex(0, 0);
      const yToSh = conn.shunt?.to ? toPerUnitY(conn.shunt.to, buses[j].baseKV || 1, baseMVA) : toComplex(0, 0);
      // Branch shunts are referenced on the internal side of the ideal tap,
      // matching MATPOWER's Yff = (y + ysh) / |tap|^2 convention.
      Y[i][i] = add(Y[i][i], add(div(y, toComplex(tmag2, 0)), div(yFromSh, toComplex(tmag2, 0))));
      Y[j][j] = add(Y[j][j], add(y, yToSh));
      Y[i][j] = sub(Y[i][j], div(y, tconj));
      Y[j][i] = sub(Y[j][i], div(y, t));
    });
    if (bus.shunt) {
      Y[i][i] = add(Y[i][i], toPerUnitY(bus.shunt, bus.baseKV || 1, baseMVA));
    }
  });
  return { matrix: Y, warnings };
}

/**
 * Compute real and reactive power injections at each bus given voltages
 */
function calcPQ(buses, Y, Vm, Va) {
  const n = buses.length;
  const P = new Array(n).fill(0);
  const Q = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const G = Y[i][j].re;
      const B = Y[i][j].im;
      const theta = Va[i] - Va[j];
      P[i] += Vm[i] * Vm[j] * (G * Math.cos(theta) + B * Math.sin(theta));
      Q[i] += Vm[i] * Vm[j] * (G * Math.sin(theta) - B * Math.cos(theta));
    }
  }
  return { P, Q };
}

/** Convert a kW or kvar value to MW or Mvar; non-numeric values count as zero. */
function toMW(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num / 1000 : 0;
}

const RADIAL_SWEEP_MIN_BUSES = 250;
/** A drawing whose loads have nodes of their own has far more points than buses, so the fast solver starts earlier. */
const RADIAL_SWEEP_MIN_NODES = 25;

function hasNonZeroShunt(shunt) {
  if (!shunt || typeof shunt !== 'object') return false;
  return Math.abs(Number(shunt.g) || 0) > MIN_COMPLEX_MAG
    || Math.abs(Number(shunt.b) || 0) > MIN_COMPLEX_MAG;
}

function buildRadialSweepModel(buses, baseMVA) {
  if (buses.length < (buses.some(bus => bus.internalNode) ? RADIAL_SWEEP_MIN_NODES : RADIAL_SWEEP_MIN_BUSES)) return null;
  const slack = buses
    .map((bus, index) => String(bus.type || '').toLowerCase() === 'slack' ? index : -1)
    .filter(index => index >= 0);
  if (slack.length !== 1) return null;
  if (buses.some(bus => {
    const type = String(bus.type || '').toUpperCase();
    return !['SLACK', 'PQ'].includes(type)
      || bus.ibrProfile?.voltVarEnabled;
  })) return null;

  const indexById = new Map(buses.map((bus, index) => [bus.id, index]));
  const edges = new Map();
  for (let from = 0; from < buses.length; from++) {
    const bus = buses[from];
    for (const conn of bus.connections || []) {
      const to = indexById.get(conn?.target);
      if (to === undefined || to === from) continue;
      const tapMagnitude = Number(conn.tap?.ratio ?? conn.tap ?? 1);
      const tapAngle = Number(conn.tap?.angle ?? 0) * Math.PI / 180;
      if (!(tapMagnitude > 0)
        || !Number.isFinite(tapMagnitude)
        || !Number.isFinite(tapAngle)
        || hasNonZeroShunt(conn.shunt?.from)
        || hasNonZeroShunt(conn.shunt?.to)) return null;
      const impedance = toPerUnitZ(conn.impedance || { r: 0, x: 0 }, bus.baseKV, baseMVA);
      if (impedance.re * impedance.re + impedance.im * impedance.im < MIN_COMPLEX_MAG) return null;
      const tap = toComplex(tapMagnitude * Math.cos(tapAngle), tapMagnitude * Math.sin(tapAngle));
      const plain = Math.abs(tapMagnitude - 1) <= 1e-12 && Math.abs(tapAngle) <= 1e-12;
      const low = Math.min(from, to);
      const high = Math.max(from, to);
      const key = `${low}:${high}`;
      const existing = edges.get(key);
      if (existing) {
        const componentId = conn.componentId || conn.id || null;
        const sameComponent = existing.componentId || componentId
          ? existing.componentId === componentId
          : true;
        const sameImpedance = Math.abs(existing.impedance.re - impedance.re) < 1e-12
          && Math.abs(existing.impedance.im - impedance.im) < 1e-12;
        if (!sameComponent || !sameImpedance || !plain || existing.tap) return null;
        continue;
      }
      edges.set(key, {
        from,
        to,
        impedance,
        tap: plain ? null : tap,
        componentId: conn.componentId || conn.id || null
      });
    }
  }
  if (edges.size !== buses.length - 1) return null;

  const adjacency = Array.from({ length: buses.length }, () => /** @type {Array<{index: number, impedance: any, tap: any, tapAtParent: boolean}>} */ ([]));
  edges.forEach(edge => {
    adjacency[edge.from].push({ index: edge.to, impedance: edge.impedance, tap: edge.tap, tapAtParent: true });
    adjacency[edge.to].push({ index: edge.from, impedance: edge.impedance, tap: edge.tap, tapAtParent: false });
  });
  const parent = new Array(buses.length).fill(-1);
  const parentImpedance = new Array(buses.length).fill(null);
  /** The tap of the branch to the parent, and whether its winding is at the parent's end. @type {Array<{tap: any, tapAtParent: boolean} | null>} */
  const parentTap = new Array(buses.length).fill(null);
  const order = [slack[0]];
  parent[slack[0]] = slack[0];
  for (let cursor = 0; cursor < order.length; cursor++) {
    const current = order[cursor];
    for (const neighbor of adjacency[current]) {
      if (parent[neighbor.index] !== -1) continue;
      parent[neighbor.index] = current;
      parentImpedance[neighbor.index] = neighbor.impedance;
      parentTap[neighbor.index] = neighbor.tap ? { tap: neighbor.tap, tapAtParent: neighbor.tapAtParent } : null;
      order.push(neighbor.index);
    }
  }
  if (order.length !== buses.length) return null;
  const shunt = buses.map(bus => (hasNonZeroShunt(bus.shunt) ? toPerUnitY(bus.shunt, bus.baseKV, baseMVA) : null));
  return { slack: slack[0], parent, parentImpedance, parentTap, shunt, order };
}

/** What the parent supplies for the current a child takes: a tap t at the parent's end divides it by t*, one at the child's multiplies it. */
function currentAtParent(link, current) {
  if (!link) return current;
  return link.tapAtParent ? div(current, conj(link.tap)) : current;
}

/** Current through the branch impedance for the current a child takes. */
function currentInBranch(link, current) {
  return link && !link.tapAtParent ? mul(current, conj(link.tap)) : current;
}

function solveRadialPQVoltages(buses, powerBaseMVA, Vm, Va, maxIterations, model) {
  const voltages = buses.map((_, index) => toComplex(
    Vm[index] * Math.cos(Va[index]),
    Vm[index] * Math.sin(Va[index])
  ));
  const loadPower = buses.map(bus => toComplex(
    (toMW(bus.Pd) - toMW(bus.Pg)) / powerBaseMVA,
    (toMW(bus.Qd) - toMW(bus.Qg)) / powerBaseMVA
  ));
  const voltageTolerance = 1e-10;
  let converged = false;
  let iterations = 0;

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const accumulatedCurrents = loadPower.map((power, index) => {
      const voltage = voltages[index];
      const safeVoltage = voltage.re * voltage.re + voltage.im * voltage.im > MIN_COMPLEX_MAG
        ? voltage
        : toComplex(1, 0);
      const drawn = conj(div(power, safeVoltage));
      return model.shunt[index] ? add(drawn, mul(model.shunt[index], voltage)) : drawn;
    });
    for (let cursor = model.order.length - 1; cursor > 0; cursor--) {
      const index = model.order[cursor];
      const parent = model.parent[index];
      accumulatedCurrents[index] = currentInBranch(model.parentTap[index], accumulatedCurrents[index]);
      accumulatedCurrents[parent] = add(accumulatedCurrents[parent], currentAtParent(model.parentTap[index], accumulatedCurrents[index]));
    }

    const nextVoltages = new Array(buses.length);
    nextVoltages[model.slack] = voltages[model.slack];
    let maxVoltageChange = 0;
    for (let cursor = 1; cursor < model.order.length; cursor++) {
      const index = model.order[cursor];
      const parent = model.parent[index];
      const link = model.parentTap[index];
      const drop = mul(model.parentImpedance[index], accumulatedCurrents[index]);
      if (link?.tapAtParent) nextVoltages[index] = sub(div(nextVoltages[parent], link.tap), drop);
      else nextVoltages[index] = link ? mul(sub(nextVoltages[parent], drop), link.tap) : sub(nextVoltages[parent], drop);
      const change = sub(nextVoltages[index], voltages[index]);
      maxVoltageChange = Math.max(maxVoltageChange, Math.hypot(change.re, change.im));
    }
    for (let index = 0; index < voltages.length; index++) voltages[index] = nextVoltages[index];
    iterations = iteration + 1;
    if (maxVoltageChange < voltageTolerance) {
      converged = true;
      break;
    }
  }

  voltages.forEach((voltage, index) => {
    Vm[index] = Math.hypot(voltage.re, voltage.im);
    Va[index] = Math.atan2(voltage.im, voltage.re);
  });
  return { converged, iterations };
}

function calcRadialPQ(model, Vm, Va) {
  const P = new Array(Vm.length).fill(0);
  const Q = new Array(Vm.length).fill(0);
  const voltages = Vm.map((magnitude, index) => toComplex(
    magnitude * Math.cos(Va[index]),
    magnitude * Math.sin(Va[index])
  ));
  for (let cursor = 1; cursor < model.order.length; cursor++) {
    const child = model.order[cursor];
    const parent = model.parent[child];
    const link = model.parentTap[child];
    const atParent = link?.tapAtParent ? div(voltages[parent], link.tap) : voltages[parent];
    const atChild = link && !link.tapAtParent ? div(voltages[child], link.tap) : voltages[child];
    const current = div(sub(atParent, atChild), model.parentImpedance[child]);
    // An ideal tap passes the power on, so the terminal powers are those at the ends of the impedance.
    const parentPower = mul(atParent, conj(current));
    const childPower = mul(atChild, conj(toComplex(-current.re, -current.im)));
    P[parent] += parentPower.re;
    Q[parent] += parentPower.im;
    P[child] += childPower.re;
    Q[child] += childPower.im;
  }
  voltages.forEach((voltage, index) => {
    if (!model.shunt[index]) return;
    const power = mul(voltage, conj(mul(model.shunt[index], voltage)));
    P[index] += power.re;
    Q[index] += power.im;
  });
  return { P, Q };
}

/** Where the voltage at the utility is worked out to, in per unit, and how often it may be worked out again. */
const GRID_VOLTAGE_TOLERANCE_PU = 1e-7;
const MAX_GRID_PASSES = 12;

/**
 * The voltage at a utility bus that takes the power `s` through impedance `z` from a source held at `emf`, all in per unit:
 * |V + Z S* / V*| = E, so V⁴ + (2 Re(Z S*) - E²) V² + |Z S|² = 0. The upper root is the running one. Null where there is
 * none: the utility can't deliver that much.
 * @param {number} emf @param {{ re: number, im: number }} z @param {{ re: number, im: number }} s @returns {number | null}
 */
export function voltageBehindImpedance(emf, z, s) {
  const half = emf * emf / 2 - (z.re * s.re + z.im * s.im);
  const root = half * half - (z.re ** 2 + z.im ** 2) * (s.re ** 2 + s.im ** 2);
  return root >= 0 && half > 0 ? Math.sqrt(half + Math.sqrt(root)) : null;
}

/**
 * Solve one phase with each utility behind its fault level. The network is solved with the utility bus held, then the bus is set
 * to what is left of the voltage behind it, until that no longer moves. Losses in the utility's own network are not counted.
 * @param {Object[]} buses as solvePhase takes them, with `gridSource` on a bus a utility feeds
 * @param {number} baseMVA
 * @param {{maxIterations?: number, phaseCount?: 1 | 3, [key: string]: any}} [options]
 */
function solveWithGrid(buses, baseMVA, options = {}) {
  const grids = buses.filter(bus => bus.type === 'slack' && bus.gridSource);
  let result = solvePhase(buses, baseMVA, options);
  if (!grids.length) return result;
  const powerBaseKW = baseMVA * 1000 * (options.phaseCount === 1 ? 1 / 3 : 1);
  const held = new Map(grids.map(bus => [bus.id, bus.Vm]));
  let overloaded = null;
  for (let pass = 0; pass < MAX_GRID_PASSES && result.converged && !overloaded; pass++) {
    let moved = 0;
    for (const { id, Vm, gridSource } of grids) {
      const row = result.buses.find(bus => bus.id === id);
      const r = baseMVA / gridSource.faultMVA / Math.hypot(1, gridSource.xr);
      const taken = { re: (row.Pg - gridSource.beside.kw) / powerBaseKW, im: (row.Qg - gridSource.beside.kvar) / powerBaseKW };
      const next = voltageBehindImpedance(Vm, { re: r, im: r * gridSource.xr }, taken);
      if (next === null) { overloaded = gridSource; break; }
      moved = Math.max(moved, Math.abs(next - held.get(id)));
      held.set(id, next);
    }
    if (overloaded || moved < GRID_VOLTAGE_TOLERANCE_PU) break;
    result = solvePhase(buses.map(bus => (held.has(bus.id) ? { ...bus, Vm: held.get(bus.id) } : bus)), baseMVA, options);
  }
  if (overloaded) {
    return { ...result, converged: false, warnings: [...result.warnings, `${overloaded.label} can't deliver this load at the ${Number(overloaded.faultMVA.toFixed(1))} MVA fault level entered. Check the fault level and the loads.`] };
  }
  const byId = new Map(grids.map(bus => [bus.id, bus]));
  const withGrid = row => {
    const bus = byId.get(row.id);
    return bus ? { ...row, noLoadVm: bus.Vm, faultMVA: bus.gridSource.faultMVA, gridLabel: bus.gridSource.label } : row;
  };
  return { ...result, sources: result.sources.map(withGrid) };
}

/**
 * Solve one phase (or the balanced network) using Newton–Raphson, or a
 * radial sweep for large radial networks.
 * @param {Object[]} buses bus objects with type (slack|PV|PQ), load and generation
 * @param {number} baseMVA
 * @param {{maxIterations?: number, phaseCount?: 1 | 3, [key: string]: any}} [options] `phaseCount` is how many
 *   phases the bus kW and kvar cover: 3 for a balanced total, 1 for one phase of an A/B/C study
 * @returns {{converged: boolean, iterations: number, maxMismatch: number, maxMismatchKW: number, warnings: string[], solver: string, buses: Object[], lines: Object[], losses: Object, sources: Object[], summary: Object}}
 */
function solvePhase(buses, baseMVA, options = {}) {
  // One phase carries a third of the three-phase base. Ohms and amps keep the three-phase bases: V²/S and
  // S/(√3 V) from line voltage equal one phase's own V²/S and S/V from line-to-neutral voltage.
  const phaseShare = options.phaseCount === 1 ? 1 / 3 : 1;
  const powerBaseMVA = baseMVA * phaseShare;
  const requestedIter = isFiniteNumber(options.maxIterations)
    ? Math.floor(options.maxIterations)
    : null;
  const warnings = [];
  const originalWorking = buses.map(b => {
    const clone = {
      ...b,
      connections: Array.isArray(b.connections) ? b.connections.map(conn => ({ ...conn })) : []
    };
    const baseKV = Number(b.baseKV);
    if (!Number.isFinite(baseKV) || baseKV <= 0) {
      clone.baseKV = 0.48;
      warnings.push(`Bus ${b.id} is missing a base voltage; assuming 0.48 kV.`);
    } else {
      clone.baseKV = baseKV;
    }
    clone.Pd = Number(b.Pd) || 0;
    clone.Qd = Number(b.Qd) || 0;
    clone.Pg = Number(b.Pg) || 0;
    clone.Qg = Number(b.Qg) || 0;
    return clone;
  });
  const tiePlan = contractIdealCableTies(originalWorking);
  const unsupportedTieReason = tiePlan.status === 'unsupported' ? tiePlan.reason : null;
  const working = tiePlan.status === 'contracted' ? tiePlan.buses : originalWorking;
  const transformerBranches = working.flatMap(bus => bus.connections.map(connection => connection.componentType === 'transformer' ? connection : null)).filter(Boolean);
  if (transformerBranches.length) {
    if (transformerBranches.some(connection => connection.phaseShiftModel === 'magnitude-only-zero-angle-assumption')) {
      warnings.push('Synthesized transformer load-flow uses a balanced positive-sequence magnitude-only model; physical winding phase displacement is not inferred from connection labels or claimed to be zero.');
    } else {
      warnings.push('Transformer load-flow uses a balanced positive-sequence model; winding phase displacement is not inferred from connection labels.');
    }
    if (transformerBranches.some(connection => connection.magnetizingKvar === null || connection.magnetizingKvar === undefined || !Number.isFinite(Number(connection.magnetizingKvar)))) warnings.push('Transformer magnetizing current/reactive power is not modeled because sourced magnetizing data is unavailable.');
  }
  if (!working.some(b => (b.type || '').toLowerCase() === 'slack')) {
    warnings.push('No slack/source bus detected. Select a source or set a bus type to "slack".');
  }
  const n = working.length;
  const Vm = working.map(b => Number.isFinite(b.Vm) && b.Vm > 0 ? b.Vm : 1);
  const Va = working.map(b => (Number.isFinite(b.Va) ? b.Va : 0) * Math.PI / 180);
  const Pspec = working.map(b => (toMW(b.Pg) - toMW(b.Pd)) / powerBaseMVA);
  const Qspec = working.map(b => (toMW(b.Qg) - toMW(b.Qd)) / powerBaseMVA);
  const PV = working.map((b, i) => b.type === 'PV' ? i : -1).filter(i => i >= 0);
  const PQ = working.map((b, i) => b.type === 'PQ' ? i : -1).filter(i => i >= 0);
  const nonSlack = working.map((b, i) => b.type !== 'slack' ? i : -1).filter(i => i >= 0);
  let radialModel = options.radialOptimization === false
    ? null
    : buildRadialSweepModel(working, baseMVA);
  const maxIter = Math.max(1, requestedIter && requestedIter > 0 ? requestedIter : 20);
  let iterations = 0;
  let maxMis = 0;
  let converged = false;
  let solver = 'newton-raphson';

  let radialResult = radialModel
    ? solveRadialPQVoltages(working, powerBaseMVA, Vm, Va, maxIter, radialModel)
    : null;
  if (radialResult && !radialResult.converged && n < RADIAL_SWEEP_MIN_BUSES) {
    // The sweep needs more steps than Newton-Raphson on a heavily loaded feeder. Start that one afresh.
    radialResult = null;
    radialModel = null;
    working.forEach((b, i) => {
      Vm[i] = Number.isFinite(b.Vm) && b.Vm > 0 ? b.Vm : 1;
      Va[i] = (Number.isFinite(b.Va) ? b.Va : 0) * Math.PI / 180;
    });
  }
  const admittance = radialModel ? null : buildYBus(working, baseMVA);
  // Only the Newton-Raphson path reads Y; the radial sweep leaves it empty.
  const Y = admittance?.matrix || [];
  const branchWarnings = admittance?.warnings || [];
  if (radialResult) {
    solver = 'radial-backward-forward-sweep';
    iterations = radialResult.iterations;
    const { P: Pcalc, Q: Qcalc } = calcRadialPQ(radialModel, Vm, Va);
    const mismatch = [
      ...nonSlack.map(index => Math.abs(Pspec[index] - Pcalc[index])),
      ...PQ.map(index => Math.abs(Qspec[index] - Qcalc[index]))
    ];
    maxMis = mismatch.length ? Math.max(...mismatch) : 0;
    converged = radialResult.converged && maxMis < MISMATCH_TOLERANCE_PU;
  } else for (let iter = 0; iter < maxIter; iter++) {
    const { P: Pcalc, Q: Qcalc } = calcPQ(working, Y, Vm, Va);
    const dP = nonSlack.map(i => Pspec[i] - Pcalc[i]);
    const dQ = PQ.map(i => Qspec[i] - Qcalc[i]);
    const mismatch = [...dP, ...dQ];
    const mismatchVals = mismatch.map(v => Math.abs(v));
    const lastMis = maxMis;
    maxMis = mismatchVals.length ? Math.max(...mismatchVals) : 0;
    // Round-off keeps a large network, or one with ideal ties, from reaching the target. Within the per-unit
    // tolerance it is solved once a further step no longer helps.
    const settled = iter === maxIter - 1 || (iter > 0 && maxMis > lastMis / 2);
    if (maxMis <= MISMATCH_TARGET_KW / (powerBaseMVA * 1000) || (maxMis < MISMATCH_TOLERANCE_PU && settled)) {
      converged = true;
      iterations = iter + 1;
      break;
    }

    const m = nonSlack.length;
    const k = PQ.length;
    const J = Array.from({ length: m + k }, () => Array(m + k).fill(0));

    // Build Jacobian
    for (let a = 0; a < nonSlack.length; a++) {
      const i = nonSlack[a];
      for (let bIdx = 0; bIdx < nonSlack.length; bIdx++) {
        const j = nonSlack[bIdx];
        if (i === j) {
          J[a][bIdx] = -Qcalc[i] - Y[i][i].im * Vm[i] * Vm[i];
        } else {
          const G = Y[i][j].re;
          const B = Y[i][j].im;
          const theta = Va[i] - Va[j];
          J[a][bIdx] = Vm[i] * Vm[j] * (G * Math.sin(theta) - B * Math.cos(theta));
        }
      }
      for (let bIdx = 0; bIdx < PQ.length; bIdx++) {
        const j = PQ[bIdx];
        if (i === j) {
          J[a][m + bIdx] = Pcalc[i] / Vm[i] + Y[i][i].re * Vm[i];
        } else {
          const G = Y[i][j].re;
          const B = Y[i][j].im;
          const theta = Va[i] - Va[j];
          J[a][m + bIdx] = Vm[i] * (G * Math.cos(theta) + B * Math.sin(theta));
        }
      }
    }

    for (let a = 0; a < PQ.length; a++) {
      const i = PQ[a];
      for (let bIdx = 0; bIdx < nonSlack.length; bIdx++) {
        const j = nonSlack[bIdx];
        if (i === j) {
          J[m + a][bIdx] = Pcalc[i] - Y[i][i].re * Vm[i] * Vm[i];
        } else {
          const G = Y[i][j].re;
          const B = Y[i][j].im;
          const theta = Va[i] - Va[j];
          J[m + a][bIdx] = -Vm[i] * Vm[j] * (G * Math.cos(theta) + B * Math.sin(theta));
        }
      }
      for (let bIdx = 0; bIdx < PQ.length; bIdx++) {
        const j = PQ[bIdx];
        if (i === j) {
          J[m + a][m + bIdx] = Qcalc[i] / Vm[i] - Y[i][i].im * Vm[i];
        } else {
          const G = Y[i][j].re;
          const B = Y[i][j].im;
          const theta = Va[i] - Va[j];
          J[m + a][m + bIdx] = Vm[i] * (G * Math.sin(theta) - B * Math.cos(theta));
        }
      }
    }

    // Solve linear system J * dx = mismatch
    const dx = solveLinear(J, mismatch);
    for (let idx = 0; idx < nonSlack.length; idx++) {
      Va[nonSlack[idx]] += dx[idx];
    }
    for (let idx = 0; idx < PQ.length; idx++) {
      Vm[PQ[idx]] += dx[nonSlack.length + idx];
    }

    // IBR Volt-VAR Q update: recompute Qspec for IBR PQ buses based on new bus voltage
    for (let i = 0; i < working.length; i++) {
      const ibr = working[i].ibrProfile;
      if (!ibr || working[i].type === 'slack') continue;
      if (!ibr.voltVarEnabled || !ibr.sRated_kVA) continue;
      try {
        const cap = ibrPQCapability({
          sRated_kVA: ibr.sRated_kVA,
          pOutput_kW: ibr.pGen_kW || 0,
          vBus_pu: Vm[i],
          voltVarEnabled: true,
          voltVarCategory: ibr.voltVarCategory || 'B',
        });
        Qspec[i] = (toMW(cap.qDroop_kvar) * phaseShare - toMW(working[i].Qd || 0)) / powerBaseMVA;
      } catch (_) {
        // ignore IBR Q update errors; fall back to previous Qspec
      }
    }

    iterations = iter + 1;
  }

  if (!converged) {
    const mismatchKW = maxMis * powerBaseMVA * 1000;
    warnings.push(`Solution did not converge after ${maxIter} iterations. Last mismatch ${maxMis.toFixed(4)} pu (${mismatchKW.toFixed(1)} kW).`);
  }
  if (unsupportedTieReason) {
    converged = false;
    warnings.push(`Unsupported exact zero-ohm cable-tie topology: ${unsupportedTieReason} The approximate legacy network result is diagnostic only and cannot pass.`);
  }

  let outputVm = Vm;
  let outputVa = Va;
  let outputAdmittance = admittance;
  let tieCurrents = new Map();
  let PcalcFinal = radialModel ? calcRadialPQ(radialModel, Vm, Va).P : calcPQ(working, Y, Vm, Va).P;
  let QcalcFinal = radialModel ? calcRadialPQ(radialModel, Vm, Va).Q : calcPQ(working, Y, Vm, Va).Q;
  let outputWorking = working;
  if (tiePlan.status === 'contracted') {
    const indexByRepresentative = new Map(working.map((bus, index) => [String(bus.id), index]));
    const memberIndex = tiePlan.representativeById;
    // The contraction maps every original bus to a solved representative.
    const solvedIndex = bus => /** @type {number} */ (indexByRepresentative.get(/** @type {string} */ (memberIndex.get(String(bus.id)))));
    outputWorking = originalWorking;
    outputVm = originalWorking.map(bus => Vm[solvedIndex(bus)]);
    outputVa = originalWorking.map(bus => Va[solvedIndex(bus)]);
    outputAdmittance = buildYBus(originalWorking, baseMVA);
    const originalInjectionP = originalWorking.map(bus => bus.ibrProfile
      ? Pspec[solvedIndex(bus)]
      : (toMW(bus.Pg) - toMW(bus.Pd)) / powerBaseMVA);
    const originalInjectionQ = originalWorking.map(bus => bus.ibrProfile
      ? Qspec[solvedIndex(bus)]
      : (toMW(bus.Qg) - toMW(bus.Qd)) / powerBaseMVA);
    const recovered = recoverIdealCableTieCurrents(tiePlan, originalWorking, outputVm, outputVa, originalInjectionP, originalInjectionQ, baseMVA);
    if (recovered.issues.length) {
      converged = false;
      warnings.push(...recovered.issues.map(item => `Exact cable-tie current recovery failed: ${item.message}`));
    } else tieCurrents = recovered.currents;
    const tieIds = new Set(tiePlan.ties.map(edge => edge.componentId));
    const nonTieBuses = originalWorking.map(bus => ({
      ...bus,
      connections: bus.connections.filter(connection => !tieIds.has(String(connection.componentId || connection.id || `${bus.id}->${connection.target}`))),
    }));
    const nonTieAdmittance = buildYBus(nonTieBuses, baseMVA);
    const injections = calcPQ(nonTieBuses, nonTieAdmittance.matrix, outputVm, outputVa);
    PcalcFinal = injections.P;
    QcalcFinal = injections.Q;
    const indexById = new Map(originalWorking.map((bus, index) => [String(bus.id), index]));
    for (const edge of tiePlan.ties) {
      const current = getIdealCableTieCurrent(tieCurrents, edge.from, edge.to, edge.componentId);
      if (!current) continue;
      const fromIndex = /** @type {number} */ (indexById.get(edge.from));
      const toIndex = /** @type {number} */ (indexById.get(edge.to));
      const fromVoltage = toComplex(outputVm[fromIndex] * Math.cos(outputVa[fromIndex]), outputVm[fromIndex] * Math.sin(outputVa[fromIndex]));
      const toVoltage = toComplex(outputVm[toIndex] * Math.cos(outputVa[toIndex]), outputVm[toIndex] * Math.sin(outputVa[toIndex]));
      const fromPower = mul(fromVoltage, conj(toComplex(current.re, current.im)));
      const toPower = mul(toVoltage, conj(toComplex(-current.re, -current.im)));
      PcalcFinal[fromIndex] += fromPower.re;
      QcalcFinal[fromIndex] += fromPower.im;
      PcalcFinal[toIndex] += toPower.re;
      QcalcFinal[toIndex] += toPower.im;
    }
    for (const edge of tiePlan.ties) {
      const description = describeComponentMetadata(edge.connection) || edge.componentId;
      warnings.push(`Zero-impedance cable ${description} is treated as an ideal tie; its current is recovered by KCL over the supported tie forest.`);
    }
    for (const warning of outputAdmittance.warnings || []) {
      if (warning.componentId && tieIds.has(String(warning.componentId))) continue;
      warnings.push(`Ignored zero-impedance data for ${warning.componentId || 'connection'} between ${warning.fromBus} and ${warning.toBus}; treating it as an ideal tie.`);
    }
    warnings.push(`Contracted ${tiePlan.ties.length} exact zero-ohm cable tie(s) for load-flow solution and recovered their branch currents from KCL over the supported tie forest.`);
  }
  const baseKW = powerBaseMVA * 1000;
  const actualGeneration = outputWorking.map((bus, i) => {
    const netP = Number.isFinite(PcalcFinal[i]) ? PcalcFinal[i] * baseKW : 0;
    const netQ = Number.isFinite(QcalcFinal[i]) ? QcalcFinal[i] * baseKW : 0;
    const Pg = netP + (bus.Pd || 0);
    const Qg = netQ + (bus.Qd || 0);
    return { Pg, Qg };
  });

  /** What the capacitors (positive) and reactors (negative) on a bus give at its solved voltage. */
  const shuntKvar = outputWorking.map((bus, i) => (hasNonZeroShunt(bus.shunt)
    ? toPerUnitY(bus.shunt, bus.baseKV, baseMVA).im * outputVm[i] ** 2 * baseKW : 0));
  const busRes = outputWorking.map((b, i) => {
    const angleDeg = outputVa[i] * 180 / Math.PI;
    const voltageKV = b.baseKV * outputVm[i];
    const voltageV = voltageKV * 1000;
    const name = normalizeIdentifier(b.name);
    const label = normalizeIdentifier(b.label);
    const ref = normalizeIdentifier(b.ref);
    const displayLabel = label || name || ref || b.id;
    return {
      id: b.id,
      ...nodeFields(b),
      name,
      label,
      ref,
      displayLabel,
      Vm: outputVm[i],
      Va: angleDeg,
      baseKV: b.baseKV,
      voltageKV,
      voltageV,
      type: b.type,
      Pd: b.Pd,
      Qd: b.Qd,
      Pg: actualGeneration[i].Pg,
      Qg: actualGeneration[i].Qg,
      ...(shuntKvar[i] ? { shuntKvar: shuntKvar[i] } : {})
    };
  });

  const busMetaById = new Map(busRes.map(bus => [bus.id, bus]));
  const getBusDisplayLabel = id => {
    if (!id) return '';
    const meta = busMetaById.get(id);
    if (!meta) return id;
    const label = normalizeIdentifier(meta.displayLabel)
      || normalizeIdentifier(meta.label)
      || normalizeIdentifier(meta.name)
      || normalizeIdentifier(meta.ref);
    return label || meta.id || id;
  };

  if (Array.isArray(branchWarnings) && branchWarnings.length) {
    branchWarnings.forEach(payload => {
      const fromLabel = getBusDisplayLabel(payload.fromBus);
      const toLabel = getBusDisplayLabel(payload.toBus);
      const descriptor = describeComponentMetadata(payload);
      const componentText = descriptor ? descriptor : 'connection';
      warnings.push(`Ignored zero-impedance data for ${componentText} between ${fromLabel} and ${toLabel}; treating it as an ideal tie.`);
    });
  }

  // line flows and losses
  const flows = [];
  const branchLossMap = new Map();
  outputWorking.forEach((bus, i) => {
    const Vi = toComplex(outputVm[i] * Math.cos(outputVa[i]), outputVm[i] * Math.sin(outputVa[i]));
    (bus.connections || []).forEach(conn => {
      const j = outputWorking.findIndex(b => b.id === conn.target);
      if (j < 0) return;
      const Vj = toComplex(outputVm[j] * Math.cos(outputVa[j]), outputVm[j] * Math.sin(outputVa[j]));
      const Z = toPerUnitZ(conn.impedance || { r: 0, x: 0 }, bus.baseKV || 1, baseMVA);
      const mag2 = Z.re * Z.re + Z.im * Z.im;
      let treatAsIdealTie = false;
      const exactCableZero = isCableConnection(conn)
        && Number.isFinite(Number(conn.impedance?.r)) && conn.impedance?.r !== null && conn.impedance?.r !== undefined
        && Number.isFinite(Number(conn.impedance?.x)) && conn.impedance?.x !== null && conn.impedance?.x !== undefined
        && Number(conn.impedance.r) === 0 && Number(conn.impedance.x) === 0;
      if (mag2 < MIN_COMPLEX_MAG) {
        treatAsIdealTie = exactCableZero || (isCableConnection(conn) && !hasExplicitFiniteImpedance(conn));
      }
      if (treatAsIdealTie) {
        conn.idealTie = true;
      }
      const y = treatAsIdealTie ? toComplex(LARGE_ADMITTANCE, 0) : (isCableConnection(conn) && mag2 > 0 ? invNonzero(toComplex(Z.re, Z.im)) : inv(toComplex(Z.re, Z.im)));
      const tapMag = conn.tap?.ratio || conn.tap || 1;
      const tapAng = (conn.tap?.angle || 0) * Math.PI / 180;
      const t = toComplex(tapMag * Math.cos(tapAng), tapMag * Math.sin(tapAng));
      const ViPrime = div(Vi, t);
      const yShFrom = conn.shunt?.from ? toPerUnitY(conn.shunt.from, bus.baseKV || 1, baseMVA) : toComplex(0, 0);
      const yShTo = conn.shunt?.to ? toPerUnitY(conn.shunt.to, outputWorking[j].baseKV || 1, baseMVA) : toComplex(0, 0);
      const recoveredTieCurrent = treatAsIdealTie
        ? getIdealCableTieCurrent(tieCurrents, bus.id, outputWorking[j].id, conn.componentId || conn.id || `${bus.id}->${outputWorking[j].id}`)
        : null;
      const Iseries = mul(sub(ViPrime, Vj), y);
      const Iij = recoveredTieCurrent ? toComplex(recoveredTieCurrent.re, recoveredTieCurrent.im) : div(add(Iseries, mul(ViPrime, yShFrom)), conj(t));
      const Iji = recoveredTieCurrent ? toComplex(-recoveredTieCurrent.re, -recoveredTieCurrent.im) : sub(mul(add(y, yShTo), Vj), mul(y, ViPrime));
      const Sij = mul(Vi, conj(Iij));
      const Sji = mul(Vj, conj(Iji));
      const scale = powerBaseMVA * 1000; // convert per-unit results to kW/kvar
      const P = Sij.re * scale;
      const Q = Sij.im * scale;
      const Ipu = Math.hypot(Iij.re, Iij.im);
      const IjiPu = Math.hypot(Iji.re, Iji.im);
      const baseKV = bus.baseKV || outputWorking[j].baseKV || 1;
      const baseCurrentKA = baseKV ? baseMVA / (Math.sqrt(3) * baseKV) : 0;
      const currentKA = Ipu * baseCurrentKA;
      const currentA = currentKA * 1000;
      const toBaseKV = outputWorking[j].baseKV || bus.baseKV || 1;
      const toBaseCurrentKA = toBaseKV ? baseMVA / (Math.sqrt(3) * toBaseKV) : 0;
      const toCurrentKA = IjiPu * toBaseCurrentKA;
      const toCurrentA = toCurrentKA * 1000;
      const fromKV = outputVm[i] * (bus.baseKV || 0);
      const toKV = outputVm[j] * (outputWorking[j].baseKV || 0);
      const tapMagnitude = Math.abs(tapMag || 1);
      const fromTerminalPu = outputVm[i] / tapMagnitude;
      const toTerminalPu = outputVm[j];
      const dropPu = fromTerminalPu - toTerminalPu;
      const dropKV = dropPu * toBaseKV;
      const dropPct = fromTerminalPu ? (dropPu / fromTerminalPu) * 100 : 0;
      const lossKW = (Sij.re + Sji.re) * scale;
      const lossKVAR = (Sij.im + Sji.im) * scale;
      const loadingPct = branchLoadingPct(conn, {
        currentA: Math.max(currentA, toCurrentA),
        apparentKVA: Math.max(Math.hypot(P, Q), Math.hypot(Sji.re * scale, Sji.im * scale)),
        phaseShare
      });
      flows.push({
        id: conn.componentId || conn.id || `${bus.id}->${outputWorking[j].id}`,
        from: bus.id,
        fromLabel: getBusDisplayLabel(bus.id),
        to: outputWorking[j].id,
        toLabel: getBusDisplayLabel(outputWorking[j].id),
        P,
        Q,
        fromPowerKW: P,
        fromPowerKvar: Q,
        toPowerKW: Sji.re * scale,
        toPowerKvar: Sji.im * scale,
        Ipu,
        currentKA,
        amps: currentA,
        fromCurrentA: currentA,
        toCurrentA,
        fromKV,
        toKV,
        dropKV,
        dropPct,
        dropBasis: { type: 'per-unit-terminal', fromPu: fromTerminalPu, toPu: toTerminalPu, deltaPu: dropPu },
        componentId: conn.componentId || conn.id,
        rating: conn.rating,
        ...(loadingPct === null ? {} : { loadingPct })
      });
      const branchKeyParts = [];
      if (conn.componentId || conn.id) branchKeyParts.push(conn.componentId || conn.id);
      branchKeyParts.push([bus.id, outputWorking[j].id].sort().join('->'));
      const branchKey = branchKeyParts.join('|');
      if (!branchLossMap.has(branchKey)) {
        branchLossMap.set(branchKey, {
          componentId: conn.componentId || conn.id || null,
          componentName: conn.componentName,
          componentLabel: conn.componentLabel,
          componentRef: conn.componentRef,
          rating: conn.rating,
          from: bus.id,
          to: outputWorking[j].id,
          P: 0,
          Q: 0,
          _directions: new Set()
        });
      }
      const branchLoss = branchLossMap.get(branchKey);
      const directionKey = `${bus.id}->${outputWorking[j].id}`;
      if (!branchLoss._directions.has(directionKey)) {
        if (Number.isFinite(lossKW)) branchLoss.P += lossKW;
        if (Number.isFinite(lossKVAR)) branchLoss.Q += lossKVAR;
        branchLoss._directions.add(directionKey);
      }
    });
  });
  const branchLosses = Array.from(branchLossMap.values()).map(entry => {
    const { _directions, ...rest } = entry;
    return {
      ...rest,
      P: Number.isFinite(rest.P) ? rest.P : 0,
      Q: Number.isFinite(rest.Q) ? rest.Q : 0
    };
  });
  const losses = branchLosses.reduce((acc, loss) => ({
    P: acc.P + (Number.isFinite(loss.P) ? loss.P : 0),
    Q: acc.Q + (Number.isFinite(loss.Q) ? loss.Q : 0)
  }), { P: 0, Q: 0 });
  losses.branches = branchLosses;

  // A point the model added at a load's terminals is no source, only solver round-off.
  const addsNoPower = bus => bus.internalNode && bus.type === 'PQ' && !bus.Pg && !bus.Qg;
  const sources = outputWorking.map((bus, i) => {
    if (addsNoPower(bus)) return null;
    const meta = busMetaById.get(bus.id);
    const name = normalizeIdentifier(meta?.name ?? bus.name);
    const label = normalizeIdentifier(meta?.label ?? bus.label);
    const ref = normalizeIdentifier(meta?.ref ?? bus.ref);
    const displayLabel = normalizeIdentifier(meta?.displayLabel) || label || name || ref || bus.id;
    return {
      id: bus.id,
      name,
      label,
      ref,
      displayLabel,
      type: bus.type,
      Pg: actualGeneration[i].Pg,
      Qg: actualGeneration[i].Qg,
      baseKV: bus.baseKV,
      Vm: outputVm[i],
      Va: outputVa[i] * 180 / Math.PI,
      voltageKV: bus.baseKV * outputVm[i],
      voltageV: bus.baseKV * outputVm[i] * 1000
    };
  }).filter(src => src && (Math.abs(src.Pg) > 1e-6 || Math.abs(src.Qg) > 1e-6 || (src.type || '').toLowerCase() === 'slack'));

  /** @type {Record<string, any>} */
  const summary = {
    totalLoadKW: outputWorking.reduce((sum, bus) => sum + (bus.Pd || 0), 0),
    totalLoadKVAR: outputWorking.reduce((sum, bus) => sum + (bus.Qd || 0), 0),
    totalGenKW: actualGeneration.reduce((sum, gen) => sum + gen.Pg, 0),
    totalGenKVAR: actualGeneration.reduce((sum, gen) => sum + gen.Qg, 0),
    totalLossKW: Number.isFinite(losses.P) ? losses.P : 0,
    totalLossKVAR: Number.isFinite(losses.Q) ? losses.Q : 0,
    ...(shuntKvar.some(Boolean) ? { totalShuntKVAR: shuntKvar.reduce((sum, kvar) => sum + kvar, 0) } : {})
  };

  const branchConnections = [];
  const seenConnections = new Set();
  outputWorking.forEach(bus => {
    (bus.connections || []).forEach(conn => {
      if (!conn || !conn.target) return;
      const componentId = conn.componentId || conn.id || null;
      const key = componentId ? componentId : `${bus.id}->${conn.target}`;
      if (seenConnections.has(key)) return;
      seenConnections.add(key);
      const phases = Array.isArray(conn.phases) ? [...conn.phases] : conn.phases;
      const componentPort = normalizePortIndex(conn.componentPort ?? conn.sourcePort);
      const connectionSide = conn.connectionSide
        || resolveTransformerConnectionSide(conn.componentSubtype, componentPort);
      const connectionSideLabel = formatConnectionSideLabel(connectionSide);
      const connectionConfig = typeof conn.connectionConfig === 'string'
        ? conn.connectionConfig
        : null;
      branchConnections.push({
        componentId,
        componentName: conn.componentName,
        componentLabel: conn.componentLabel,
        componentRef: conn.componentRef,
        componentType: conn.componentType,
        componentSubtype: conn.componentSubtype,
        rating: conn.rating,
        phases,
        fromBus: bus.id,
        toBus: conn.target,
        componentPort,
        connectionSide,
        connectionSideLabel,
        connectionConfig
      });
    });
  });
  summary.branchConnections = branchConnections;
  if (tiePlan.status === 'contracted') solver = `${solver}-exact-ideal-cable-tie-contraction`;
  else if (unsupportedTieReason) solver = `${solver}-unsupported-ideal-cable-ties`;
  summary.solver = solver;

  const mismatchPu = Number.isFinite(maxMis) ? maxMis : 0;

  return {
    converged,
    iterations,
    maxMismatch: mismatchPu,
    maxMismatchKW: mismatchPu * powerBaseMVA * 1000,
    warnings,
    solver,
    buses: busRes,
    lines: flows,
    losses,
    sources,
    summary
  };
}

/**
 * Solve a linear system using Gaussian elimination.
 */
function solveLinear(A, b) {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    // pivot
    let maxRow = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(M[k][i]) > Math.abs(M[maxRow][i])) maxRow = k;
    }
    [M[i], M[maxRow]] = [M[maxRow], M[i]];
    const div = M[i][i] || 1e-12;
    for (let j = i; j <= n; j++) M[i][j] /= div;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const factor = M[k][i];
      for (let j = i; j <= n; j++) {
        M[k][j] -= factor * M[i][j];
      }
    }
  }
  return M.map(row => row[n]);
}

function parseBooleanFlag(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (!normalized) return null;
    if (['true', 't', 'yes', 'y', '1', 'on'].includes(normalized)) return true;
    if (['false', 'f', 'no', 'n', '0', 'off'].includes(normalized)) return false;
  }
  return null;
}

function parsePowerFactorValue(raw) {
  if (raw === null || raw === undefined) return null;
  let value = raw;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.endsWith('%')) {
      value = trimmed.slice(0, -1);
    } else {
      value = trimmed;
    }
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric === 0) return null;
  let normalized = numeric;
  if (Math.abs(normalized) > 1) normalized /= 100;
  if (!Number.isFinite(normalized) || normalized === 0) return null;
  const magnitude = Math.abs(normalized);
  if (magnitude <= 0 || magnitude > 1) return null;
  const sign = normalized < 0 ? -1 : 1;
  return { magnitude, sign };
}

function extractPowerFactor(record) {
  if (!record || typeof record !== 'object') return null;
  const fields = [record.pf, record.power_factor, record.powerFactor];
  for (const raw of fields) {
    const parsed = parsePowerFactorValue(raw);
    if (parsed) return parsed;
  }
  return null;
}

function resolveReactiveSign(record, pfSign = 1) {
  let sign = pfSign < 0 ? -1 : 1;
  if (!record || typeof record !== 'object') return sign;
  const leadLagCandidates = [
    record.pf_lead_lag,
    record.pfLeadLag,
    record.power_factor_lead_lag,
    record.powerFactorLeadLag,
    record.leadLag,
    record.lead_lag,
    record.powerFactorMode,
    record.power_factor_mode,
    record.pf_mode,
    record.pfMode
  ];
  for (const candidate of leadLagCandidates) {
    if (typeof candidate !== 'string') continue;
    const normalized = candidate.trim().toLowerCase();
    if (!normalized) continue;
    if (normalized.includes('lead')) {
      sign = -1;
    } else if (normalized.includes('lag')) {
      sign = 1;
    }
  }
  const leadingFlags = [
    record.leading,
    record.isLeading,
    record.pf_leading,
    record.pfLeading,
    record.power_factor_leading,
    record.powerFactorLeading
  ];
  for (const flag of leadingFlags) {
    const parsed = parseBooleanFlag(flag);
    if (parsed === true) {
      sign = -1;
    }
  }
  const laggingFlags = [
    record.lagging,
    record.isLagging,
    record.pf_lagging,
    record.pfLagging,
    record.power_factor_lagging,
    record.powerFactorLagging
  ];
  for (const flag of laggingFlags) {
    const parsed = parseBooleanFlag(flag);
    if (parsed === true) {
      sign = 1;
    }
  }
  const signFields = [
    record.kvar_sign,
    record.kvarSign,
    record.q_sign,
    record.qSign,
    record.reactive_sign,
    record.reactiveSign
  ];
  for (const raw of signFields) {
    if (raw === null || raw === undefined) continue;
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase();
      if (!normalized) continue;
      if (normalized === 'lead' || normalized === 'leading' || normalized === 'capacitive') {
        sign = -1;
        break;
      }
      if (normalized === 'lag' || normalized === 'lagging' || normalized === 'inductive') {
        sign = 1;
        break;
      }
    }
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric !== 0) {
      sign = numeric > 0 ? 1 : -1;
      break;
    }
  }
  return sign;
}

function isReactiveAuthoritative(record, directProvided) {
  if (!record || typeof record !== 'object') return directProvided;
  const authoritativeFlags = [
    record.kvar_authoritative,
    record.kvarAuthoritative,
    record.reactive_authoritative,
    record.reactiveAuthoritative,
    record.q_authoritative,
    record.qAuthoritative,
    record.kvar_locked,
    record.kvarLocked,
    record.reactive_locked,
    record.reactiveLocked,
    record.kvar_manual,
    record.kvarManual,
    record.q_manual,
    record.qManual
  ];
  for (const flag of authoritativeFlags) {
    const parsed = parseBooleanFlag(flag);
    if (parsed === true) return true;
    if (parsed === false) return false;
  }
  return directProvided;
}

function deriveReactiveFromPF(kw, record) {
  const pf = extractPowerFactor(record);
  if (!pf) return 0;
  const kwAbs = Math.abs(Number(kw) || 0);
  if (!kwAbs) return 0;
  const kva = kwAbs / pf.magnitude;
  if (!Number.isFinite(kva)) return 0;
  const squaredDelta = kva * kva - kwAbs * kwAbs;
  if (!Number.isFinite(squaredDelta) || squaredDelta <= 0) return 0;
  const kvarMag = Math.sqrt(squaredDelta);
  if (!Number.isFinite(kvarMag) || !kvarMag) return 0;
  const sign = resolveReactiveSign(record, pf.sign);
  const kvar = kvarMag * sign;
  return Number.isFinite(kvar) ? kvar : 0;
}

const MAX_PQ_TRAVERSAL_NODES = 20000;

function sumPQ(value) {
  if (value === null || value === undefined) {
    return { kw: 0, kvar: 0 };
  }
  const stack = [value];
  const visited = new WeakSet();
  let visitedNodes = 0;
  let totalKw = 0;
  let totalKvar = 0;

  while (stack.length) {
    const current = stack.pop();
    if (current === null || current === undefined) continue;
    if (typeof current === 'number') {
      totalKw += toNumber(current);
      continue;
    }
    if (typeof current !== 'object') continue;
    if (visited.has(current)) continue;
    visited.add(current);
    visitedNodes += 1;
    if (visitedNodes > MAX_PQ_TRAVERSAL_NODES) {
      throw new RangeError(`Load-flow PQ data exceeds maximum supported nesting depth (${MAX_PQ_TRAVERSAL_NODES} object nodes).`);
    }

    if (Array.isArray(current)) {
      current.forEach(item => stack.push(item));
      continue;
    }

    let localKw = 0;
    let localKvar = 0;
    let hasDirect = false;
    const directKw = current.kw ?? current.kW ?? current.P ?? current.p;
    const directKvar = current.kvar ?? current.kVAr ?? current.Q ?? current.q;
    if (directKw !== undefined) {
      const added = toNumber(directKw);
      if (added) hasDirect = true;
      localKw += added;
    }
    const kvarProvided = directKvar !== undefined;
    const kvarAuthoritative = isReactiveAuthoritative(current, kvarProvided);
    if (kvarProvided && kvarAuthoritative) {
      const added = toNumber(directKvar);
      if (added) hasDirect = true;
      localKvar += added;
    }
    if (current.watts !== undefined) {
      const added = toNumber(current.watts, 0.001);
      if (added) hasDirect = true;
      localKw += added;
    }
    if (current.hp !== undefined) {
      const added = toNumber(current.hp, 0.746);
      if (added) hasDirect = true;
      localKw += added;
    }
    if ((!kvarAuthoritative || !kvarProvided) && localKw) {
      const derived = deriveReactiveFromPF(localKw, current);
      if (derived) {
        localKvar += derived;
        hasDirect = true;
      }
    }

    totalKw += localKw;
    totalKvar += localKvar;
    if (!hasDirect) {
      Object.keys(current).forEach(key => {
        const child = current[key];
        if (!child || typeof child !== 'object') return;
        stack.push(child);
      });
    }
  }

  return { kw: totalKw, kvar: totalKvar };
}

function resolvePhaseRecord(record, phase) {
  if (!record || typeof record !== 'object') return null;
  const variants = [phase, phase?.toLowerCase?.(), phase?.toUpperCase?.()];
  const stack = [record];
  const visited = new WeakSet();
  let visitedNodes = 0;

  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    if (visited.has(current)) continue;
    visited.add(current);
    visitedNodes += 1;
    if (visitedNodes > MAX_PQ_TRAVERSAL_NODES) return null;
    for (const key of variants) {
      if (!key) continue;
      if (current[key] !== undefined) return current[key];
    }
    if (current.phases && typeof current.phases === 'object') {
      stack.push(current.phases);
    }
  }
  return null;
}

function explicitAssignedPhases(record) {
  if (!record || typeof record !== 'object') return [];
  const fromDedicatedField = assignedPhases(
    record.phase ?? record.phaseAssignment ?? record.phase_assignment,
  );
  if (fromDedicatedField.length) return fromDedicatedField;
  return assignedPhases(record.phases);
}

function hasExplicitPhaseRecords(record) {
  return ['A', 'B', 'C'].some(phase => resolvePhaseRecord(record, phase) !== null);
}

function extractPhasePQ(record, phase, balanced) {
  if (!record) return { kw: 0, kvar: 0 };
  if (Array.isArray(record)) {
    return record.reduce((total, item) => {
      const value = extractPhasePQ(item, phase, balanced);
      return { kw: total.kw + value.kw, kvar: total.kvar + value.kvar };
    }, { kw: 0, kvar: 0 });
  }
  if (balanced) return sumPQ(record);
  const phaseRecord = resolvePhaseRecord(record, phase);
  if (phaseRecord) return sumPQ(phaseRecord);
  // A record with an A/B/C payload is an explicitly unbalanced load. A
  // missing phase is zero; falling back to the aggregate would duplicate it.
  if (hasExplicitPhaseRecords(record)) return { kw: 0, kvar: 0 };
  const total = sumPQ(record);
  // Ordinary project load records express three-phase totals, which spread evenly over the phases. An explicit
  // phase assignment puts the total on one phase, or between two.
  return sharePQ(total, phasePowerShare(explicitAssignedPhases(record), phase));
}

/**
 * The shunt of a bus on one phase. Siemens are per phase, so a balanced { g, b } is the same on each. A shunt by
 * phase has A, B and C, itself or in `phases`; its own `b` is not phase B.
 */
function extractPhaseShunt(shunt, phase, balanced) {
  if (balanced || !shunt) return shunt;
  const byPhase = [shunt.phases, shunt].find(record => record && ['A', 'B', 'C'].some(key => record[key] !== undefined));
  return byPhase ? byPhase[phase] : shunt;
}

/** A bus set as the reference, by its bus type or, in a plain bus list, by its type. */
function isSlackBus(bus) {
  return String(bus?.busType || bus?.type || '').toLowerCase() === 'slack';
}

/** Whether a bus can hold its own part of the network up with no other source. */
function hasLocalGeneration(bus) {
  return String(bus?.busType || '').toUpperCase() === 'PV' || isIBRDevice(bus) || sumPQ(bus?.generation).kw > 0;
}

/**
 * Split the network into the parts its branches connect, in drawing order.
 *
 * @param {any[]} busComps buses with their `connections`
 * @returns {any[][]}
 */
function connectedParts(busComps) {
  /** @type {Map<string, Set<string>>} */
  const neighbors = new Map(busComps.map(bus => [bus.id, new Set()]));
  const byId = new Map(busComps.map(bus => [bus.id, bus]));
  busComps.forEach(bus => (bus.connections || []).forEach(conn => {
    const to = neighbors.get(conn?.target);
    if (!to) return;
    to.add(bus.id);
    neighbors.get(bus.id)?.add(conn.target);
  }));
  const seen = new Set();
  /** @type {any[][]} */
  const parts = [];
  busComps.forEach(start => {
    if (seen.has(start.id)) return;
    const part = [start.id];
    seen.add(start.id);
    for (let head = 0; head < part.length; head += 1) {
      (neighbors.get(part[head]) || []).forEach(id => {
        if (seen.has(id)) return;
        seen.add(id);
        part.push(id);
      });
    }
    const members = new Set(part);
    parts.push(busComps.filter(bus => members.has(bus.id)).map(bus => byId.get(bus.id)));
  });
  return parts;
}

/**
 * How each part of the network is fed. Every part needs one voltage reference or the solve has no angle
 * to work from. A part with a slack bus has one. A part with only local generation is held at 1.0 pu by
 * that generation. A part with neither is dead: no voltage is worked out for it. Only a model that has no
 * slack bus and no source cut off anywhere takes its first bus as the source, as a plain bus list does.
 *
 * @param {any[]} busComps
 * @returns {{ standInIds: Set<string>, heldIds: string[], unsolved: Map<string, 'de-energized' | 'not-solved'> }}
 */
function resolveFeeds(busComps) {
  const sourceKnown = busComps.some(bus => isSlackBus(bus) || bus.deEnergized === true);
  /** @type {Set<string>} */
  const standInIds = new Set();
  /** @type {string[]} */
  const heldIds = [];
  /** @type {Map<string, 'de-energized' | 'not-solved'>} */
  const unsolved = new Map();
  connectedParts(busComps).forEach(part => {
    if (part.some(isSlackBus)) return;
    if (!sourceKnown) {
      standInIds.add(part[0].id);
      return;
    }
    const generating = part.find(hasLocalGeneration);
    if (generating) {
      standInIds.add(generating.id);
      heldIds.push(generating.id);
      return;
    }
    part.forEach(bus => unsolved.set(bus.id, bus.feedNotModelled === true ? 'not-solved' : 'de-energized'));
  });
  return { standInIds, heldIds, unsolved };
}

/** Whether a branch carries a phase; a phase count such as 3 does not name phases, so it carries all. */
function connectionCarriesPhase(phases, phase) {
  if (Array.isArray(phases)) return phases.length === 0 || phases.map(p => String(p).toUpperCase()).includes(phase);
  if (typeof phases === 'string') return !/[ABC]/i.test(phases) || phases.toUpperCase().includes(phase);
  return true;
}

/** Put what the drawing left out or cut off ahead of the solver's own notes. */
function withModelWarnings(result, warnings) {
  return warnings.length ? { ...result, warnings: [...warnings, ...(result.warnings || [])] } : result;
}

/** Say so when a part of the network runs on its own generation, held at 1.0 pu so it could be solved. */
function withReferenceNotice(result, heldLabels) {
  if (!heldLabels.length) return result;
  return {
    ...result,
    warnings: [...(result.warnings || []), `No utility or slack source reaches ${heldLabels.join(', ')}; ${heldLabels.length === 1 ? 'it is' : 'each is'} held at 1.0 pu by its local generation.`]
  };
}

/** The row of a bus with no voltage. It has no `Vm` at all, so it cannot be read as 0 or 1.0 pu. */
function unsolvedBusRow(bus, status, load) {
  const name = normalizeIdentifier(bus.name);
  const label = normalizeIdentifier(bus.label);
  const ref = normalizeIdentifier(bus.ref);
  return {
    id: bus.id,
    ...nodeFields(bus),
    name,
    label,
    ref,
    displayLabel: label || name || ref || bus.id,
    status,
    baseKV: resolveBusBaseKV(bus),
    type: bus.busType || 'PQ',
    Pd: 0,
    Qd: 0,
    Pg: 0,
    Qg: 0,
    unservedKW: load.kw,
    unservedKVAR: load.kvar
  };
}

/** Put the buses that were not solved back among the solved ones, in drawing order. */
function withUnsolvedBuses(result, rows, order) {
  if (!rows.length) return result;
  const position = new Map(order.map((id, index) => [id, index]));
  return {
    ...result,
    buses: [...result.buses, ...rows].sort((a, b) => Number(position.get(a.id)) - Number(position.get(b.id))),
    summary: {
      ...result.summary,
      unservedLoadKW: rows.reduce((sum, row) => sum + row.unservedKW, 0),
      unservedLoadKVAR: rows.reduce((sum, row) => sum + row.unservedKVAR, 0)
    }
  };
}

function unsolvedBusWarnings(busComps, unsolved) {
  /** @param {'de-energized' | 'not-solved'} status */
  const list = status => busComps.filter(bus => unsolved.get(bus.id) === status).map(bus => {
    const { kw } = sumPQ(bus.load);
    const label = normalizeIdentifier(bus.label) || normalizeIdentifier(bus.name) || normalizeIdentifier(bus.ref) || bus.id;
    return kw > 0 ? `${label} (${kw.toFixed(1)} kW not served)` : label;
  }).join(', ');
  const dead = list('de-energized');
  const notModelled = list('not-solved');
  return [
    ...(dead ? [`De-energized, no closed path from a source: ${dead}.`] : []),
    ...(notModelled ? [`Not solved: ${notModelled}. Load flow could not follow the path from the source. Check that each transformer on it has a wire on its primary and one on its secondary, or draw a bus on either side of it.`] : [])
  ];
}

/**
 * Public API: run load flow on a model. When `model` is omitted the
 * current one-line diagram from dataStore is converted automatically.
 * Options may specify baseKV/baseMVA and whether the system is balanced.
 */
export function runLoadFlow(modelOrOpts = {}, maybeOpts = {}) {
  let model, opts;
  if (Array.isArray(modelOrOpts) || modelOrOpts?.buses) {
    model = modelOrOpts.buses ? modelOrOpts : { buses: modelOrOpts };
    opts = maybeOpts || {};
  } else {
    opts = modelOrOpts || {};
    model = null;
  }
  if (!model) {
    model = buildLoadFlowModel(getOneLine(), { cables: getCables() });
  }
  const {
    baseMVA = 100,
    balanced = true,
    maxIterations = 20,
    radialOptimization = true
  } = opts;
  let busComps;
  if (model && model.buses) {
    const usable = model.buses.filter(isUsableComponent);
    const selected = usable;
    const busMap = new Map();
    busComps = selected.map(bus => {
      const clone = { ...bus };
      clone.connections = Array.isArray(bus.connections)
        ? bus.connections.map(conn => ({ ...conn }))
        : [];
      busMap.set(clone.id, clone);
      return clone;
    });
    if (Array.isArray(model.branches)) {
      model.branches.forEach(branch => {
        if (!branch) return;
        const fromBus = busMap.get(branch.from);
        if (!fromBus) return;
        if (!Array.isArray(fromBus.connections)) fromBus.connections = [];
        const componentId = branch.id || branch.componentId;
        const already = fromBus.connections.some(conn => conn.target === branch.to && (conn.componentId || conn.id) === componentId);
        if (already) return;
        fromBus.connections.push({
          target: branch.to,
          impedance: cloneData(branch.impedance || branch.cable || {}),
          tap: cloneData(branch.tap),
          shunt: cloneData(branch.shunt),
          rating: branch.rating,
          ratingKva: branch.ratingKva,
          phases: cloneData(branch.phases),
          componentId,
          componentType: branch.type,
          componentSubtype: branch.subtype,
          componentName: branch.name,
          componentLabel: branch.label,
          componentRef: branch.ref,
          phaseShiftModel: branch.phaseShiftModel,
          magnetizingKvar: branch.magnetizingKvar
        });
      });
    }
  } else if (Array.isArray(model)) {
    const usable = model.filter(isUsableComponent);
    busComps = usable;
  }
  const { standInIds, heldIds, unsolved } = resolveFeeds(busComps);
  const solvable = busComps.filter(bus => !unsolved.has(bus.id));
  const busOrder = busComps.map(bus => bus.id);
  const busIds = solvable.map(b => b.id);
  const heldLabels = heldIds.map(id => {
    const bus = busComps.find(item => item.id === id);
    return normalizeIdentifier(bus?.label) || normalizeIdentifier(bus?.name) || normalizeIdentifier(bus?.ref) || id;
  });
  const phases = balanced ? ['balanced'] : ['A', 'B', 'C'];
  const phaseResults = {};
  phases.forEach(phase => {
    const buses = solvable.map(c => {
      const loadPQ = extractPhasePQ(c.load, phase, balanced);
      const genPQ = extractPhasePQ(c.generation, phase, balanced);
      const shunt = extractPhaseShunt(c.shunt, phase, balanced);
      const name = normalizeIdentifier(c.name);
      const label = normalizeIdentifier(c.label);
      const ref = normalizeIdentifier(c.ref);
      const ibrProfile = isIBRDevice(c) ? deriveIBRProfile(c) : null;
      return {
        id: c.id,
        ...nodeFields(c),
        name,
        label,
        ref,
        type: isSlackBus(c) || standInIds.has(c.id) ? 'slack' : c.busType || 'PQ',
        Vm: pickFiniteNumber([c.Vm]) || 1,
        Va: pickFiniteNumber([c.Va]) || 0,
        baseKV: resolveBusBaseKV(c),
        Pd: loadPQ.kw,
        Qd: loadPQ.kvar,
        Pg: genPQ.kw,
        Qg: genPQ.kvar,
        ibrProfile,
        ...(c.gridSource ? { gridSource: { ...c.gridSource, beside: extractPhasePQ(c.gridSource.beside, phase, balanced) } } : {}),
        shunt,
        connections: (c.connections || []).filter(conn => {
          if (!busIds.includes(conn.target)) return false;
          if (balanced) return true;
          return connectionCarriesPhase(conn.phases, phase);
        }).map(conn => ({
          target: conn.target,
          impedance: conn.impedance || conn.cable || {},
          tap: conn.tap,
          shunt: conn.shunt,
          componentId: conn.componentId || conn.id,
          componentName: conn.componentName,
          componentLabel: conn.componentLabel,
          componentRef: conn.componentRef,
          componentType: conn.componentType,
          componentSubtype: conn.componentSubtype,
          rating: conn.rating,
          ratingKva: conn.ratingKva,
          phases: conn.phases,
          componentPort: conn.componentPort,
          connectionSide: conn.connectionSide,
          connectionConfig: conn.connectionConfig,
          phaseShiftModel: conn.phaseShiftModel,
          magnetizingKvar: conn.magnetizingKvar
        }))
      };
    });
    const unsolvedRows = busComps.filter(bus => unsolved.has(bus.id))
      .map(bus => unsolvedBusRow(bus, unsolved.get(bus.id), extractPhasePQ(bus.load, phase, balanced)));
    phaseResults[phase] = withUnsolvedBuses(solveWithGrid(buses, baseMVA, {
      maxIterations,
      phaseCount: balanced ? 3 : 1,
      radialOptimization: balanced && radialOptimization
    }), unsolvedRows, busOrder);
  });

  const feedWarnings = unsolvedBusWarnings(busComps, unsolved);
  const finish = result => withModelWarnings(withReferenceNotice(result, heldLabels), [...(model.warnings || []), ...feedWarnings]);
  if (balanced) return finish(phaseResults['balanced']);
  /** @type {{buses: any[], lines: any[], losses: Object<string, any>, sources: any[], warnings: string[], converged: boolean, iterations: number, maxMismatch: number, maxMismatchKW: number, summary: Object<string, any>}} */
  const combined = {
    buses: [],
    lines: [],
    losses: {},
    sources: [],
    warnings: [],
    converged: true,
    iterations: 0,
    maxMismatch: 0,
    maxMismatchKW: 0,
    summary: {}
  };
  Object.entries(phaseResults).forEach(([ph, res]) => {
    (res.buses || []).forEach(b => combined.buses.push({ ...b, phase: ph }));
    (res.lines || []).forEach(l => combined.lines.push({ ...l, phase: ph }));
    combined.losses[ph] = res.losses;
    (res.sources || []).forEach(src => combined.sources.push({ ...src, phase: ph }));
    if (Array.isArray(res.warnings)) {
      res.warnings.forEach(w => combined.warnings.push(`${ph}: ${w}`));
    }
    if (!res.converged) combined.converged = false;
    if (res.iterations) combined.iterations = Math.max(combined.iterations, res.iterations);
    if (Number.isFinite(res.maxMismatch)) {
      combined.maxMismatch = Math.max(combined.maxMismatch, res.maxMismatch);
    }
    if (Number.isFinite(res.maxMismatchKW)) {
      combined.maxMismatchKW = Math.max(combined.maxMismatchKW, res.maxMismatchKW);
    }
    combined.summary[ph] = res.summary;
  });
  return finish(combined);
}
