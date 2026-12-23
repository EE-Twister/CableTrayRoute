const EPSILON = 1e-9;
const DEFAULT_MIN_VOLTAGE_PU = 0.95;
const DEFAULT_MAX_VOLTAGE_PU = 1.05;
const MAX_PERMITTED_TAP_STEPS = 201;

function cloneData(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function firstFinite(values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
  }
  return null;
}

function firstNonEmpty(values) {
  for (const value of values) {
    if (value !== undefined && value !== null && String(value).trim()) return value;
  }
  return null;
}

function readValue(component, keys) {
  for (const key of keys) {
    if (component && component[key] !== undefined && component[key] !== null && component[key] !== '') {
      return component[key];
    }
    if (component?.props && component.props[key] !== undefined && component.props[key] !== null && component.props[key] !== '') {
      return component.props[key];
    }
  }
  return null;
}

function readNested(component, key) {
  const direct = component?.[key];
  const nested = component?.props?.[key];
  const directRecord = direct && typeof direct === 'object' && !Array.isArray(direct) ? direct : {};
  const nestedRecord = nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : {};
  return { ...nestedRecord, ...directRecord };
}

function readNestedValue(component, objectKey, keys) {
  const nested = readNested(component, objectKey);
  return firstNonEmpty(keys.map(key => nested[key]));
}

function isTransformer(component) {
  const type = String(component?.type || '').toLowerCase();
  const subtype = String(component?.subtype || '').toLowerCase();
  return type === 'transformer' || subtype.includes('transformer') || subtype.includes('xfmr');
}

function formatRatio(ratio) {
  return Number(Number(ratio).toFixed(8));
}

const ratedVolts = component => ({
  primary: firstFinite([readValue(component, ['volts_primary', 'volts_hv', 'voltage_primary', 'voltage_hv'])]),
  secondary: firstFinite([readValue(component, ['volts_secondary', 'volts_lv', 'voltage_secondary', 'voltage_lv'])])
});

// Taps are a few percent either side of the winding's rated voltage, so a range further off belongs to no winding.
const MAX_TAP_OFFSET = 1.5;
const offsetFrom = (volts, nominal) => Math.max(volts / nominal, nominal / volts);

/**
 * The winding that carries the taps and its rated voltage. Tap volts are read against the winding whose rated
 * voltage they are nearest to: 460 to 500 V on a 13,800/480 V unit are secondary taps, 13,110 to 14,490 V are
 * primary taps. `ltc.tap_winding` ('primary' or 'secondary') says it outright.
 */
function resolveTapWinding(component) {
  const ltc = readNested(component, 'ltc');
  const { primary, secondary } = ratedVolts(component);
  const windings = [{ side: 'secondary', volts: secondary }, { side: 'primary', volts: primary }].filter(winding => winding.volts > 0);
  const entered = firstFinite([ltc.nominal_tap_volts, ltc.nominal_voltage_volts]);
  const named = String(ltc.tap_winding ?? '').trim().toLowerCase();
  const { minVolts, maxVolts } = readTapVolts(component);
  const middle = entered > 0 ? entered : (minVolts > 0 && maxVolts > 0 ? (minVolts + maxVolts) / 2 : null);
  if (named === 'primary' || named === 'secondary') {
    return { side: named, nominalTapVolts: entered ?? windings.find(winding => winding.side === named)?.volts ?? null };
  }
  if (!middle) return { side: null, nominalTapVolts: entered ?? secondary ?? primary };
  if (!windings.length) return { side: null, nominalTapVolts: entered, reason: 'tap_winding_unknown' };
  if (windings.length === 2 && offsetFrom(primary, secondary) < 1.1) return { side: null, nominalTapVolts: entered ?? secondary, reason: 'tap_winding_unknown' };
  const nearest = windings.reduce((best, winding) => (offsetFrom(middle, winding.volts) < offsetFrom(middle, best.volts) ? winding : best));
  if (offsetFrom(middle, nearest.volts) > MAX_TAP_OFFSET) return { side: null, nominalTapVolts: entered, reason: 'tap_volts_match_no_winding' };
  return { side: nearest.side, nominalTapVolts: entered ?? nearest.volts };
}

