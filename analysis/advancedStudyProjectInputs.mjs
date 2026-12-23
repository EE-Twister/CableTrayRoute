import { buildLoadFlowModel } from './loadFlowModel.js';
import { fingerprintStudySource } from './studyResultReadiness.mjs';

function finite(...values) {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function text(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

export function flattenOneLineComponents(oneLine = {}) {
  const sheets = Array.isArray(oneLine?.sheets) ? oneLine.sheets : [];
  return sheets.flatMap(sheet => Array.isArray(sheet?.components) ? sheet.components : []);
}

function componentProps(component = {}) {
  return {
    ...component,
    ...(component.parameters || {}),
    ...(component.props || {}),
  };
}

function componentName(component, index) {
  const props = componentProps(component);
  return text(props.tag, props.ref, props.name, props.label, component?.id) || `Unit ${index + 1}`;
}

export function buildVoltageStabilityProjectInputs(oneLine = {}, options = {}) {
  const cables = Array.isArray(options.cables) ? options.cables : [];
  const model = buildLoadFlowModel(oneLine, { cables });
  // A bus nothing feeds has no angle reference and would make the voltage-stability solve singular.
  const isFed = bus => !bus.deEnergized && !bus.feedNotModelled;
  const unfed = model.buses.filter(bus => !isFed(bus));
  // As in Load Flow: a generator gives its kW and kvar, and only a bus drawn as PV holds its voltage.
  const kinds = { slack: 'slack', pv: 'PV' };
  const buses = model.buses.filter(isFed).map(bus => ({
    id: bus.id,
    label: String(bus.displayLabel || bus.label || bus.id).replace(/ terminals$/, ''),
    type: kinds[String(bus.busType || bus.type || '').toLowerCase()] || 'PQ',
    baseKV: finite(bus.baseKV, 13.8) || 13.8,
    Pd: finite(bus.load?.kw, bus.load?.p, bus.Pd, 0) || 0,
    Qd: finite(bus.load?.kvar, bus.load?.q, bus.Qd, 0) || 0,
    Pg: finite(bus.generation?.kw, bus.generation?.p, bus.Pg, 0) || 0,
    Qg: finite(bus.generation?.kvar, bus.generation?.q, bus.Qg, 0) || 0,
    Vm: 1,
    Va: 0,
    connections: [],
  }));
  const busMap = new Map(buses.map(bus => [bus.id, bus]));
  const warnings = unfed.length
    ? [`Left out, with no modeled path from a source: ${unfed.map(bus => bus.label || bus.id).join(', ')}.`]
    : [];
  model.buses.filter(bus => isFed(bus) && busMap.get(bus.id)?.type === 'PV' && Number(bus.Vm) > 0 && Number(bus.Vm) !== 1).forEach(bus => {
    warnings.push(`${busMap.get(bus.id).label} is held at 1.0 pu here, not at the ${Number(bus.Vm)} pu of the One-Line.`);
  });

  model.branches.forEach(branch => {
    const source = busMap.get(branch.from);
    if (!source || !busMap.has(branch.to)) return;
    const r = finite(branch.impedance?.r, branch.r, 0) || 0;
    const x = finite(branch.impedance?.x, branch.x, 0) || 0;
    if (branch.idealTie || (r === 0 && x === 0)) {
      warnings.push(`${branch.label || branch.id || 'Branch'} has no modeled impedance and was imported as an ideal tie.`);
    }
    source.connections.push({ target: branch.to, r, x });
  });

  // The study's bus table has no column for a shunt or a tap.
  const nameOf = item => item.label || item.name || item.id;
  const shuntBuses = model.buses.filter(bus => isFed(bus) && bus.shunt?.b).map(bus => String(nameOf(bus)).replace(/ terminals$/, ''));
  const tapped = [...new Set(model.branches.filter(branch => (branch.tap?.ratio ?? branch.tap ?? 1) !== 1).map(nameOf))];
  if (shuntBuses.length) warnings.push(`This study has no capacitors or reactors, so those at ${shuntBuses.join(', ')} are left out. Load Flow counts them.`);
  if (tapped.length) warnings.push(`This study has no transformer taps, so ${tapped.join(', ')} ${tapped.length === 1 ? 'is' : 'are'} taken at the ratio of the bus voltages. Load Flow counts the tap or rated ratio.`);

  const firstPq = buses.find(bus => bus.type === 'PQ');
  const inputs = {
    buses,
    baseMVA: finite(options.baseMVA, 100) || 100,
    lambdaMax: finite(options.lambdaMax, 3) || 3,
    lambdaStep: finite(options.lambdaStep, 0.05) || 0.05,
    targetBusId: firstPq?.id,
    qMinMvar: finite(options.qMinMvar, -50) ?? -50,
    qMaxMvar: finite(options.qMaxMvar, 50) ?? 50,
    qStepMvar: finite(options.qStepMvar, 2) || 2,
    systemLabel: text(options.systemLabel) || 'Imported from project One-Line',
  };

  return {
    inputs,
    ready: buses.length >= 2 && model.branches.length >= 1 && buses.some(bus => bus.type === 'slack'),
    warnings,
    counts: { buses: buses.length, branches: model.branches.length },
    sourceFingerprint: fingerprintStudySource({ oneLine, cables }),
  };
}

function isGenerator(component = {}) {
  const type = `${component.type || ''} ${component.subtype || ''}`.toLowerCase();
  return type.includes('generator') || type.includes('genset');
}

/** The first number that was entered. Number(null) and Number('') are 0, which nobody entered. */
const entered = (...values) => finite(...values.filter(value => value !== null && value !== undefined && value !== ''));

/** The most a generator can give, in MW: its own maximum, or else its rating. @param {any} props */
function largestOutputMW(props) {
  const thousandth = value => (entered(value) === null ? null : Number(value) / 1000);
  const factor = entered(props.pf, props.power_factor, props.powerFactor) ?? 1;
  const pf = factor > 1 ? factor / 100 : factor;
  const mva = entered(props.rated_mva, thousandth(props.rated_kva), thousandth(props.kva));
  return entered(props.max_mw, props.pmax_mw, thousandth(props.max_kw), thousandth(props.kw), props.rated_mw, props.mw, thousandth(props.rated_kw), mva === null ? null : mva * pf);
}

export function buildOpfProjectInputs(oneLine = {}) {
  const components = flattenOneLineComponents(oneLine);
  const generators = components.filter(isGenerator);
  const missingCostCurves = [];
  const units = generators.map((component, index) => {
    const props = componentProps(component);
    const pmax = largestOutputMW(props);
    const pmin = entered(props.min_mw, props.pmin_mw, entered(props.min_kw) === null ? null : Number(props.min_kw) / 1000) ?? 0;
    const a = entered(props.cost_a, props.costA, props.fixed_cost_per_h);
    const b = entered(props.cost_b, props.costB, props.linear_cost_per_mwh);
    const c = entered(props.cost_c, props.costC, props.quadratic_cost_per_mwh2);
    if (!Number.isFinite(b) || !Number.isFinite(c)) {
      missingCostCurves.push(componentName(component, index));
    }
    return {
      id: component.id || componentName(component, index),
      name: componentName(component, index),
      pmin,
      pmax,
      a,
      b,
      c,
    };
  });

  const model = buildLoadFlowModel(oneLine);
  const demandMW = model.buses.filter(bus => !bus.deEnergized).reduce((sum, bus) => sum + (finite(bus.load?.kw, bus.load?.p, bus.Pd, 0) || 0), 0) / 1000;
  const missingCapacity = units.filter(unit => !Number.isFinite(unit.pmax) || unit.pmax <= 0).map(unit => unit.name);
  const warnings = [];
  if (missingCostCurves.length) {
    warnings.push(`The One-Line has no fuel cost for ${missingCostCurves.join(', ')}. Enter it in the table, or work it out from the fuel price.`);
  }
  if (missingCapacity.length) {
    warnings.push(`${missingCapacity.join(', ')} ${missingCapacity.length === 1 ? 'has' : 'have'} no rating on the One-Line.`);
  }
  if (!(demandMW > 0)) warnings.push('There is no load on the One-Line.');

  return {
    units,
    demandMW,
    ready: units.length > 0 && demandMW > 0 && missingCostCurves.length === 0 && missingCapacity.length === 0,
    warnings,
    missingCostCurves,
    missingCapacity,
    sourceFingerprint: fingerprintStudySource({ oneLine }),
  };
}