function resolveCurrentTapRatio(component) {
  const directTap = readValue(component, ['tap', 'tap_ratio', 'tapRatio']);
  const objectTap = directTap && typeof directTap === 'object'
    ? firstFinite([directTap.ratio, directTap.tap_ratio, directTap.tapRatio])
    : null;
  if (Number.isFinite(objectTap) && objectTap > 0) return formatRatio(objectTap);

  const scalarTap = directTap && typeof directTap !== 'object' ? Number(directTap) : null;
  if (Number.isFinite(scalarTap) && scalarTap > 0) return formatRatio(scalarTap);

  const percentTap = firstFinite([
    readValue(component, ['tap_percent']),
    readNestedValue(component, 'ltc', ['tap_percent', 'position_percent'])
  ]);
  if (Number.isFinite(percentTap)) return formatRatio(1 + percentTap / 100);
  return 1;
}

function readTapVolts(component) {
  const ltc = readNested(component, 'ltc');
  return {
    minVolts: firstFinite([ltc.min_tap_volts, ltc.min_tap_voltage, readValue(component, ['min_tap_volts', 'tap_min_volts'])]),
    maxVolts: firstFinite([ltc.max_tap_volts, ltc.max_tap_voltage, readValue(component, ['max_tap_volts', 'tap_max_volts'])])
  };
}

/** The permitted range as ratios of the tapped winding's rated voltage. */
function resolveRange(component, nominalTapVolts) {
  const ltc = readNested(component, 'ltc');
  const { minVolts, maxVolts } = readTapVolts(component);
  if (Number.isFinite(minVolts) && Number.isFinite(maxVolts) && Number.isFinite(nominalTapVolts) && nominalTapVolts > 0) {
    return { minRatio: minVolts / nominalTapVolts, maxRatio: maxVolts / nominalTapVolts, minVolts, maxVolts };
  }

  const minRatio = firstFinite([
    ltc.min_tap_ratio,
    ltc.tap_min_ratio,
    readValue(component, ['min_tap_ratio', 'tap_min_ratio'])
  ]);
  const maxRatio = firstFinite([
    ltc.max_tap_ratio,
    ltc.tap_max_ratio,
    readValue(component, ['max_tap_ratio', 'tap_max_ratio'])
  ]);
  if (Number.isFinite(minRatio) && Number.isFinite(maxRatio)) {
    return { minRatio, maxRatio, minVolts: null, maxVolts: null };
  }

  const minPercent = firstFinite([
    ltc.min_tap_percent,
    ltc.tap_min_percent,
    readValue(component, ['min_tap_percent', 'tap_min_percent'])
  ]);
  const maxPercent = firstFinite([
    ltc.max_tap_percent,
    ltc.tap_max_percent,
    readValue(component, ['max_tap_percent', 'tap_max_percent'])
  ]);
  if (Number.isFinite(minPercent) && Number.isFinite(maxPercent)) {
    return {
      minRatio: 1 + minPercent / 100,
      maxRatio: 1 + maxPercent / 100,
      minVolts: Number.isFinite(nominalTapVolts) ? nominalTapVolts * (1 + minPercent / 100) : null,
      maxVolts: Number.isFinite(nominalTapVolts) ? nominalTapVolts * (1 + maxPercent / 100) : null
    };
  }
  return null;
}

export function normalizeTransformerTapConstraints(component, options = {}) {
  if (!isTransformer(component)) return { eligible: false, reason: 'not_transformer' };
  const ltc = readNested(component, 'ltc');
  const explicitConstraint = [
    'tap_step_percent', 'step_percent', 'tap_min_ratio', 'tap_max_ratio',
    'min_tap_ratio', 'max_tap_ratio', 'tap_min_percent', 'tap_max_percent',
    'min_tap_percent', 'max_tap_percent', 'min_tap_volts', 'max_tap_volts'
  ].some(key => readValue(component, [key]) !== null);
  const enabledSetting = ltc.enabled ?? readValue(component, ['ltc_enabled', 'tap_control_enabled']);
  const explicitlyDisabled = enabledSetting === false || String(enabledSetting).trim().toLowerCase() === 'false';
  const explicitlyEnabled = enabledSetting === true || String(enabledSetting).trim().toLowerCase() === 'true';
  const enabled = explicitlyDisabled ? false : explicitlyEnabled || (enabledSetting === null || enabledSetting === undefined) && explicitConstraint;
  if (!enabled) return { eligible: false, reason: 'ltc_not_enabled' };

  const { side: tapWinding, nominalTapVolts, reason: windingReason } = resolveTapWinding(component);
  if (windingReason) return { eligible: false, reason: windingReason, nominalTapVolts };
  const range = resolveRange(component, nominalTapVolts);
  if (!range || !Number.isFinite(range.minRatio) || !Number.isFinite(range.maxRatio) || range.minRatio >= range.maxRatio) {
    return { eligible: false, reason: 'missing_tap_range', nominalTapVolts };
  }

  const stepPercent = firstFinite([
    ltc.step_percent,
    ltc.tap_step_percent,
    readValue(component, ['step_percent', 'tap_step_percent'])
  ]);
  const stepRatio = firstFinite([
    ltc.step_ratio,
    ltc.tap_step_ratio,
    readValue(component, ['step_ratio', 'tap_step_ratio'])
  ]) ?? (Number.isFinite(stepPercent) ? stepPercent / 100 : null);
  if (!Number.isFinite(stepRatio) || stepRatio <= 0) {
    return { eligible: false, reason: 'missing_tap_step', nominalTapVolts, ...range };
  }

  const minVoltagePu = firstFinite([
    options.minVoltagePu,
    ltc.min_voltage_pu,
    ltc.voltage_min_pu
  ]) ?? DEFAULT_MIN_VOLTAGE_PU;
  const maxVoltagePu = firstFinite([
    options.maxVoltagePu,
    ltc.max_voltage_pu,
    ltc.voltage_max_pu
  ]) ?? DEFAULT_MAX_VOLTAGE_PU;
  if (minVoltagePu <= 0 || maxVoltagePu <= minVoltagePu) {
    return {
      eligible: false,
      reason: 'invalid_voltage_limits',
      nominalTapVolts,
      ...range,
      minVoltagePu,
      maxVoltagePu
    };
  }
  const setpointPu = firstFinite([
    ltc.setpoint_pu,
    ltc.voltage_setpoint_pu,
    options.setpointPu
  ]) ?? 1;
  const controlledBusId = firstNonEmpty([
    ltc.regulated_bus_id,
    ltc.controlled_bus_id,
    ltc.bus_id,
    readValue(component, ['regulated_bus_id', 'controlled_bus_id'])
  ]);

  return {
    eligible: true,
    enabled: true,
    currentTapRatio: resolveCurrentTapRatio(component),
    tapWinding,
    nominalTapVolts,
    minRatio: Math.min(range.minRatio, range.maxRatio),
    maxRatio: Math.max(range.minRatio, range.maxRatio),
    minTapVolts: tapWinding ? range.minVolts : null,
    maxTapVolts: tapWinding ? range.maxVolts : null,
    stepPercent: Number.isFinite(stepPercent) ? stepPercent : stepRatio * 100,
    stepRatio,
    setpointPu,
    minVoltagePu,
    maxVoltagePu,
    controlledBusId
  };
}

/** The permitted taps, as ratios of the tapped winding's rated voltage. */
export function buildPermittedTapRatios(constraints) {
  if (!constraints?.eligible) return [];
  const { minRatio, maxRatio, stepRatio } = constraints;
  const start = Math.ceil(((minRatio - 1) / stepRatio) - EPSILON);
  const end = Math.floor(((maxRatio - 1) / stepRatio) + EPSILON);
  const count = end - start + 1;
  if (count <= 0 || count > MAX_PERMITTED_TAP_STEPS) return [];
  return Array.from({ length: count }, (_, index) => formatRatio(1 + (start + index) * stepRatio));
}

function flattenComponents(oneLine) {
  return (Array.isArray(oneLine?.sheets) ? oneLine.sheets : [])
    .flatMap(sheet => Array.isArray(sheet?.components) ? sheet.components : []);
}

/**
 * The winding Load Flow's tap ratio applies to: the one at the branch's "from" end. A tap of w times rated volts
 * there is ratio w. On the other winding it is ratio 1/w: more secondary turns raise the secondary voltage, more
 * primary turns lower it.
 */
function windingOfLoadFlowRatio(transformer, branch, secondaryTargetId, busesById) {
  if (!branch) return null;
  if (branch.from === secondaryTargetId) return 'secondary';
  if (branch.to === secondaryTargetId) return 'primary';
  const { primary, secondary } = ratedVolts(transformer);
  const fromIsHigher = Number(busesById.get(branch.from)?.baseKV) >= Number(busesById.get(branch.to)?.baseKV);
  return (primary >= secondary) === fromIsHigher ? 'primary' : 'secondary';
}

function resolveTransformerBranch(model, transformerId) {
  return (model?.branches || []).find(branch => branch?.id === transformerId) || null;
}

function summarizeStudyResult(result, controlledBusId, setpointPu, minVoltagePu, maxVoltagePu, currentTargetVoltagePu = null) {
  const buses = Array.isArray(result?.buses) ? result.buses.filter(bus => Number.isFinite(bus?.Vm)) : [];
  const targetBuses = buses.filter(bus => bus.id === controlledBusId);
  const targetVoltagePu = targetBuses.length
    ? targetBuses.reduce((sum, bus) => sum + bus.Vm, 0) / targetBuses.length
    : null;
  const voltageValues = buses.map(bus => bus.Vm);
  const systemMinPu = voltageValues.length ? Math.min(...voltageValues) : null;
  const systemMaxPu = voltageValues.length ? Math.max(...voltageValues) : null;
  const lowViolations = voltageValues.filter(value => value < minVoltagePu - EPSILON).length;
  const highViolations = voltageValues.filter(value => value > maxVoltagePu + EPSILON).length;
  const violations = lowViolations + highViolations;
  const converged = result?.converged !== false;
  const feasible = converged && Number.isFinite(targetVoltagePu) && buses.length > 0 && violations === 0;
  return {
    converged,
    feasible,
    targetVoltagePu,
    deltaVoltagePu: Number.isFinite(targetVoltagePu) && Number.isFinite(currentTargetVoltagePu)
      ? targetVoltagePu - currentTargetVoltagePu
      : null,
    deltaVoltagePct: Number.isFinite(targetVoltagePu) && Number.isFinite(currentTargetVoltagePu) && currentTargetVoltagePu !== 0
      ? (targetVoltagePu - currentTargetVoltagePu) / currentTargetVoltagePu * 100
      : null,
    targetErrorPu: Number.isFinite(targetVoltagePu) ? Math.abs(targetVoltagePu - setpointPu) : null,
    systemMinPu,
    systemMaxPu,
    lowViolations,
    highViolations,
    violations,
    busCount: buses.length,
    warning: result?.warnings?.length ? cloneData(result.warnings) : []
  };
}

function compareCases(a, b, currentTapRatio) {
  if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
  const aError = Number.isFinite(a.targetErrorPu) ? a.targetErrorPu : Number.POSITIVE_INFINITY;
  const bError = Number.isFinite(b.targetErrorPu) ? b.targetErrorPu : Number.POSITIVE_INFINITY;
  if (Math.abs(aError - bError) > EPSILON) return aError - bError;
  return Math.abs(a.tapRatio - currentTapRatio) - Math.abs(b.tapRatio - currentTapRatio);
}

function updateTransformerTapInClone(component, ratio) {
  const next = component;
  const updateExistingTapKeys = target => {
    if (!target || typeof target !== 'object') return false;
    let updated = false;
    ['tap_ratio', 'tapRatio', 'tap'].forEach(key => {
      if (!Object.prototype.hasOwnProperty.call(target, key)) return;
      const value = target[key];
      target[key] = key === 'tap' && value && typeof value === 'object' && !Array.isArray(value)
        ? { ...value, ratio }
        : ratio;
      updated = true;
    });
    return updated;
  };
  const updatedDirect = updateExistingTapKeys(next);
  const updatedProps = updateExistingTapKeys(next.props);
  if (!updatedDirect && !updatedProps) {
    next.tap_ratio = ratio;
    next.props = { ...(next.props || {}), tap_ratio: ratio };
  }
  if (Object.prototype.hasOwnProperty.call(next, 'tap_percent')) next.tap_percent = (ratio - 1) * 100;
  if (Object.prototype.hasOwnProperty.call(next.props || {}, 'tap_percent')) next.props.tap_percent = (ratio - 1) * 100;
  return next;
}

export function applyTapRatioToOneLine(oneLine, transformerId, ratio) {
  if (!oneLine || !transformerId || !Number.isFinite(Number(ratio)) || Number(ratio) <= 0) return null;
  const next = cloneData(oneLine);
  let changed = false;
  (Array.isArray(next.sheets) ? next.sheets : []).forEach(sheet => {
    (Array.isArray(sheet?.components) ? sheet.components : []).forEach(component => {
      if (component?.id !== transformerId || !isTransformer(component)) return;
      updateTransformerTapInClone(component, formatRatio(Number(ratio)));
      changed = true;
    });
  });
  return changed ? next : null;
}

function describeReason(reason) {
  const labels = {
    ltc_not_enabled: 'LTC is not enabled.',
    missing_tap_range: 'A complete permitted tap range is required.',
    missing_tap_step: 'A positive tap step is required.',
    tap_winding_unknown: 'The review can’t tell which winding the tap volts belong to. Enter both rated voltages, or set tap_winding to primary or secondary in the LTC data.',
    tap_volts_match_no_winding: 'The tap volts are not near the rated voltage of either winding.',
    invalid_voltage_limits: 'The configured voltage limits are invalid.',
    controlled_bus_not_found: 'The configured controlled bus could not be resolved.',
    not_transformer: 'Component is not a transformer.'
  };
  return labels[reason] || 'Tap constraints are incomplete.';
}

export async function evaluateTransformerTapOptimization(oneLine, {
  baseMVA = 100,
  balanced = true,
  maxIterations = 20,
  minVoltagePu = null,
  maxVoltagePu = null,
  transformerId = null,
  cables = [],
  runStudy
} = {}) {
  if (typeof runStudy !== 'function') throw new TypeError('runStudy must be a function');
  const { buildLoadFlowModel } = await import('./loadFlowModel.js');
  const model = buildLoadFlowModel(oneLine || {}, { cables });
  const busesById = new Map((model?.buses || []).filter(bus => bus?.id).map(bus => [bus.id, bus]));
  const transformers = flattenComponents(oneLine).filter(component => isTransformer(component));
  const selected = transformerId ? transformers.filter(component => component.id === transformerId) : transformers;
  const studyOptions = { baseMVA, balanced, maxIterations };
  // The review is saved with its options, so the Cable Schedule goes only to the solver.
  const solverOptions = { ...studyOptions, cables };
  const records = [];

  for (const transformer of selected) {
    const constraints = normalizeTransformerTapConstraints(transformer, { minVoltagePu, maxVoltagePu });
    const label = firstNonEmpty([transformer.label, transformer.ref, transformer.name, transformer.id]) || transformer.id;
    const branch = resolveTransformerBranch(model, transformer.id);
    const secondaryConnection = (transformer.connections || [])
      .find(connection => Number(connection?.sourcePort) === 1)
      || (transformer.connections || [])[1];
    const controlledBusId = constraints.controlledBusId || branch?.to || secondaryConnection?.target || null;
    if (!constraints.eligible) {
      records.push({
        transformerId: transformer.id,
        label,
        eligible: false,
        reason: constraints.reason,
        reasonText: describeReason(constraints.reason),
        controlledBusId,
        currentTapRatio: resolveCurrentTapRatio(transformer)
      });
      continue;
    }

    if (!controlledBusId || !busesById.has(controlledBusId)) {
      records.push({
        ...constraints,
        transformerId: transformer.id,
        label,
        eligible: false,
        reason: 'controlled_bus_not_found',
        reasonText: describeReason('controlled_bus_not_found'),
        controlledBusId,
        currentTapRatio: constraints.currentTapRatio
      });
      continue;
    }

    const ratioWinding = windingOfLoadFlowRatio(transformer, branch, secondaryConnection?.target, busesById);
    // A range in percent or as a ratio names no winding, and has always been read as Load Flow's own ratio.
    const tapWinding = constraints.tapWinding || ratioWinding;
    const nominalTapVolts = constraints.tapWinding ? constraints.nominalTapVolts : ratedVolts(transformer)[tapWinding] ?? null;
    const onFarWinding = Boolean(ratioWinding) && tapWinding !== ratioWinding;
    // Between a ratio as Load Flow takes it and one of the tapped winding's rated voltage. It is its own inverse.
    const acrossWinding = ratio => (onFarWinding ? 1 / ratio : ratio);
    /** @param {number} tapRatio the ratio Load Flow uses */
    const tapPosition = tapRatio => {
      const windingRatio = acrossWinding(tapRatio);
      return {
        tapRatio,
        tapPercent: Number(((windingRatio - 1) * 100).toFixed(6)),
        tapVolts: nominalTapVolts > 0 ? Number((windingRatio * nominalTapVolts).toFixed(1)) : null
      };
    };
    const permittedRatios = buildPermittedTapRatios(constraints).map(ratio => formatRatio(acrossWinding(ratio)));
    if (!permittedRatios.length) {
      records.push({
        transformerId: transformer.id,
        label,
        eligible: false,
        reason: 'tap_range_has_no_permitted_steps',
        reasonText: 'The configured range contains no permitted tap steps.',
        ...constraints,
        controlledBusId
      });
      continue;
    }

    const currentTapRatio = constraints.currentTapRatio;
    const currentSnapshot = applyTapRatioToOneLine(oneLine, transformer.id, currentTapRatio) || cloneData(oneLine);
    const currentResult = await runStudy(currentSnapshot, solverOptions);
    const currentSummary = summarizeStudyResult(
      currentResult,
      controlledBusId,
      constraints.setpointPu,
      constraints.minVoltagePu,
      constraints.maxVoltagePu
    );
    const currentCase = {
      ...tapPosition(currentTapRatio),
      isCurrent: true,
      permitted: permittedRatios.some(ratio => Math.abs(ratio - currentTapRatio) <= EPSILON),
      ...currentSummary
    };
    const cases = [currentCase];
    for (const tapRatio of permittedRatios) {
      if (Math.abs(tapRatio - currentTapRatio) <= EPSILON) continue;
      const snapshot = applyTapRatioToOneLine(oneLine, transformer.id, tapRatio);
      const result = await runStudy(snapshot, solverOptions);
      const summary = summarizeStudyResult(
        result,
        controlledBusId,
        constraints.setpointPu,
        constraints.minVoltagePu,
        constraints.maxVoltagePu,
        currentSummary.targetVoltagePu
      );
      cases.push({
        ...tapPosition(tapRatio),
        isCurrent: false,
        permitted: true,
        ...summary
      });
    }
    const feasibleCandidates = cases.filter(candidate => candidate.permitted && candidate.feasible);
    const recommended = feasibleCandidates.sort((a, b) => compareCases(a, b, currentTapRatio))[0] || null;
    records.push({
      transformerId: transformer.id,
      label,
      eligible: true,
      ...constraints,
      tapWinding,
      nominalTapVolts,
      controlledBusId,
      currentTapRatio,
      currentTargetVoltagePu: currentSummary.targetVoltagePu,
      recommendedTapRatio: recommended?.tapRatio ?? null,
      recommendationReason: recommended?.isCurrent
        ? 'The current permitted tap already meets the voltage limits and is closest to the LTC setpoint.'
        : recommended
          ? 'Best permitted step meeting the voltage limits and closest to the LTC setpoint.'
        : 'No permitted tap step produced a converged result within the voltage limits.',
      permittedRatios,
      cases,
    });
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    balanced,
    studyOptions,
    voltageLimits: {
      minPu: firstFinite([minVoltagePu]) ?? DEFAULT_MIN_VOLTAGE_PU,
      maxPu: firstFinite([maxVoltagePu]) ?? DEFAULT_MAX_VOLTAGE_PU,
      source: Number.isFinite(firstFinite([minVoltagePu])) || Number.isFinite(firstFinite([maxVoltagePu]))
        ? 'workflow_override'
        : 'default_when_transformer_unset'
    },
    transformers: records
  };
}
